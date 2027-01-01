#!/usr/bin/env python3
"""Independent verdicts for the Browser Worker RAM benchmark summary (no Docker).

Three statuses, each one of PASS / FAIL / INCONCLUSIVE, plus provenance:

  concurrency_status  runtime source concurrency, override presence/absence, runtime event
  measurement_status  per-replicate completeness of measurements, renderer-limit comparability,
                      process-scan errors, RSS provenance, WB/Ozon outcome integrity, and harness
                      collection events
  oom_safety_status   cgroup OOM counters, container OOM/restart/stop state, memory limit
  overall_status      PASS only when every category has no FAIL and no INCONCLUSIVE finding

Every problem becomes one finding {status, category, check, reason}. There is exactly one
classification path for all of them: built-in checks, harness events (`harness_events`), and
legacy `validation_failures`. A legacy or harness item is never trusted as a bare string:
its `code` decides its severity. An unknown code is INCONCLUSIVE, never PASS.

Rules (the same for every category):
  FAIL          a violation that is actually observed (wrong value present, counter > 0,
                wrong SHA, container OOM-killed or restarted, renderer limit not applied)
  INCONCLUSIVE  data is missing, unparsed, unknown, unreadable, or a collection step failed
  PASS          every check of the category passed for every expected replicate

Missing data is never PASS and never zero. Zero-result is decided only from an `ok` outcome
whose `offers_returned` is exactly 0.

Upstream SourceOutcome.status vocabulary (ru-marketplace-mcp ea295dab, models_output.py):
ok, blocked, timeout, error, unhealthy, not_installed. CAPTCHA/WAF is not a status: it is a
`blocked` outcome whose `challenge_type` is captcha or login_or_captcha, or whose `error_code`
contains captcha or waf.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

VARIANTS = ("baseline", "optimized")
REPLICATES = (1, 2, 3)
SEARCH_LABELS = ("first_full_search", "repeat_full_search", "parallel_search_a", "parallel_search_b")
MARKETPLACES = ("wildberries", "ozon")
EXPECTED_SOURCES = 49
MEMORY_LIMIT_BYTES = 2 * 1024**3
NANO_CPUS = 1_000_000_000
OOM_KEYS = ("oom", "oom_kill", "oom_group_kill")
FINAL_CLEAN_STOP = "false;0;0"  # OOMKilled;ExitCode;RestartCount after `docker stop`
CONCURRENCY_MISMATCH_CODES = {"runtime_concurrency_mismatch", "runtime_event_mismatch"}
# Upstream SourceOutcome.status values (ea295dab). Anything else is an unknown outcome.
UPSTREAM_STATUSES = ("ok", "blocked", "timeout", "error", "unhealthy", "not_installed")
CHALLENGE_TYPES_CAPTCHA = ("captcha", "login_or_captcha")
# Category keys of one outcome. Blocked and CAPTCHA/WAF are disjoint; `ok` counts both zero-result
# and ok-with-offers. `unknown_status` covers a malformed or undecidable record.
OUTCOME_CATEGORIES = (
    "ok_with_offers", "zero_result", "timeout", "blocked", "captcha_waf", "error",
    "unhealthy", "not_installed", "unknown_status", "duplicate", "missing",
)
COMPARISON_SCOPE = (
    "The two images differ in production components beyond source concurrency (patch chain, "
    "MCP auth, entrypoint, nginx template, package.json). RAM deltas are NOT attributable "
    "solely to concurrency."
)
EXPECTED_RENDERER_LIMIT_KEY = "expected_renderer_limit"
_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_CAPTCHA_WAF_RE = re.compile(r"captcha|waf", re.IGNORECASE)

PASS, FAIL, INC = "PASS", "FAIL", "INCONCLUSIVE"
CATEGORIES = ("concurrency", "measurement", "oom_safety", "provenance")

# Harness events and legacy validation items: code -> category. FAIL codes are confirmed
# violations; INCONCLUSIVE codes are collection or parsing problems that prevent a verdict.
FAIL_CODES = {
    "container_oom_killed": "oom_safety",
    "container_restarted": "oom_safety",
    "clean_shutdown_violation": "oom_safety",
    "memory_limit_violation": "oom_safety",
    "sha_mismatch": "provenance",
    "concurrency_violation": "concurrency",
    "native_default_mismatch": "concurrency",
    "renderer_limit_violation": "measurement",
    "runtime_version_mismatch": "measurement",
    "source_set_violation": "measurement",
    "duplicate_outcome": "measurement",
    "runtime_verification_failed": "concurrency",
    "parallel_no_overlap": "measurement",
    "oom_event_nonzero": "oom_safety",
    "container_state_violation": "oom_safety",
}
INCONCLUSIVE_CODES = {
    "docker_build_failed": "measurement",
    "docker_run_failed": "measurement",
    "docker_exec_failed": "measurement",
    "docker_inspect_failed": "measurement",
    "docker_stop_failed": "measurement",
    "docker_logs_failed": "measurement",
    "docker_rm_failed": "measurement",
    "docker_state_unavailable": "measurement",
    "container_not_ready": "measurement",
    "replicate_skipped": "measurement",
    "result_missing": "measurement",
    "result_parse_error": "measurement",
    "sampler_failed": "measurement",
    "cgroup_read_failed": "oom_safety",
    "final_capture_failed": "measurement",
    "cdp_probe_failed": "measurement",
    "probe_failed": "concurrency",
    "renderer_limit_unreadable": "measurement",
    "redaction_failed": "measurement",
    "summary_failed": "measurement",
    "finalize_failed": "measurement",
    "events_unreadable": "measurement",
    "replicate_failed": "measurement",
    "override_unknown": "concurrency",
    "parallel_incomplete": "measurement",
    "rss_incomplete": "measurement",
    "container_state_unreadable": "oom_safety",
    "tool_error": "measurement",
    "runtime_verification_incomplete": "concurrency",
}
# A coded item and the built-in check that tests the same condition share one canonical check name, so
# the same condition is counted once (see _dedupe). Only exact equivalences belong here.
# Coded item -> (canonical built-in check name, category). Only exact equivalences belong here: the
# coded item tests the same physical condition as the built-in check, so the pair is one finding.
CODED_CANONICAL = {
    "renderer_limit_unreadable": ("renderer_limit_observed", "measurement"),
    "renderer_limit_violation": ("renderer_limit_applied", "measurement"),
    "parallel_no_overlap": ("parallel_overlap", "measurement"),
    "container_state_violation": ("container_running", "oom_safety"),
    "clean_shutdown_violation": ("clean_stop", "oom_safety"),
    "memory_limit_violation": ("memory_limit", "oom_safety"),
    "rss_incomplete": ("rss_complete", "measurement"),
}
# Codes that cover more than one condition use the producer's `key` field to pick the check.
CODED_KEYED = {
    ("parallel_incomplete", "completed"): ("parallel_completed", "measurement"),
    ("parallel_incomplete", "overlap"): ("parallel_overlap", "measurement"),
    ("container_state_unreadable", "before_stop"): ("state_before_stop", "oom_safety"),
    ("container_state_unreadable", "after_stop"): ("state_after_stop", "oom_safety"),
    ("docker_inspect_failed", "before_stop"): ("state_before_stop", "oom_safety"),
    ("docker_inspect_failed", "after_stop"): ("state_after_stop", "oom_safety"),
    ("cgroup_read_failed", "oom_counters"): ("final_oom_counters", "oom_safety"),
    ("cgroup_read_failed", "final_cgroup"): ("final_cgroup", "measurement"),
    ("cgroup_read_failed", "cgroup_limit"): ("cgroup_limit", "oom_safety"),
}
_FINAL_OOM_KEYS = ("oom", "oom_kill", "oom_group_kill")
_SEVERITY = {PASS: 0, INC: 1, FAIL: 2}


def _finding(status: str, category: str, variant, replicate, check: str, reason: str) -> dict:
    return {"status": status, "category": category, "variant": variant, "replicate": replicate,
            "check": check, "reason": reason}


def _num(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _row_map(summary: dict) -> dict:
    """(variant, replicate) -> list of rows. Duplicated rows make the key ambiguous; they are reported."""
    rows: dict = {}
    for row in summary.get("replicates", []) or []:
        if not isinstance(row, dict):
            continue
        rows.setdefault((row.get("variant"), row.get("replicate")), []).append(row)
    return rows


def _select_rows(summary: dict, category: str, findings: list) -> dict:
    """Return the single parsed row per expected (variant, replicate); report missing/duplicate/unparsed."""
    grouped = _row_map(summary)
    selected: dict = {}
    for variant in VARIANTS:
        for rep in REPLICATES:
            matches = grouped.get((variant, rep), [])
            if not matches:
                findings.append(_finding(INC, category, variant, rep, "row_present", "replicate row missing"))
                continue
            if len(matches) > 1:
                findings.append(_finding(INC, category, variant, rep, "row_unique", "duplicate replicate rows"))
                continue
            row = matches[0]
            if row.get("parse_error"):
                findings.append(_finding(INC, category, variant, rep, "row_parsed",
                                         f"replicate not parsed: {row.get('parse_error')}"))
                continue
            selected[(variant, rep)] = row
    return selected


def _expected_concurrency(summary: dict, variant: str):
    value = (summary.get("expected_source_concurrency") or {}).get(variant)
    return value if _num(value) else None


# --------------------------------------------------------------------------- harness events
def harness_event_findings(summary: dict) -> list:
    """Classify harness events and legacy validation items by their code, never by their text."""
    findings: list = []
    for ev in summary.get("harness_events") or []:
        if not isinstance(ev, dict):
            findings.append(_finding(INC, "measurement", None, None, "harness_event", "malformed harness event"))
            continue
        findings.append(_classify_coded(ev, "harness_event"))
    for item in summary.get("validation_failures") or []:
        if not isinstance(item, dict):
            findings.append(_finding(INC, "measurement", None, None, "legacy_validation",
                                     "malformed validation item"))
            continue
        findings.append(_classify_coded(item, "legacy_validation"))
    return findings


def _canonical_check(code, key, label, check: str):
    """(check name, category override or None) for one coded item. The name is the built-in check name
    when the built-in check tests the same condition; otherwise the code itself."""
    if code == "tool_error" and isinstance(label, str):
        return f"{label}_tool_error", "measurement"  # built-in per-search tool error
    if code in ("oom_event_nonzero", "cgroup_read_failed") and key in _FINAL_OOM_KEYS:
        return f"final_{key}", "oom_safety"  # built-in final counter check
    if (code, key) in CODED_KEYED:
        return CODED_KEYED[(code, key)]
    if code in CODED_CANONICAL:
        return CODED_CANONICAL[code]
    if isinstance(code, str):
        return code, None
    return f"{check}:unrecognized", None


def _classify_coded(item: dict, check: str) -> dict:
    code = item.get("code")
    variant, rep = item.get("variant"), item.get("replicate")
    detail = str(item.get("detail") or item.get("reason") or "")[:300]
    if not isinstance(code, str):  # unhashable or non-text codes are unknown codes
        return _finding(INC, "measurement", variant, rep, f"{check}:unrecognized",
                        f"unrecognized diagnostic code {code!r}; cannot be treated as PASS")
    key = item.get("key") if isinstance(item.get("key"), str) else None
    name, category = _canonical_check(code, key, item.get("label"), check)
    if code in FAIL_CODES:
        return _finding(FAIL, category or FAIL_CODES[code], variant, rep, name, detail or str(code))
    if code in INCONCLUSIVE_CODES:
        return _finding(INC, category or INCONCLUSIVE_CODES[code], variant, rep, name, detail or str(code))
    # Unknown code: never PASS. Keyed by its code so that distinct unknown codes are not merged.
    return _finding(INC, "measurement", variant, rep, f"unknown_code:{str(code)[:60]}",
                    f"unrecognized diagnostic code {code!r}; cannot be treated as PASS")


def _dedupe(findings: list) -> list:
    """One entry per condition: (category, variant, replicate, canonical check).

    A condition can be reported by a built-in check and by a harness event or legacy item, or by
    several of those sources. The entry kept is the most severe one (FAIL over INCONCLUSIVE over PASS),
    so deduplication can never lower a FAIL. The first reason is kept and `occurrences` counts the rest.
    """
    kept: dict = {}
    order: list = []
    for f in findings:
        key = (f["category"], f["variant"], f["replicate"], f["check"])
        if key not in kept:
            kept[key] = dict(f, occurrences=1)
            order.append(key)
            continue
        current = kept[key]
        current["occurrences"] += 1
        if _SEVERITY[f["status"]] > _SEVERITY[current["status"]]:
            current.update(status=f["status"], reason=f["reason"])
    return [kept[key] for key in order]


def _by_category(findings: list, category: str) -> list:
    return [f for f in findings if f["category"] == category]


# --------------------------------------------------------------------------- concurrency
def concurrency_findings(summary: dict) -> list:
    cat = "concurrency"
    findings: list = []
    native = summary.get("native_default_comparison") is True
    rows = _select_rows(summary, cat, findings)
    for (variant, rep), row in rows.items():
        expected = _expected_concurrency(summary, variant)
        if expected is None:
            findings.append(_finding(INC, cat, variant, rep, "expected_known", "expected concurrency not recorded"))
            continue
        observed = row.get("observed_runtime_source_concurrency")
        if observed is None:
            findings.append(_finding(INC, cat, variant, rep, "observed_known", "runtime concurrency unknown"))
        elif observed != expected:
            findings.append(_finding(FAIL, cat, variant, rep, "observed_equals_expected",
                                     f"observed {observed}, expected {expected}"))
        override_present = row.get("container_env_has_concurrency_override")
        if native:
            if override_present is True:
                findings.append(_finding(FAIL, cat, variant, rep, "override_absent",
                                         "BUYWISE_MAX_CONCURRENT_SOURCES present in container environment"))
            elif override_present is None:
                findings.append(_finding(INC, cat, variant, rep, "override_absent",
                                         "container environment names unknown; absence not proven"))
            verdict = row.get("runtime_concurrency_verification")
            if not isinstance(verdict, dict):
                findings.append(_finding(INC, cat, variant, rep, "runtime_verification", "runtime verification missing"))
            elif verdict.get("ok") is not True:
                codes = set(verdict.get("error_codes") or [])
                if codes & CONCURRENCY_MISMATCH_CODES:
                    findings.append(_finding(FAIL, cat, variant, rep, "runtime_verification",
                                             "runtime verification mismatch: " + ",".join(sorted(codes & CONCURRENCY_MISMATCH_CODES))))
                else:
                    findings.append(_finding(INC, cat, variant, rep, "runtime_verification",
                                             "runtime verification incomplete: " + (",".join(sorted(codes)) or "no code")))
            if variant == "optimized":
                event = (verdict or {}).get("event", {}) if isinstance(verdict, dict) else {}
                event_value = event.get("value") if isinstance(event, dict) else None
                if event_value is None:
                    findings.append(_finding(INC, cat, variant, rep, "runtime_event", "optimized runtime event missing"))
                elif event_value != expected:
                    findings.append(_finding(FAIL, cat, variant, rep, "runtime_event",
                                             f"runtime event {event_value}, expected {expected}"))
        else:
            if override_present is False:
                findings.append(_finding(FAIL, cat, variant, rep, "explicit_override_present",
                                         "explicit override not present in container environment"))
            elif override_present is None:
                findings.append(_finding(INC, cat, variant, rep, "explicit_override_present", "container environment unknown"))
            effective = row.get("explicit_source_concurrency_override")
            if effective is None:
                findings.append(_finding(INC, cat, variant, rep, "explicit_override_value", "explicit override value unknown"))
            elif effective != expected:
                findings.append(_finding(FAIL, cat, variant, rep, "explicit_override_value",
                                         f"explicit override {effective}, expected {expected}"))
    return findings


# --------------------------------------------------------------------------- outcomes
def classify_outcome(item) -> str:
    """Map one worker SourceOutcome to exactly one category. Never maps ok to 'has offers'."""
    if not isinstance(item, dict):
        return "unknown_status"
    status = item.get("status")
    if status == "ok":
        offers = item.get("offers_returned")
        if not _int(offers):
            return "unknown_status"  # zero-result cannot be decided without the count
        return "zero_result" if offers == 0 else "ok_with_offers"
    if status == "blocked":
        challenge = item.get("challenge_type")
        code = str(item.get("error_code") or "")
        if challenge in CHALLENGE_TYPES_CAPTCHA or _CAPTCHA_WAF_RE.search(code):
            return "captcha_waf"
        return "blocked"
    if status in ("timeout", "error", "unhealthy", "not_installed"):
        return status
    return "unknown_status"


def _outcomes_for(result: dict, marketplace: str) -> list:
    return [o for o in (result.get("source_outcomes") or []) if isinstance(o, dict) and o.get("source") == marketplace]


def _check_scan_errors(findings: list, cat: str, variant, rep, name: str, snap) -> None:
    """process_scan_errors must be a confirmed zero. Missing, corrupt or >0 is INCONCLUSIVE."""
    if not isinstance(snap, dict) or "process_scan_errors" not in snap:
        findings.append(_finding(INC, cat, variant, rep, f"{name}_scan_errors", "process_scan_errors missing"))
        return
    value = snap.get("process_scan_errors")
    if not _int(value) or value < 0:
        findings.append(_finding(INC, cat, variant, rep, f"{name}_scan_errors", f"process_scan_errors unreadable: {value!r}"))
    elif value > 0:
        findings.append(_finding(INC, cat, variant, rep, f"{name}_scan_errors",
                                 f"{value} process scan errors at {name}; RSS totals may be understated"))


def _rss_series_findings(findings: list, cat: str, variant, rep, row: dict) -> None:
    series = row.get("process_rss_time_series") or {}
    if not isinstance(series, dict) or not _num(series.get("sample_count")) or series.get("sample_count") < 2:
        findings.append(_finding(INC, cat, variant, rep, "rss_samples", "fewer than two one-second RSS samples"))
        return
    for field in ("python_rss_peak_bytes", "chromium_rss_peak_bytes", "renderer_rss_peak_bytes"):
        if not _num(series.get(field)) or series.get(field) <= 0:
            findings.append(_finding(INC, cat, variant, rep, f"rss_{field}", f"RSS series peak unavailable: {field}"))
    _check_scan_errors(findings, cat, variant, rep, "rss_series", series)


def _find_outcome_records(result: dict, findings: list, cat, variant, rep, label: str) -> None:
    outcomes = result.get("source_outcomes")
    if not isinstance(outcomes, list):
        findings.append(_finding(INC, cat, variant, rep, f"{label}_outcomes", "source_outcomes missing"))
        return
    if result.get("source_outcomes_count") is None:
        findings.append(_finding(INC, cat, variant, rep, f"{label}_outcome_count", "outcome count missing"))
    elif result.get("source_outcomes_count") != EXPECTED_SOURCES:
        findings.append(_finding(INC, cat, variant, rep, f"{label}_outcome_count",
                                 f"incomplete outcomes: count {result.get('source_outcomes_count')}, expected {EXPECTED_SOURCES}"))
    names = [o.get("source") for o in outcomes if isinstance(o, dict)]
    if len(set(names)) != len(names):
        findings.append(_finding(FAIL, cat, variant, rep, f"{label}_outcome_records",
                                 f"duplicated outcome records ({len(names)} records, {len(set(names))} unique sources)"))
    elif len(outcomes) != EXPECTED_SOURCES:
        findings.append(_finding(INC, cat, variant, rep, f"{label}_outcome_records",
                                 f"incomplete outcome records: {len(outcomes)} of {EXPECTED_SOURCES}"))
    for item in outcomes:
        if classify_outcome(item) == "unknown_status":
            findings.append(_finding(INC, cat, variant, rep, f"{label}_outcome_status",
                                     "unknown or corrupt outcome record, or undecidable zero-result"))
            break
    for marketplace in MARKETPLACES:
        found = _outcomes_for(result, marketplace)
        if not found:
            findings.append(_finding(INC, cat, variant, rep, f"{label}_{marketplace}", f"{marketplace} outcome missing"))
        elif len(found) > 1:
            findings.append(_finding(FAIL, cat, variant, rep, f"{label}_{marketplace}", f"{marketplace} outcome duplicated"))


# --------------------------------------------------------------------------- measurement
def measurement_findings(summary: dict) -> list:
    cat = "measurement"
    findings: list = []
    requested = summary.get("requested_sources")
    rows = _select_rows(summary, cat, findings)
    for (variant, rep), row in rows.items():
        results = row.get("results") if isinstance(row.get("results"), dict) else {}
        if not results:
            findings.append(_finding(INC, cat, variant, rep, "results_present", "results block missing"))
            continue
        if not isinstance(requested, list) or len(requested) != EXPECTED_SOURCES or len(set(requested)) != EXPECTED_SOURCES:
            findings.append(_finding(INC, cat, variant, rep, "requested_sources", "requested source list not recorded"))
        for label in SEARCH_LABELS:
            result = results.get(label)
            if not isinstance(result, dict):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_present", "search result missing"))
                continue
            if result.get("tool_error") is True:
                # Not a proven product defect: the call failed and the replicate has no valid measurement.
                findings.append(_finding(INC, cat, variant, rep, f"{label}_tool_error", "top-level MCP tool error"))
            queried = result.get("sources_queried")
            if not isinstance(queried, list):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_queried", "sources_queried missing"))
            elif isinstance(requested, list) and (set(queried) != set(requested) or len(queried) != EXPECTED_SOURCES):
                findings.append(_finding(FAIL, cat, variant, rep, f"{label}_queried",
                                         f"queried {len(queried)} sources, expected {EXPECTED_SOURCES} exact set"))
            _find_outcome_records(result, findings, cat, variant, rep, label)
            if not _num(result.get("duration_ms")):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_duration", "search duration missing"))
            metrics = result.get("metrics")
            if not isinstance(metrics, dict) or not _num(metrics.get("memory_peak_bytes")) or not _num(metrics.get("memory_current_bytes")):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_cgroup", "cgroup memory snapshot missing"))
                _check_scan_errors(findings, cat, variant, rep, label, {})
            else:
                _check_scan_errors(findings, cat, variant, rep, label, metrics)
            available = result.get("rss_metrics_available")
            if not isinstance(available, dict) or not _int(available.get("python_process_scan_errors")):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_rss_available",
                                         "rss_metrics_available.python_process_scan_errors missing"))
        cold = results.get("cold_metrics")
        if not isinstance(cold, dict) or not _num(cold.get("memory_current_bytes")):
            findings.append(_finding(INC, cat, variant, rep, "cold_cgroup", "cold cgroup snapshot missing"))
        _check_scan_errors(findings, cat, variant, rep, "cold", cold)
        parallel = results.get("parallel_search_metrics")
        if not isinstance(parallel, dict) or not _num(parallel.get("memory_current_bytes")):
            findings.append(_finding(INC, cat, variant, rep, "parallel_cgroup", "parallel cgroup snapshot missing"))
        _check_scan_errors(findings, cat, variant, rep, "parallel", parallel)
        if results.get("parallel_search_completed_requests") != 2:
            findings.append(_finding(INC, cat, variant, rep, "parallel_completed", "parallel completion count missing or not 2"))
        overlap = (row.get("timeline") or {}).get("parallel_search_overlap_ms")
        if not _num(overlap):
            findings.append(_finding(INC, cat, variant, rep, "parallel_overlap", "parallel overlap not recorded"))
        elif overlap <= 0:
            findings.append(_finding(FAIL, cat, variant, rep, "parallel_overlap", f"parallel calls did not overlap ({overlap} ms)"))
        if not _num(row.get("startup_ms")):
            findings.append(_finding(INC, cat, variant, rep, "startup_ms", "container startup time missing"))
        rss = row.get("rss_validation") or {}
        if rss.get("complete") is not True:
            findings.append(_finding(INC, cat, variant, rep, "rss_complete", f"RSS evidence incomplete: {rss.get('missing')}"))
        _rss_series_findings(findings, cat, variant, rep, row)
        final_rss = row.get("final_process_rss")
        if not isinstance(final_rss, dict):
            findings.append(_finding(INC, cat, variant, rep, "final_process_rss", "final process RSS missing"))
        else:
            _check_scan_errors(findings, cat, variant, rep, "final_rss", final_rss)
        sampling = row.get("cgroup_sampling") or {}
        if not _num(sampling.get("rows")) or sampling.get("rows") <= 0:
            findings.append(_finding(INC, cat, variant, rep, "cgroup_sampling", "no cgroup/CPU sampling rows"))
        elif not _num(sampling.get("unreadable")):
            findings.append(_finding(INC, cat, variant, rep, "cgroup_sampling", "unreadable count missing"))
        elif sampling.get("unreadable") > 0:
            findings.append(_finding(INC, cat, variant, rep, "cgroup_sampling",
                                     f"{sampling.get('unreadable')} of {sampling.get('rows')} sampling rows unreadable"))
        config = row.get("runtime_config") or {}
        if not _num(config.get("nano_cpus")):
            findings.append(_finding(INC, cat, variant, rep, "cpu_limit", "CPU limit not read from Docker"))
        elif config.get("nano_cpus") != NANO_CPUS:
            findings.append(_finding(FAIL, cat, variant, rep, "cpu_limit", f"CPU limit {config.get('nano_cpus')} nano-CPUs"))
        if not isinstance(config.get("docker_server_version"), str) or config.get("docker_server_version") in ("", "unknown"):
            findings.append(_finding(INC, cat, variant, rep, "docker_version", "Docker server version not recorded"))
        if not isinstance(config.get("image_id"), str) or not config.get("image_id"):
            findings.append(_finding(INC, cat, variant, rep, "image_id", "image id not recorded"))
        if not isinstance(row.get("final_cgroup"), dict):
            findings.append(_finding(INC, cat, variant, rep, "final_cgroup", "final cgroup snapshot unreadable"))
        if not isinstance(row.get("container_state_after_stop"), str):
            findings.append(_finding(INC, cat, variant, rep, "stop_state", "container stop state not recorded"))
    return findings


# --------------------------------------------------------------------------- comparability
def comparability_findings(summary: dict) -> list:
    """Renderer-limit comparability. Reported inside measurement_status.

    configured: the limit the harness asked for (summary level, pinned per mode).
    observed:   the limit read from each running browser command line (row level).
    observed != configured -> FAIL. Unknown observed or unknown configured -> INCONCLUSIVE.
    """
    cat = "measurement"
    findings: list = []
    configured = summary.get("configured_renderer_limit")
    expected = summary.get(EXPECTED_RENDERER_LIMIT_KEY)
    rows = _select_rows(summary, cat, [])  # missing rows are already reported by measurement
    if not _int(configured) or configured <= 0:
        findings.append(_finding(INC, cat, None, None, "renderer_limit_configured", "configured renderer limit not recorded"))
    elif not _int(expected):
        findings.append(_finding(INC, cat, None, None, "renderer_limit_expected", "pinned renderer limit not recorded"))
    elif configured != expected:
        findings.append(_finding(FAIL, cat, None, None, "renderer_limit_pinned",
                                 f"configured renderer limit {configured}, pinned {expected}"))
    for (variant, rep), row in rows.items():
        observed = row.get("observed_renderer_process_limit")
        if observed is None:
            findings.append(_finding(INC, cat, variant, rep, "renderer_limit_observed", "observed renderer limit unknown"))
        elif _int(configured) and observed != configured:
            findings.append(_finding(FAIL, cat, variant, rep, "renderer_limit_applied",
                                     f"configured renderer limit {configured} not applied; observed {observed}"))
    for rep in REPLICATES:
        base, opt = rows.get(("baseline", rep)), rows.get(("optimized", rep))
        if base is None or opt is None:
            continue
        b, o = base.get("observed_renderer_process_limit"), opt.get("observed_renderer_process_limit")
        if b is not None and o is not None and b != o:
            findings.append(_finding(FAIL, cat, None, rep, "renderer_limit_matched",
                                     f"observed renderer limit differs between variants: baseline {b}, optimized {o}"))
    return findings


# --------------------------------------------------------------------------- OOM / safety
def _oom_snapshot_findings(variant, rep, label, snap, findings, cat="oom_safety"):
    if not isinstance(snap, dict) or not isinstance(snap.get("oom_events"), dict):
        findings.append(_finding(INC, cat, variant, rep, f"{label}_oom_counters", "memory.events not readable"))
        return
    events = snap["oom_events"]
    for key in OOM_KEYS:
        value = events.get(key)
        if not _num(value):
            findings.append(_finding(INC, cat, variant, rep, f"{label}_{key}", f"{key} counter missing"))
        elif value > 0:
            findings.append(_finding(FAIL, cat, variant, rep, f"{label}_{key}", f"{key}={value} at {label}"))


def oom_findings(summary: dict) -> list:
    cat = "oom_safety"
    findings: list = []
    rows = _select_rows(summary, cat, findings)
    for (variant, rep), row in rows.items():
        results = row.get("results") if isinstance(row.get("results"), dict) else {}
        _oom_snapshot_findings(variant, rep, "cold", results.get("cold_metrics"), findings)
        for label in ("first_full_search", "repeat_full_search"):
            metrics = (results.get(label) or {}).get("metrics") if isinstance(results.get(label), dict) else None
            _oom_snapshot_findings(variant, rep, label, metrics, findings)
        _oom_snapshot_findings(variant, rep, "parallel", results.get("parallel_search_metrics"), findings)
        _oom_snapshot_findings(variant, rep, "final", row.get("final_metrics"), findings)
        before = row.get("container_state_before_stop")
        parts = before.split(";") if isinstance(before, str) else []
        if len(parts) != 3:
            findings.append(_finding(INC, cat, variant, rep, "state_before_stop", "container state before stop not recorded"))
        else:
            oom_flag, restart, running = parts
            if oom_flag == "true":
                findings.append(_finding(FAIL, cat, variant, rep, "container_oom_killed", "container OOM-killed"))
            if not restart.isdigit():
                findings.append(_finding(INC, cat, variant, rep, "restart_count", "restart count unreadable"))
            elif restart != "0":
                findings.append(_finding(FAIL, cat, variant, rep, "container_restarted", f"restart count {restart}"))
            if running != "true":
                findings.append(_finding(FAIL, cat, variant, rep, "container_running", "container not running before stop"))
        after = row.get("container_state_after_stop")
        after_parts = after.split(";") if isinstance(after, str) else []
        if len(after_parts) != 3 or after_parts[0] not in ("true", "false") or not after_parts[1].lstrip("-").isdigit():
            # Unreadable or missing state is unknown, not proof of an unclean stop.
            findings.append(_finding(INC, cat, variant, rep, "state_after_stop", "container state after stop not recorded or unreadable"))
        elif after != FINAL_CLEAN_STOP:
            findings.append(_finding(FAIL, cat, variant, rep, "clean_stop", f"container did not stop cleanly: {after}"))
        final_cgroup = row.get("final_cgroup")
        if not isinstance(final_cgroup, dict):
            findings.append(_finding(INC, cat, variant, rep, "memory_limit", "final cgroup limit unreadable"))
        else:
            limit = (row.get("runtime_config") or {}).get("memory_limit_bytes")
            if not _num(limit):
                findings.append(_finding(INC, cat, variant, rep, "memory_limit", "Docker memory limit not recorded"))
            elif limit != MEMORY_LIMIT_BYTES:
                findings.append(_finding(FAIL, cat, variant, rep, "memory_limit", f"memory limit {limit} bytes, expected 2 GiB"))
            cgroup_limit = final_cgroup.get("memory_limit_bytes")
            if not _num(cgroup_limit):
                findings.append(_finding(INC, cat, variant, rep, "cgroup_limit", "cgroup memory.max not numeric"))
            elif cgroup_limit != MEMORY_LIMIT_BYTES:
                findings.append(_finding(FAIL, cat, variant, rep, "cgroup_limit", f"cgroup limit {cgroup_limit} bytes"))
    return findings


# --------------------------------------------------------------------------- provenance
def provenance_findings(summary: dict) -> list:
    cat = "provenance"
    findings: list = []
    pins = {"baseline": summary.get("expected_baseline_sha"), "optimized": summary.get("expected_optimized_sha")}
    for variant in VARIANTS:
        recorded = summary.get(f"{variant}_sha")
        expected = pins[variant]
        if not isinstance(expected, str) or not _SHA_RE.match(expected):
            findings.append(_finding(INC, cat, variant, None, "pinned_sha", "no pinned expected SHA for this run"))
        if not isinstance(recorded, str) or not _SHA_RE.match(recorded):
            findings.append(_finding(INC, cat, variant, None, "recorded_sha", "recorded SHA missing or malformed"))
        elif isinstance(expected, str) and _SHA_RE.match(expected) and recorded != expected:
            findings.append(_finding(FAIL, cat, variant, None, "sha_matches_pin", f"recorded {recorded}, pinned {expected}"))
    for (variant, rep), matches in _row_map(summary).items():
        if variant not in VARIANTS:
            continue
        for row in matches:
            row_sha = row.get("variant_sha")
            if not isinstance(row_sha, str) or not _SHA_RE.match(row_sha):
                findings.append(_finding(INC, cat, variant, rep, "row_sha", "replicate SHA missing"))
            elif row_sha != summary.get(f"{variant}_sha"):
                findings.append(_finding(FAIL, cat, variant, rep, "row_sha", "replicate SHA differs from run SHA"))
    return findings


# --------------------------------------------------------------------------- WB/Ozon table
def marketplace_table(summary: dict) -> dict:
    """WB/Ozon outcomes per variant and source: every search of every replicate is one request.

    Values come only from the recorded outcomes. A missing row or outcome is `missing`, never a
    source error. A corrupt outcome is `unknown_status` (INCONCLUSIVE).
    """
    table: dict = {}
    grouped = _row_map(summary)
    for variant in VARIANTS:
        table[variant] = {}
        for marketplace in MARKETPLACES:
            counts = {key: 0 for key in OUTCOME_CATEGORIES}
            counts["total"] = 0
            for rep in REPLICATES:
                matches = grouped.get((variant, rep), [])
                row = matches[0] if len(matches) == 1 else None
                results = (row or {}).get("results") if isinstance((row or {}).get("results"), dict) else {}
                for label in SEARCH_LABELS:
                    counts["total"] += 1
                    result = results.get(label) if isinstance(results.get(label), dict) else None
                    found = _outcomes_for(result, marketplace) if result else []
                    if not found:
                        counts["missing"] += 1
                    elif len(found) > 1:
                        counts["duplicate"] += 1
                    else:
                        counts[classify_outcome(found[0])] += 1
            counts["ok"] = counts["ok_with_offers"] + counts["zero_result"]
            counts["accounted"] = sum(counts[k] for k in OUTCOME_CATEGORIES) == counts["total"]
            table[variant][marketplace] = counts
    return table


def marketplace_markdown(table: dict) -> str:
    head = ("| Variant | Source | Total | OK | Timeout | Blocked | Error | Unhealthy | Not installed "
            "| Zero-result | CAPTCHA/WAF | Missing |")
    rule = "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"
    lines = [head, rule]
    notes = []
    for variant in VARIANTS:
        for marketplace in MARKETPLACES:
            e = (table or {}).get(variant, {}).get(marketplace, {})
            lines.append("| {v} | {m} | {t} | {ok} | {to} | {b} | {er} | {uh} | {ni} | {z} | {c} | {mi} |".format(
                v=variant, m=marketplace, t=e.get("total"), ok=e.get("ok"), to=e.get("timeout"),
                b=e.get("blocked"), er=e.get("error"), uh=e.get("unhealthy"), ni=e.get("not_installed"),
                z=e.get("zero_result"), c=e.get("captcha_waf"), mi=e.get("missing")))
            if e.get("unknown_status") or e.get("duplicate"):
                notes.append(f"{variant}/{marketplace}: corrupt or unknown outcomes {e.get('unknown_status')}, "
                             f"duplicate outcomes {e.get('duplicate')} (both prevent a verdict)")
    lines.append("")
    lines.append("OK = status `ok` (ok with offers, plus zero-result). Zero-result = ok with offers_returned exactly 0. "
                 "Blocked and CAPTCHA/WAF are disjoint: a CAPTCHA/WAF block is counted only under CAPTCHA/WAF. "
                 "Missing = no outcome recorded for that search; it is not a source error.")
    lines.extend(notes)
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------- verdict
def _status(findings: list) -> str:
    if any(f["status"] == FAIL for f in findings):
        return FAIL
    if any(f["status"] == INC for f in findings):
        return INC
    return PASS


def compute_statuses(summary: dict) -> dict:
    # Every harness event and legacy item enters exactly once, through harness_event_findings. Built-in
    # findings and coded items for the same condition are merged by _dedupe.
    events = harness_event_findings(summary)
    conc = _dedupe(concurrency_findings(summary) + _by_category(events, "concurrency"))
    meas = _dedupe(measurement_findings(summary) + comparability_findings(summary) + _by_category(events, "measurement"))
    oom = _dedupe(oom_findings(summary) + _by_category(events, "oom_safety"))
    prov = _dedupe(provenance_findings(summary) + _by_category(events, "provenance"))
    statuses = {
        "concurrency_status": _status(conc),
        "measurement_status": _status(meas),
        "oom_safety_status": _status(oom),
    }
    # overall: any FAIL -> FAIL; else any INCONCLUSIVE -> INCONCLUSIVE; else PASS. Every finding
    # (built-in, harness event, legacy item) takes part in this decision.
    statuses["overall_status"] = _status(conc + meas + oom + prov)
    reasons = {
        "concurrency": conc,
        "measurement": meas,
        "oom_safety": oom,
        "provenance": prov,
    }
    return {"statuses": statuses, "reasons": reasons, "provenance_status": _status(prov)}


def replicate_metrics(row: dict) -> dict:
    """Per-replicate measurement fields, derived only from recorded runtime data (None when absent)."""
    results = row.get("results") if isinstance(row.get("results"), dict) else {}
    searches = {label: results.get(label) for label in SEARCH_LABELS if isinstance(results.get(label), dict)}
    counts = {key: 0 for key in OUTCOME_CATEGORIES}
    counts["sources_processed"] = 0
    for result in searches.values():
        for item in result.get("source_outcomes") or []:
            counts["sources_processed"] += 1
            counts[classify_outcome(item)] += 1
    cold = results.get("cold_metrics") if isinstance(results.get("cold_metrics"), dict) else {}
    final = row.get("final_metrics") if isinstance(row.get("final_metrics"), dict) else {}
    runtime = row.get("runtime_config") or {}
    state = row.get("container_state_before_stop")
    restart = None
    if isinstance(state, str) and state.count(";") == 2 and state.split(";")[1].isdigit():
        restart = int(state.split(";")[1])
    return {
        "variant_sha": row.get("variant_sha"),
        "docker_server_version": runtime.get("docker_server_version"),
        "image_id": runtime.get("image_id"),
        "memory_limit_bytes": runtime.get("memory_limit_bytes"),
        "memory_swap_bytes": runtime.get("memory_swap_bytes"),
        "nano_cpus": runtime.get("nano_cpus"),
        "runtime_source_concurrency": row.get("observed_runtime_source_concurrency"),
        "configured_renderer_process_limit": row.get("configured_renderer_process_limit"),
        "observed_renderer_process_limit": row.get("observed_renderer_process_limit"),
        "searches_executed": len(searches),
        "source_outcome_counts": counts,
        "oom_events_before_searches": cold.get("oom_events"),
        "oom_events_after_searches": final.get("oom_events"),
        "restart_count": restart,
        "container_state_before_stop": state,
        "container_state_after_stop": row.get("container_state_after_stop"),
        "search_duration_ms": {label: result.get("duration_ms") for label, result in searches.items()},
        "startup_ms": row.get("startup_ms"),
        "cgroup_peak_bytes": final.get("memory_peak_bytes"),
    }


def finalize_summary(summary: dict) -> dict:
    verdict = compute_statuses(summary)
    statuses = verdict["statuses"]
    summary.update(statuses)
    summary["provenance_status"] = verdict["provenance_status"]
    summary["statuses"] = statuses
    summary["status_reasons"] = verdict["reasons"]
    summary["marketplace_outcomes_table"] = marketplace_table(summary)
    for row in summary.get("replicates", []) or []:
        if isinstance(row, dict) and "results" in row:
            row["replicate_metrics"] = replicate_metrics(row)
    summary["comparison_valid"] = statuses["overall_status"] == PASS
    summary["comparison_scope"] = COMPARISON_SCOPE
    return summary


def _write_atomic(path: str, text: str) -> None:
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.write(text)
    os.replace(tmp, path)


def _main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    fin = sub.add_parser("finalize", help="compute the statuses and WB/Ozon table for a summary JSON")
    fin.add_argument("--summary", required=True, help="summary JSON written by the harness (read)")
    fin.add_argument("--out", required=True, help="finalized summary JSON (write, atomic)")
    fin.add_argument("--markdown-out", default=None, help="WB/Ozon markdown table (write, atomic)")
    args = parser.parse_args(argv)
    try:
        with open(args.summary, encoding="utf-8") as fh:
            summary = json.load(fh)
        if not isinstance(summary, dict):
            raise ValueError("summary is not a JSON object")
        # Pins come from the workflow; absent pins make the provenance check INCONCLUSIVE.
        summary["expected_baseline_sha"] = os.environ.get("EXPECTED_BASE_SHA", "") or None
        summary["expected_optimized_sha"] = os.environ.get("EXPECTED_OPTIMIZED_SHA", "") or None
        finalized = finalize_summary(summary)
        _write_atomic(args.out, json.dumps(finalized, ensure_ascii=False, indent=2))
        if args.markdown_out:
            _write_atomic(args.markdown_out, marketplace_markdown(finalized["marketplace_outcomes_table"]))
    except Exception as exc:  # internal error: exit 2, never a verdict
        print(json.dumps({"finalize_error": f"{type(exc).__name__}: {str(exc)[:300]}"}), file=sys.stderr)
        return 2
    print(json.dumps({"statuses": finalized["statuses"], "provenance_status": finalized["provenance_status"],
                      "comparison_valid": finalized["comparison_valid"]}, sort_keys=True))
    return 0 if finalized["comparison_valid"] else 1


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
