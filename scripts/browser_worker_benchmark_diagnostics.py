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

    args = parser.parse_args(argv)
    if args.cmd == "redact-file":
        secrets = [os.environ.get(name, "") for name in args.secret_env]
        with open(args.src, encoding="utf-8", errors="replace") as fh:
            masked = redact(fh.read(), secrets)
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(masked)
        return 0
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
