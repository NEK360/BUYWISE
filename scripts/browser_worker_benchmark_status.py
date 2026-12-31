#!/usr/bin/env python3
"""Independent verdicts for the Browser Worker RAM benchmark summary (no Docker).

Four separate statuses, each one of PASS / FAIL / INCONCLUSIVE:

  concurrency_status  runtime source concurrency, override presence/absence, runtime event
  measurement_status  per-replicate completeness of the required measurements
  oom_safety_status   cgroup OOM counters, container OOM/restart/stop state, memory limit
  overall_status      PASS only when every required status and the provenance check are PASS

Rules (the same for every category):
  FAIL          a violation that is actually observed (wrong value present, counter > 0,
                wrong SHA, container OOM-killed or restarted).
  INCONCLUSIVE  data is missing, unparsed, unknown, or an expected replicate row is absent.
  PASS          every check of the category passed for every expected replicate.

Missing data is never PASS. Zero-result is never inferred from `ok`: a marketplace outcome
is zero-result only when its status is `ok` and `offers_returned` is exactly 0.

Upstream SourceOutcome.status vocabulary (ru-marketplace-mcp ea295dab, models_output.py):
ok, blocked, timeout, error, unhealthy, not_installed. CAPTCHA/WAF is not a status; it is
read from `challenge_type` (captcha, login_or_captcha) or from an `error_code` containing
captcha or waf, on a `blocked` outcome.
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
BEFORE_STOP_RUNNING = ("false", "0", "true")  # OOMKilled;RestartCount;Running before stop
CONCURRENCY_MISMATCH_CODES = {"runtime_concurrency_mismatch", "runtime_event_mismatch"}
OUTCOME_CATEGORIES = (
    "ok_with_offers", "zero_result", "timeout", "blocked", "captcha_waf",
    "error", "unknown_status", "duplicate", "missing",
)
COMPARISON_SCOPE = (
    "The two images differ in production components beyond source concurrency (patch chain, "
    "MCP auth, entrypoint, nginx template, package.json). RAM deltas are NOT attributable "
    "solely to concurrency."
)
_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_CAPTCHA_WAF_RE = re.compile(r"captcha|waf", re.IGNORECASE)

PASS, FAIL, INC = "PASS", "FAIL", "INCONCLUSIVE"


def _finding(status: str, category: str, variant: str | None, replicate: int | None, check: str, reason: str) -> dict:
    return {"status": status, "category": category, "variant": variant, "replicate": replicate,
            "check": check, "reason": reason}


def _num(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _row_map(summary: dict) -> dict:
    """(variant, replicate) -> row. Duplicated rows make the key ambiguous; they are reported."""
    rows: dict = {}
    for row in summary.get("replicates", []) or []:
        if not isinstance(row, dict):
            continue
        key = (row.get("variant"), row.get("replicate"))
        rows.setdefault(key, []).append(row)
    return rows


def _select_rows(summary: dict, category: str, findings: list) -> dict:
    """Return the single row per expected (variant, replicate); report missing/duplicate/unparsed."""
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


# --------------------------------------------------------------------------- measurement
def classify_outcome(item) -> str:
    """Map one worker SourceOutcome to exactly one category. Never maps ok to 'has offers'."""
    if not isinstance(item, dict):
        return "unknown_status"
    status = item.get("status")
    if status == "ok":
        offers = item.get("offers_returned")
        if not isinstance(offers, int) or isinstance(offers, bool):
            return "unknown_status"  # zero-result cannot be decided without the count
        return "zero_result" if offers == 0 else "ok_with_offers"
    if status == "timeout":
        return "timeout"
    if status == "blocked":
        challenge = item.get("challenge_type")
        code = str(item.get("error_code") or "")
        if challenge in ("captcha", "login_or_captcha") or _CAPTCHA_WAF_RE.search(code):
            return "captcha_waf"
        return "blocked"
    if status in ("error", "unhealthy", "not_installed"):
        return "error"
    return "unknown_status"


def _outcomes_for(result: dict, marketplace: str) -> list:
    return [o for o in (result.get("source_outcomes") or []) if isinstance(o, dict) and o.get("source") == marketplace]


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
        for label in SEARCH_LABELS:
            result = results.get(label)
            if not isinstance(result, dict):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_present", "search result missing"))
                continue
            if result.get("tool_error") is True:
                findings.append(_finding(FAIL, cat, variant, rep, f"{label}_tool_error", "top-level MCP tool error"))
            if not isinstance(requested, list) or len(requested) != EXPECTED_SOURCES:
                findings.append(_finding(INC, cat, variant, rep, "requested_sources", "requested source list not recorded"))
            queried = result.get("sources_queried")
            if not isinstance(queried, list):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_queried", "sources_queried missing"))
            elif isinstance(requested, list) and (set(queried) != set(requested) or len(queried) != EXPECTED_SOURCES):
                findings.append(_finding(FAIL, cat, variant, rep, f"{label}_queried",
                                         f"queried {len(queried)} sources, expected {EXPECTED_SOURCES} exact set"))
            outcomes = result.get("source_outcomes")
            if not isinstance(outcomes, list):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_outcomes", "source_outcomes missing"))
                outcomes = []
            # Incomplete outcomes (count or records missing) are INCONCLUSIVE: the cause cannot be
            # attributed from the record alone. A duplicated outcome is a confirmed aggregation fault.
            if result.get("source_outcomes_count") is None:
                findings.append(_finding(INC, cat, variant, rep, f"{label}_outcome_count", "outcome count missing"))
            elif result.get("source_outcomes_count") != EXPECTED_SOURCES:
                findings.append(_finding(INC, cat, variant, rep, f"{label}_outcome_count",
                                         f"incomplete outcomes: count {result.get('source_outcomes_count')}, expected {EXPECTED_SOURCES}"))
            if outcomes:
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
                                             "unknown outcome status or undecidable zero-result"))
                    break
            for marketplace in MARKETPLACES:
                found = _outcomes_for(result, marketplace)
                if not found:
                    findings.append(_finding(INC, cat, variant, rep, f"{label}_{marketplace}",
                                             f"{marketplace} outcome missing"))
                elif len(found) > 1:
                    findings.append(_finding(FAIL, cat, variant, rep, f"{label}_{marketplace}",
                                             f"{marketplace} outcome duplicated"))
            if not _num(result.get("duration_ms")):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_duration", "search duration missing"))
            metrics = result.get("metrics")
            if not isinstance(metrics, dict) or not _num(metrics.get("memory_peak_bytes")) or not _num(metrics.get("memory_current_bytes")):
                findings.append(_finding(INC, cat, variant, rep, f"{label}_cgroup", "cgroup memory snapshot missing"))
        cold = results.get("cold_metrics")
        if not isinstance(cold, dict) or not _num(cold.get("memory_current_bytes")):
            findings.append(_finding(INC, cat, variant, rep, "cold_cgroup", "cold cgroup snapshot missing"))
        parallel = results.get("parallel_search_metrics")
        if not isinstance(parallel, dict) or not _num(parallel.get("memory_current_bytes")):
            findings.append(_finding(INC, cat, variant, rep, "parallel_cgroup", "parallel cgroup snapshot missing"))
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
        series = row.get("process_rss_time_series") or {}
        if not _num(series.get("sample_count")) or series.get("sample_count") < 2:
            findings.append(_finding(INC, cat, variant, rep, "rss_samples", "fewer than two one-second RSS samples"))
        sampling = row.get("cgroup_sampling") or {}
        if not _num(sampling.get("rows")) or sampling.get("rows") <= 0:
            findings.append(_finding(INC, cat, variant, rep, "cgroup_sampling", "no cgroup/CPU sampling rows"))
        elif _num(sampling.get("unreadable")) and sampling.get("unreadable") > 0:
            findings.append(_finding(INC, cat, variant, rep, "cgroup_sampling",
                                     f"{sampling.get('unreadable')} of {sampling.get('rows')} sampling rows unreadable"))
        elif not _num(sampling.get("unreadable")):
            findings.append(_finding(INC, cat, variant, rep, "cgroup_sampling", "unreadable count missing"))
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
        if not isinstance(row.get("final_process_rss"), dict):
            findings.append(_finding(INC, cat, variant, rep, "final_process_rss", "final process RSS missing"))
        if not isinstance(row.get("container_state_after_stop"), str):
            findings.append(_finding(INC, cat, variant, rep, "stop_state", "container stop state not recorded"))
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
        if not isinstance(after, str):
            findings.append(_finding(INC, cat, variant, rep, "state_after_stop", "container state after stop not recorded"))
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
    rows = _row_map(summary)
    for (variant, rep), matches in rows.items():
        for row in matches:
            if variant not in VARIANTS:
                continue
            row_sha = row.get("variant_sha")
            if not isinstance(row_sha, str) or not _SHA_RE.match(row_sha):
                findings.append(_finding(INC, cat, variant, rep, "row_sha", "replicate SHA missing"))
            elif row_sha != summary.get(f"{variant}_sha"):
                findings.append(_finding(FAIL, cat, variant, rep, "row_sha", "replicate SHA differs from run SHA"))
    return findings


# --------------------------------------------------------------------------- marketplace table
def marketplace_table(summary: dict) -> dict:
    """WB/Ozon outcomes per variant: every search of every replicate is one request."""
    table: dict = {}
    grouped = _row_map(summary)
    for variant in VARIANTS:
        table[variant] = {}
        for marketplace in MARKETPLACES:
            counts = {key: 0 for key in OUTCOME_CATEGORIES}
            counts["total_requests"] = 0
            for rep in REPLICATES:
                matches = grouped.get((variant, rep), [])
                row = matches[0] if len(matches) == 1 else None
                results = (row or {}).get("results") if isinstance((row or {}).get("results"), dict) else {}
                for label in SEARCH_LABELS:
                    counts["total_requests"] += 1
                    result = results.get(label) if isinstance(results.get(label), dict) else None
                    found = _outcomes_for(result, marketplace) if result else []
                    if not found:
                        counts["missing"] += 1
                    elif len(found) > 1:
                        counts["duplicate"] += 1
                    else:
                        counts[classify_outcome(found[0])] += 1
            counts["ok_status_total"] = counts["ok_with_offers"] + counts["zero_result"]
            counts["accounted"] = sum(counts[k] for k in OUTCOME_CATEGORIES) == counts["total_requests"]
            table[variant][marketplace] = counts
    return table


# --------------------------------------------------------------------------- verdict
def _status(findings: list) -> str:
    if any(f["status"] == FAIL for f in findings):
        return FAIL
    if any(f["status"] == INC for f in findings):
        return INC
    return PASS


def compute_statuses(summary: dict) -> dict:
    conc = concurrency_findings(summary)
    meas = measurement_findings(summary)
    oom = oom_findings(summary)
    prov = provenance_findings(summary)
    comp = comparability_findings(summary)
    statuses = {
        "concurrency_status": _status(conc),
        "measurement_status": _status(meas),
        "oom_safety_status": _status(oom),
    }
    legacy = summary.get("validation_failures") or []
    required = [statuses["concurrency_status"], statuses["measurement_status"], statuses["oom_safety_status"],
                _status(prov), _status(comp)]
    if FAIL in required:
        overall = FAIL
    elif all(s == PASS for s in required) and not legacy:
        overall = PASS
    else:
        overall = INC
    statuses["overall_status"] = overall
    reasons = {
        "concurrency": conc,
        "measurement": meas,
        "oom_safety": oom,
        "provenance": prov,
        "comparability": comp,
        "legacy_validation_failures": legacy,
    }
    return {"statuses": statuses, "reasons": reasons, "provenance_status": _status(prov)}


def comparability_findings(summary: dict) -> list:
    """Matched conditions. Confirmed mismatches are FAIL; unknown values are INCONCLUSIVE.

    Renderer limit: each container must apply the configured renderer limit as read from its
    running browser command line, and both variants must match each other per replicate.
    A hard-coded limit in an image (ignoring the env) is a confirmed condition violation.
    """
    cat = "comparability"
    findings: list = []
    configured = summary.get("configured_renderer_limit")
    rows = _select_rows(summary, cat, findings)
    for (variant, rep), row in rows.items():
        effective = row.get("effective_renderer_process_limit")
        if effective is None:
            findings.append(_finding(INC, cat, variant, rep, "renderer_limit_read", "effective renderer limit not read"))
        elif not _num(configured) or configured <= 0:
            findings.append(_finding(INC, cat, variant, rep, "renderer_limit_configured", "configured renderer limit not recorded"))
        elif effective != configured:
            findings.append(_finding(FAIL, cat, variant, rep, "renderer_limit_applied",
                                     f"configured renderer limit {configured} not applied; effective {effective}"))
    for rep in REPLICATES:
        base = rows.get(("baseline", rep))
        opt = rows.get(("optimized", rep))
        if base is None or opt is None:
            continue
        b, o = base.get("effective_renderer_process_limit"), opt.get("effective_renderer_process_limit")
        if b is not None and o is not None and b != o:
            findings.append(_finding(FAIL, cat, None, rep, "renderer_limit_matched",
                                     f"renderer limit differs between variants: baseline {b}, optimized {o}"))
    return findings


def replicate_metrics(row: dict) -> dict:
    """Per-replicate measurement fields, derived only from recorded runtime data (None when absent)."""
    results = row.get("results") if isinstance(row.get("results"), dict) else {}
    searches = {label: results.get(label) for label in SEARCH_LABELS if isinstance(results.get(label), dict)}
    counts = {key: 0 for key in OUTCOME_CATEGORIES}
    counts["sources_processed"] = 0
    for result in searches.values():
        for item in result.get("source_outcomes") or []:
            counts["sources_processed"] += 1
            counts[classify_outcome(item)] = counts.get(classify_outcome(item), 0) + 1
    oom_before = (results.get("cold_metrics") or {}).get("oom_events") if isinstance(results.get("cold_metrics"), dict) else None
    oom_after = row.get("final_metrics", {}).get("oom_events") if isinstance(row.get("final_metrics"), dict) else None
    return {
        "variant_sha": row.get("variant_sha"),
        "docker_server_version": (row.get("runtime_config") or {}).get("docker_server_version"),
        "memory_limit_bytes": (row.get("runtime_config") or {}).get("memory_limit_bytes"),
        "memory_swap_bytes": (row.get("runtime_config") or {}).get("memory_swap_bytes"),
        "nano_cpus": (row.get("runtime_config") or {}).get("nano_cpus"),
        "runtime_source_concurrency": row.get("observed_runtime_source_concurrency"),
        "renderer_process_limit_effective": row.get("effective_renderer_process_limit"),
        "searches_executed": len(searches),
        "source_outcome_counts": counts,
        "oom_events_before_searches": oom_before,
        "oom_events_after_searches": oom_after,
        "restart_count": (lambda s: int(s.split(";")[1]) if isinstance(s, str) and s.count(";") == 2 and s.split(";")[1].isdigit() else None)(row.get("container_state_before_stop")),
        "container_state_before_stop": row.get("container_state_before_stop"),
        "container_state_after_stop": row.get("container_state_after_stop"),
        "search_duration_ms": {label: result.get("duration_ms") for label, result in searches.items()},
        "startup_ms": row.get("startup_ms"),
        "cgroup_peak_bytes": (row.get("final_metrics") or {}).get("memory_peak_bytes") if isinstance(row.get("final_metrics"), dict) else None,
        "sources_processed_per_search": {label: result.get("source_outcomes_count") for label, result in searches.items()},
    }


def marketplace_markdown(table: dict) -> str:
    head = "| variant | marketplace | total | ok (status) | ok with offers | zero-result | timeout | blocked | CAPTCHA/WAF | error | unknown | duplicate | missing |"
    rule = "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"
    lines = [head, rule]
    for variant in VARIANTS:
        for marketplace in MARKETPLACES:
            e = table.get(variant, {}).get(marketplace, {})
            lines.append("| {v} | {m} | {t} | {ok} | {wo} | {z} | {to} | {b} | {c} | {er} | {u} | {d} | {mi} |".format(
                v=variant, m=marketplace, t=e.get("total_requests"), ok=e.get("ok_status_total"),
                wo=e.get("ok_with_offers"), z=e.get("zero_result"), to=e.get("timeout"), b=e.get("blocked"),
                c=e.get("captcha_waf"), er=e.get("error"), u=e.get("unknown_status"), d=e.get("duplicate"),
                mi=e.get("missing")))
    lines.append("")
    lines.append("ok counts status only. zero-result (ok with 0 offers) is shown separately; ok is not proof of offers.")
    return "\n".join(lines) + "\n"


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


def _main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    fin = sub.add_parser("finalize", help="compute the four statuses and WB/Ozon table for a summary JSON")
    fin.add_argument("--summary", required=True, help="summary JSON written by the harness (read)")
    fin.add_argument("--out", required=True, help="finalized summary JSON (write)")
    fin.add_argument("--markdown-out", default=None, help="optional WB/Ozon markdown table (write)")
    args = parser.parse_args(argv)
    with open(args.summary, encoding="utf-8") as fh:
        summary = json.load(fh)
    # Pins are supplied by the workflow; absent pins make the provenance check INCONCLUSIVE.
    summary["expected_baseline_sha"] = os.environ.get("EXPECTED_BASE_SHA", "") or None
    summary["expected_optimized_sha"] = os.environ.get("EXPECTED_OPTIMIZED_SHA", "") or None
    finalized = finalize_summary(summary)
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(finalized, fh, ensure_ascii=False, indent=2)
    if args.markdown_out:
        with open(args.markdown_out, "w", encoding="utf-8") as fh:
            fh.write(marketplace_markdown(finalized["marketplace_outcomes_table"]))
    print(json.dumps({"statuses": finalized["statuses"], "provenance_status": finalized["provenance_status"],
                      "comparison_valid": finalized["comparison_valid"]}, sort_keys=True))
    return 0 if finalized["comparison_valid"] else 1


if __name__ == "__main__":
    sys.exit(_main(sys.argv[1:]))
