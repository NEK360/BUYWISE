#!/usr/bin/env python3
"""Startup diagnostics and concurrency evidence for the Browser Worker RAM benchmark.

Pure functions (no Docker) so the readiness classification and the effective
concurrency parsing can be unit-tested. The benchmark shell script calls the CLI
when a container does not become ready, and reads the observed concurrency from
the runtime event `compare.source_concurrency_configured`.

Security: container logs are redacted for every secret value passed with
--secret-env before anything is printed or written to the GitHub Actions log.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, asdict, field

CATEGORIES = (
    "oom_or_restart",
    "missing_environment",
    "configuration_error",
    "chromium_cdp_startup_failure",
    "mcp_startup_failure",
    "other_startup_failure",
    "healthcheck_timeout",
    "container_exited_without_error",
)

REDACTED = "[REDACTED]"
EXCERPT_MAX_LINES = 40

# Ordered: the first matching pattern wins. Each pattern is matched against
# individual log lines (case-sensitive, these are the entrypoint's own messages).
_LINE_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    # `${VAR:?message}` in bash prints "VAR: message" and exits 1.
    ("missing_environment", re.compile(r"is required|unbound variable")),
    ("configuration_error", re.compile(
        r"must be one of|must not be set|refusing|requires the root supervisor|invalid"
    )),
    ("chromium_cdp_startup_failure", re.compile(
        r"Chrome CDP|Chromium|CDP did not|Xvfb|display socket|private VNC|browser/display/bridge|"
        r"Xauthority|noVNC ticket-expiry|could not attach"
    )),
    ("mcp_startup_failure", re.compile(
        r"MCP executable not found|MCP did not start|MCP HTTP listener|MCP could not attach"
    )),
    ("other_startup_failure", re.compile(
        r"API did not start|Nginx exited|ticket verifier did not start|did not become|Traceback"
    )),
)


@dataclass
class Diagnosis:
    category: str
    reason: str
    exit_code: int | None
    status: str
    oom_killed: bool
    restart_count: int
    matched_line: str = ""
    excerpt: list[str] = field(default_factory=list)


def redact(text: str, secrets: list[str]) -> str:
    """Replace every non-empty secret value with a fixed marker."""
    out = text
    for value in sorted({s for s in secrets if s}, key=len, reverse=True):
        out = out.replace(value, REDACTED)
    return out


def excerpt(log_text: str, secrets: list[str], max_lines: int = EXCERPT_MAX_LINES) -> list[str]:
    """Last `max_lines` log lines, redacted; error lines are always kept."""
    lines = [redact(line, secrets) for line in log_text.splitlines()]
    errors = [line for line in lines if "ERROR" in line or "Traceback" in line or "error" in line.lower()]
    tail = lines[-max_lines:]
    kept = list(dict.fromkeys(errors[-10:] + tail))
    return kept[-(max_lines + 10):]


def classify(
    log_text: str,
    *,
    status: str,
    exit_code: int | None,
    oom_killed: bool,
    restart_count: int,
    secrets: list[str] | None = None,
) -> Diagnosis:
    """Map a failed readiness check to exactly one category."""
    secrets = secrets or []
    safe_excerpt = excerpt(log_text, secrets)
    base = dict(
        exit_code=exit_code,
        status=status,
        oom_killed=oom_killed,
        restart_count=restart_count,
        excerpt=safe_excerpt,
    )
    if oom_killed or restart_count > 0:
        return Diagnosis(
            category="oom_or_restart",
            reason=f"container OOMKilled={oom_killed} RestartCount={restart_count}",
            **base,
        )
    for raw in log_text.splitlines():
        line = redact(raw, secrets)
        if "ERROR" not in line and "Traceback" not in line:
            continue
        for category, pattern in _LINE_RULES:
            if pattern.search(line):
                return Diagnosis(category=category, reason=line.strip()[:300], matched_line=line.strip()[:300], **base)
    if status != "running":
        return Diagnosis(
            category="container_exited_without_error",
            reason=f"container status={status} exit_code={exit_code} with no ERROR line in its log",
            **base,
        )
    return Diagnosis(
        category="healthcheck_timeout",
        reason="container kept running but /healthz did not return 200 before the readiness timeout",
        **base,
    )


_CONCURRENCY_EVENT = "compare.source_concurrency_configured"


def _event_payloads(line: str) -> list[dict]:
    """Event dicts carried by one container log line.

    The runtime logs JSON lines; the event is either top-level or nested under
    `msg` (as an object, or as a JSON string). Both forms are accepted.
    """
    try:
        row = json.loads(line)
    except (TypeError, ValueError):
        return []
    if not isinstance(row, dict):
        return []
    found = [row]
    msg = row.get("msg")
    if isinstance(msg, dict):
        found.append(msg)
    elif isinstance(msg, str):
        try:
            decoded = json.loads(msg)
        except (TypeError, ValueError):
            decoded = None
        if isinstance(decoded, dict):
            found.append(decoded)
    return [item for item in found if item.get("event") == _CONCURRENCY_EVENT]


def observed_source_concurrency(log_text: str) -> int | None:
    """Last `max_concurrent_sources` value from the runtime event, or None."""
    value: int | None = None
    for line in log_text.splitlines():
        for payload in _event_payloads(line):
            candidate = payload.get("max_concurrent_sources")
            if isinstance(candidate, int) and not isinstance(candidate, bool):
                value = candidate
    return value


# Native-default comparison: the value each image must use WITHOUT any env override.
# Upstream ea295dab natively defines 16; the optimization patch changes the default to 4.
NATIVE_EXPECTED_SOURCE_CONCURRENCY = {"baseline": 16, "optimized": 4}
CONCURRENCY_ENV_NAME = "BUYWISE_MAX_CONCURRENT_SOURCES"
PROBE_MARKER = "NATIVE_RUNTIME_PROBE "


def parse_runtime_probe(text: str) -> dict | None:
    """Last NATIVE_RUNTIME_PROBE JSON object printed by the in-container probe, or None."""
    found: dict | None = None
    for line in text.splitlines():
        if line.startswith(PROBE_MARKER):
            try:
                payload = json.loads(line[len(PROBE_MARKER):])
            except (TypeError, ValueError):
                continue
            if isinstance(payload, dict):
                found = payload
    return found


def verify_native_concurrency(
    variant: str,
    probe: dict | None,
    event_value: int | None,
    expected: int | None = None,
) -> dict:
    """Decide whether one replicate used the native default (no override) at runtime.

    `probe` is evaluated inside the MCP process environment (see the harness probe).
    `event_value` is the compare.source_concurrency_configured value, if the image emits it.
    The native upstream baseline does NOT emit that event, so its absence is accepted
    only for the baseline; for the optimized image the event is required.
    """
    if expected is None:
        expected = NATIVE_EXPECTED_SOURCE_CONCURRENCY.get(variant)
    reasons: list[str] = []
    if expected is None:
        reasons.append(f"no native default expected for variant {variant!r}")
    if probe is None:
        reasons.append("runtime probe missing: MCP process not evaluated")
        probe_value = None
        override_in_env = None
    else:
        values = probe.get("values")
        override_in_env = probe.get("override_in_mcp_env")
        if not isinstance(values, list) or not values:
            reasons.append("runtime probe found no compare-mcp process")
            probe_value = None
        elif any(not isinstance(v, int) or isinstance(v, bool) for v in values) or len(set(values)) != 1:
            reasons.append(f"compare-mcp processes disagree or returned no value: {values}")
            probe_value = None
        else:
            probe_value = values[0]
        if override_in_env is not False:
            reasons.append(f"{CONCURRENCY_ENV_NAME} is set (or unknown) in the MCP process environment")
    if probe_value is not None and expected is not None and probe_value != expected:
        reasons.append(f"runtime concurrency {probe_value} != native default {expected}")
    if event_value is not None and expected is not None and event_value != expected:
        reasons.append(f"runtime event max_concurrent_sources {event_value} != native default {expected}")
    if variant == "optimized" and event_value is None:
        reasons.append("runtime event compare.source_concurrency_configured missing for optimized image")
    return {
        "ok": not reasons,
        "variant": variant,
        "expected": expected,
        "observed": probe_value,
        "event_value": event_value,
        "event_required": variant == "optimized",
        "override_in_mcp_env": override_in_env,
        "reasons": reasons,
    }


# --- MCP process discovery and strict runtime verification (native-default runs) ---
#
# The MCP PID is taken from the container startup log, never from a command-line
# substring match. It is cross-checked against uvicorn's "Started server process [N]"
# line when that line is present, then the in-container probe must report the same PID,
# a live process, a readable environ, the override absent, and the observed value.

MCP_PID_RE = re.compile(r"MCP process PID is (\d+)")
SERVER_PID_RE = re.compile(r"Started server process \[(\d+)\]")
PROBE_ERROR_CODES = (
    "mcp_pid_not_provided",
    "mcp_process_not_alive",
    "mcp_environ_unreadable",
    "mcp_process_not_python",
    "concurrency_evaluation_failed",
)


def check_mcp_pid(startup_log_text: str) -> dict:
    """Establish the MCP PID from a container startup log, fail-closed.

    Codes: mcp_pid_not_found (no PID line), mcp_pid_ambiguous (several distinct PIDs),
    mcp_pid_mismatch (a server-start line exists but does not name this PID).
    Absence of any "Started server process" line is recorded, not treated as failure.
    """
    mcp = sorted({int(x) for x in MCP_PID_RE.findall(startup_log_text)})
    server = sorted({int(x) for x in SERVER_PID_RE.findall(startup_log_text)})
    codes: list[str] = []
    reasons: list[str] = []
    pid: int | None = None
    if not mcp:
        codes.append("mcp_pid_not_found")
        reasons.append("startup log has no 'MCP process PID is N' line")
    elif len(mcp) > 1:
        codes.append("mcp_pid_ambiguous")
        reasons.append(f"startup log reports several distinct MCP PIDs: {mcp}")
    else:
        pid = mcp[0]
        if server and pid not in server:
            codes.append("mcp_pid_mismatch")
            reasons.append(f"MCP PID {pid} is not among 'Started server process' PIDs {server}")
    return {
        "ok": not codes,
        "pid": pid,
        "server_pids": server,
        "server_log_present": bool(server),
        "error_codes": codes,
        "reasons": reasons,
    }


def verify_native_runtime(
    variant: str,
    startup_log_text: str,
    probe: dict | None,
    event_value: int | None,
) -> dict:
    """Strict native-default verdict: PID cross-check + probe + runtime event.

    Returns separate sub-statuses so that concurrency verification is never reported as
    measurement completeness, OOM safety, or overall comparison validity.
    """
    pid_check = check_mcp_pid(startup_log_text)
    codes: list[str] = list(pid_check["error_codes"])
    reasons: list[str] = list(pid_check["reasons"])

    probe_pid = None if probe is None else probe.get("pid")
    if probe is None:
        codes.append("runtime_probe_missing")
        reasons.append("runtime probe line missing")
    else:
        for code in PROBE_ERROR_CODES:
            if probe.get("error") == code:
                codes.append(code)
                reasons.append(f"runtime probe reported {code}")
        if probe.get("error") is None:
            if probe.get("alive") is not True:
                codes.append("mcp_process_not_alive")
                reasons.append("probed MCP PID is not alive")
            if probe.get("environ_readable") is not True:
                codes.append("mcp_environ_unreadable")
                reasons.append("probed MCP process environ is not readable")
        if pid_check["pid"] is not None and probe_pid != pid_check["pid"]:
            codes.append("mcp_pid_mismatch")
            reasons.append(f"probe PID {probe_pid} differs from startup-log MCP PID {pid_check['pid']}")

    legacy = verify_native_concurrency(variant, probe, event_value)
    expected = legacy["expected"]
    observed = legacy["observed"]
    override_in_env = legacy["override_in_mcp_env"]
    if observed is None:
        codes.append("runtime_concurrency_unobserved")
    elif expected is not None and observed != expected:
        codes.append("runtime_concurrency_mismatch")
    if override_in_env is not False:
        codes.append("override_present_or_unknown")
    if event_value is None and variant == "optimized":
        codes.append("runtime_event_missing")
    elif event_value is not None and expected is not None and event_value != expected:
        codes.append("runtime_event_mismatch")
    if not legacy["ok"]:
        # Anything the legacy verdict rejects must already carry a code above.
        for reason in legacy["reasons"]:
            if reason not in reasons:
                reasons.append(reason)
        if not codes:
            codes.append("legacy_verdict_failed")
    unique_codes = list(dict.fromkeys(codes))
    ok = not unique_codes
    return {
        "ok": ok,
        "variant": variant,
        "error_codes": unique_codes,
        "reasons": reasons,
        "pid": {
            "status": "PASS" if pid_check["ok"] and probe_pid == pid_check["pid"] and pid_check["pid"] is not None else "FAIL",
            "startup_log_pid": pid_check["pid"],
            "probe_pid": probe_pid,
            "server_pids": pid_check["server_pids"],
            "server_log_present": pid_check["server_log_present"],
        },
        "runtime_concurrency": {
            "status": "PASS" if observed is not None and expected is not None and observed == expected else "FAIL",
            "observed": observed,
            "expected": expected,
        },
        "override_absent": override_in_env is False,
        "event": {
            "required": variant == "optimized",
            "value": event_value,
            "status": ("FAIL" if (variant == "optimized" and event_value is None)
                       or (event_value is not None and expected is not None and event_value != expected)
                       else "PASS"),
        },
    }


def _startup_pid_cli(log_path: str) -> int:
    with open(log_path, encoding="utf-8", errors="replace") as fh:
        check = check_mcp_pid(fh.read())
    if check["pid"] is None or not check["ok"]:
        for reason in check["reasons"]:
            print("MCP_PID_CHECK " + reason, file=sys.stderr)
        return 1
    print(check["pid"])
    return 0


REQUIRED_RENDERER_LIMIT = 2


def renderer_limit_verdict(log_dir: str, variant: str) -> dict:
    """Renderer limit of one preflight container, from renderer-limit.txt (configured and effective).

    configured: the limit the harness asked for (`configured=N`).
    effective:  the limit read from the running browser command line (`effective=N`).
    Both must equal REQUIRED_RENDERER_LIMIT. A mismatch is FAIL; a missing or unreadable value is
    INCONCLUSIVE. Nothing here is inferred from the plan or from the image.
    """
    path = os.path.join(log_dir, f"{variant}-1-renderer-limit.txt")
    if not os.path.exists(path):
        return {"status": "INCONCLUSIVE", "configured": None, "effective": None, "reason": "renderer-limit.txt missing"}
    values: dict[str, str] = {}
    with open(path, encoding="utf-8") as fh:
        for line in fh.read().splitlines():
            key, sep, value = line.partition("=")
            if sep:
                values[key.strip()] = value.strip()

    def as_int(text):
        return int(text) if text is not None and text.isdigit() else None

    configured = as_int(values.get("configured"))
    effective = as_int(values.get("effective"))
    if configured is None or effective is None:
        return {"status": "INCONCLUSIVE", "configured": configured, "effective": effective,
                "reason": "configured or effective renderer limit unreadable"}
    if configured != REQUIRED_RENDERER_LIMIT or effective != REQUIRED_RENDERER_LIMIT:
        return {"status": "FAIL", "configured": configured, "effective": effective,
                "reason": f"renderer limit must be {REQUIRED_RENDERER_LIMIT} for both values"}
    return {"status": "PASS", "configured": configured, "effective": effective, "reason": ""}


def preflight_summary(log_dir: str) -> dict:
    """Combine per-replicate runtime verdicts into one preflight verdict (no workload)."""
    variants: dict[str, dict] = {}
    for variant in sorted(NATIVE_EXPECTED_SOURCE_CONCURRENCY):
        path = os.path.join(log_dir, f"{variant}-1-runtime-verification.json")
        state_path = os.path.join(log_dir, f"{variant}-1-preflight-state.json")
        entry: dict = {"verdict_present": os.path.exists(path)}
        entry["renderer_limit"] = renderer_limit_verdict(log_dir, variant)
        if entry["verdict_present"]:
            with open(path, encoding="utf-8") as fh:
                entry["verdict"] = json.load(fh)
        else:
            entry["verdict"] = {"ok": False, "error_codes": ["verdict_missing"]}
        if os.path.exists(state_path):
            with open(state_path, encoding="utf-8") as fh:
                entry["container_state"] = json.load(fh)
        else:
            entry["container_state"] = {"error": "state_missing"}
        state = entry["container_state"]
        entry["clean_shutdown"] = bool(
            state.get("exit_code") in (0, 143) and state.get("oom_killed") is False and state.get("restart_count") == 0
        )
        variants[variant] = entry
    ok = all(v["verdict"].get("ok") is True and v["clean_shutdown"] and v["renderer_limit"]["status"] == "PASS"
             for v in variants.values())
    statuses = {v["renderer_limit"]["status"] for v in variants.values()}
    renderer_status = "FAIL" if "FAIL" in statuses else ("INCONCLUSIVE" if "INCONCLUSIVE" in statuses else "PASS")
    return {"ok": ok, "renderer_limit_status": renderer_status, "variants": variants}


def _main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)

    diag = sub.add_parser("diagnose", help="classify a failed readiness check")
    diag.add_argument("--log", required=True, help="docker logs output file")
    diag.add_argument("--inspect", required=True, help="docker inspect JSON file (State object)")
    diag.add_argument("--out", required=True, help="JSON diagnosis output file")
    diag.add_argument("--secret-env", action="append", default=[], help="env var NAME whose value must be redacted")

    red = sub.add_parser("redact-file", help="write a copy of a log with secret values masked")
    red.add_argument("--in", dest="src", required=True)
    red.add_argument("--out", required=True)
    red.add_argument("--secret-env", action="append", default=[])

    conc = sub.add_parser("concurrency", help="print observed concurrency from a container log")
    conc.add_argument("--log", required=True)

    nat = sub.add_parser("verify-native", help="verify runtime concurrency for a native-default replicate")
    nat.add_argument("--variant", required=True, choices=sorted(NATIVE_EXPECTED_SOURCE_CONCURRENCY))
    nat.add_argument("--container-log", required=True, help="redacted container log (runtime event)")
    nat.add_argument("--probe-log", required=True, help="result log containing the NATIVE_RUNTIME_PROBE line")
    nat.add_argument("--out", required=True, help="JSON verification output file")

    pidc = sub.add_parser("mcp-pid", help="print the MCP PID from a startup log (exit 1 if not established)")
    pidc.add_argument("--startup-log", required=True)
    rtv = sub.add_parser("verify-runtime", help="strict native runtime verdict (PID + probe + event)")
    rtv.add_argument("--variant", required=True, choices=sorted(NATIVE_EXPECTED_SOURCE_CONCURRENCY))
    rtv.add_argument("--startup-log", required=True)
    rtv.add_argument("--container-log", required=True)
    rtv.add_argument("--probe-log", required=True)
    rtv.add_argument("--out", required=True)
    pre = sub.add_parser("preflight-summary", help="combine per-variant preflight verdicts")
    pre.add_argument("--log-dir", required=True)
    pre.add_argument("--out", required=True)

    args = parser.parse_args(argv)
    if args.cmd == "redact-file":
        secrets = [os.environ.get(name, "") for name in args.secret_env]
        with open(args.src, encoding="utf-8", errors="replace") as fh:
            masked = redact(fh.read(), secrets)
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(masked)
        return 0
    if args.cmd == "mcp-pid":
        return _startup_pid_cli(args.startup_log)
    if args.cmd == "verify-runtime":
        with open(args.startup_log, encoding="utf-8", errors="replace") as fh:
            startup_text = fh.read()
        with open(args.container_log, encoding="utf-8", errors="replace") as fh:
            event_value = observed_source_concurrency(fh.read())
        with open(args.probe_log, encoding="utf-8", errors="replace") as fh:
            probe = parse_runtime_probe(fh.read())
        verdict = verify_native_runtime(args.variant, startup_text, probe, event_value)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(verdict, fh, ensure_ascii=False, indent=2)
        codes = ",".join(verdict["error_codes"]) or "none"
        print(("NATIVE_RUNTIME_OK " if verdict["ok"] else "NATIVE_RUNTIME_FAIL ") + f"variant={args.variant} codes={codes}")
        return 0 if verdict["ok"] else 1
    if args.cmd == "preflight-summary":
        summary = preflight_summary(args.log_dir)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(summary, fh, ensure_ascii=False, indent=2)
        for variant, entry in summary["variants"].items():
            v = entry["verdict"]
            line = {
                "variant": variant,
                "ok": v.get("ok") is True,
                "codes": v.get("error_codes", []),
                "pid": (v.get("pid") or {}).get("probe_pid"),
                "observed": (v.get("runtime_concurrency") or {}).get("observed"),
                "override_absent": v.get("override_absent"),
                "event": (v.get("event") or {}).get("value"),
                "clean_shutdown": entry["clean_shutdown"],
            }
            print("::notice title=native-preflight::" + json.dumps(line, sort_keys=True))
        print(("NATIVE_PREFLIGHT_OK" if summary["ok"] else "NATIVE_PREFLIGHT_FAIL"))
        return 0 if summary["ok"] else 1
    if args.cmd == "verify-native":
        with open(args.container_log, encoding="utf-8", errors="replace") as fh:
            event_value = observed_source_concurrency(fh.read())
        with open(args.probe_log, encoding="utf-8", errors="replace") as fh:
            probe = parse_runtime_probe(fh.read())
        verdict = verify_native_concurrency(args.variant, probe, event_value)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(verdict, fh, ensure_ascii=False, indent=2)
        print(("NATIVE_CONCURRENCY_OK " if verdict["ok"] else "NATIVE_CONCURRENCY_FAIL ") + "; ".join(verdict["reasons"]))
        return 0 if verdict["ok"] else 1
    if args.cmd == "concurrency":
        with open(args.log, encoding="utf-8", errors="replace") as fh:
            value = observed_source_concurrency(fh.read())
        print("" if value is None else value)
        return 0

    with open(args.log, encoding="utf-8", errors="replace") as fh:
        log_text = fh.read()
    with open(args.inspect, encoding="utf-8") as fh:
        state = json.load(fh)
    secrets = [os.environ.get(name, "") for name in args.secret_env]
    result = classify(
        log_text,
        status=str(state.get("Status", "unknown")),
        exit_code=state.get("ExitCode"),
        oom_killed=bool(state.get("OOMKilled", False)),
        restart_count=int(state.get("RestartCount", 0) or 0),
        secrets=secrets,
    )
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(asdict(result), fh, ensure_ascii=False, indent=2)
    print(f"STARTUP_FAILURE_CATEGORY {result.category}")
    print(f"STARTUP_FAILURE_REASON {result.reason}")
    print(f"STARTUP_FAILURE_STATE status={result.status} exit_code={result.exit_code} "
          f"oom_killed={str(result.oom_killed).lower()} restart_count={result.restart_count}")
    print("STARTUP_FAILURE_LOG_EXCERPT_BEGIN")
    for line in result.excerpt:
        print(line)
    print("STARTUP_FAILURE_LOG_EXCERPT_END")
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
