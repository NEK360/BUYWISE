#!/usr/bin/env python3
"""Unit tests for the four benchmark statuses. No Docker, no network.

Synthetic summaries are built from one complete, passing replicate template. Each test changes
exactly the fields it needs, so a regression shows up as a changed status rather than a
changed fixture.
"""
from __future__ import annotations

import copy
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import browser_worker_benchmark_status as bws  # noqa: E402

PASS, FAIL, INC = bws.PASS, bws.FAIL, bws.INC
BASE_SHA = "a" * 40
OPT_SHA = "b" * 40
GIB2 = 2 * 1024**3
REQUESTED = ["wildberries", "ozon"] + [f"src{i:02d}" for i in range(47)]
EXPECTED = {"baseline": 16, "optimized": 4}
SHAS = {"baseline": BASE_SHA, "optimized": OPT_SHA}


RSS = {"python_rss_bytes": 1000, "chromium_rss_bytes": 2000, "renderer_rss_bytes": 500, "process_scan_errors": 0}


def outcome(source, status="ok", offers=2, **extra):
    item = {"source": source, "status": status, "error_code": None, "elapsed_ms": 100,
            "detail": "", "offers_returned": offers, "challenge_type": None,
            "requires_user_action": False}
    item.update(extra)
    return item


def search_result():
    outcomes = [outcome(s, offers=2 if s in ("wildberries", "ozon") else 1) for s in REQUESTED]
    metrics = {**RSS, "memory_peak_bytes": 900_000_000, "memory_current_bytes": 800_000_000,
               "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}}
    return {
        "rss_metrics_available": {"python_process_scan_errors": 0, "chromium_processes": 3, "renderer_processes": 1},
        "tool_error": False,
        "sources_queried": list(REQUESTED),
        "sources_queried_count": 49,
        "source_outcomes_count": 49,
        "source_outcomes": outcomes,
        "duration_ms": 12000,
        "metrics": metrics,
    }


def replicate(variant, rep, native=True):
    expected = EXPECTED[variant]
    results = {label: search_result() for label in bws.SEARCH_LABELS}
    results["cold_metrics"] = {**RSS, "memory_current_bytes": 300_000_000, "memory_peak_bytes": 400_000_000,
                               "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}}
    results["parallel_search_metrics"] = {**RSS, "memory_current_bytes": 850_000_000, "memory_peak_bytes": 950_000_000,
                                          "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}}
    results["parallel_search_completed_requests"] = 2
    row = {
        "variant": variant,
        "replicate": rep,
        "variant_sha": SHAS[variant],
        "observed_runtime_source_concurrency": expected,
        "container_env_has_concurrency_override": False,
        "explicit_source_concurrency_override": None,
        "results": results,
        "timeline": {"parallel_search_overlap_ms": 5000},
        "startup_ms": 4000,
        "rss_validation": {"complete": True, "missing": {}},
        "process_rss_time_series": {"sample_count": 60, "python_rss_peak_bytes": 1000, "chromium_rss_peak_bytes": 2000,
                                    "renderer_rss_peak_bytes": 500, "process_scan_errors": 0},
        "cgroup_sampling": {"rows": 100, "unreadable": 0},
        "runtime_config": {"memory_limit_bytes": GIB2, "nano_cpus": 1_000_000_000,
                           "docker_server_version": "27.0.1", "image_id": "sha256:" + "c" * 12},
        "final_cgroup": {"memory_current_bytes": 800_000_000, "memory_peak_bytes": 950_000_000,
                         "memory_limit_bytes": GIB2, "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}},
        "final_process_rss": {"python_rss_bytes": 1, "chromium_rss_bytes": 2, "renderer_rss_bytes": 1, "process_scan_errors": 0},
        "final_metrics": {**RSS, "memory_current_bytes": 800_000_000, "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}},
        "observed_renderer_process_limit": 2,
        "container_state_before_stop": "false;0;true",
        "container_state_after_stop": "false;0;0",
        "runtime_concurrency_verification": None,
    }
    if native:
        event = {"value": expected} if variant == "optimized" else {"value": None}
        row["runtime_concurrency_verification"] = {"ok": True, "error_codes": [], "event": event,
                                                   "override_absent": True}
    else:
        row["explicit_source_concurrency_override"] = expected
        row["container_env_has_concurrency_override"] = True
        row["runtime_concurrency_verification"] = None
    return row


def summary(native=True):
    rows = [replicate(v, r, native) for v in bws.VARIANTS for r in bws.REPLICATES]
    return {
        "native_default_comparison": native,
        "expected_source_concurrency": dict(EXPECTED),
        "requested_sources": list(REQUESTED),
        "baseline_sha": BASE_SHA,
        "optimized_sha": OPT_SHA,
        "expected_baseline_sha": BASE_SHA,
        "expected_optimized_sha": OPT_SHA,
        "configured_renderer_limit": 2,
        "expected_renderer_limit": 2,
        "harness_events": [],
        "replicates": rows,
    }


def row_of(s, variant, rep):
    return next(r for r in s["replicates"] if r["variant"] == variant and r["replicate"] == rep)


def statuses(s):
    return bws.compute_statuses(s)["statuses"]


def checks(s, category):
    return [f for f in bws.compute_statuses(s)["reasons"][category]]


class AllPass(unittest.TestCase):
    def test_complete_native_run_passes_every_status(self):
        st = statuses(summary())
        self.assertEqual(st, {"concurrency_status": PASS, "measurement_status": PASS,
                              "oom_safety_status": PASS, "overall_status": PASS})

    def test_complete_explicit_run_passes_every_status(self):
        st = statuses(summary(native=False))
        self.assertEqual(st["concurrency_status"], PASS)
        self.assertEqual(st["overall_status"], PASS)

    def test_empty_summary_is_inconclusive_never_pass(self):
        st = statuses({})
        self.assertEqual(st["overall_status"], INC)
        self.assertNotEqual(st["concurrency_status"], PASS)
        self.assertNotEqual(st["measurement_status"], PASS)
        self.assertNotEqual(st["oom_safety_status"], PASS)


class ConcurrencyStatus(unittest.TestCase):
    def test_native_baseline_observed_wrong_is_fail(self):
        s = summary()
        row_of(s, "baseline", 1)["observed_runtime_source_concurrency"] = 4
        self.assertEqual(statuses(s)["concurrency_status"], FAIL)

    def test_native_unknown_observed_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 2)["observed_runtime_source_concurrency"] = None
        self.assertEqual(statuses(s)["concurrency_status"], INC)

    def test_override_present_in_native_container_is_fail(self):
        s = summary()
        row_of(s, "baseline", 3)["container_env_has_concurrency_override"] = True
        self.assertEqual(statuses(s)["concurrency_status"], FAIL)

    def test_override_state_unknown_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 3)["container_env_has_concurrency_override"] = None
        self.assertEqual(statuses(s)["concurrency_status"], INC)

    def test_optimized_event_missing_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 1)["runtime_concurrency_verification"]["event"] = {"value": None}
        self.assertEqual(statuses(s)["concurrency_status"], INC)

    def test_optimized_event_wrong_value_is_fail(self):
        s = summary()
        row_of(s, "optimized", 1)["runtime_concurrency_verification"]["event"] = {"value": 16}
        self.assertEqual(statuses(s)["concurrency_status"], FAIL)

    def test_baseline_without_event_is_accepted(self):
        s = summary()
        self.assertEqual(row_of(s, "baseline", 1)["runtime_concurrency_verification"]["event"]["value"], None)
        self.assertEqual(statuses(s)["concurrency_status"], PASS)

    def test_verification_mismatch_code_is_fail(self):
        s = summary()
        row_of(s, "baseline", 2)["runtime_concurrency_verification"] = {
            "ok": False, "error_codes": ["runtime_concurrency_mismatch"], "event": {"value": None}}
        self.assertEqual(statuses(s)["concurrency_status"], FAIL)

    def test_verification_incomplete_probe_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 2)["runtime_concurrency_verification"] = {
            "ok": False, "error_codes": ["mcp_pid_not_found"], "event": {"value": None}}
        self.assertEqual(statuses(s)["concurrency_status"], INC)

    def test_explicit_override_absent_is_fail(self):
        s = summary(native=False)
        row_of(s, "optimized", 1)["container_env_has_concurrency_override"] = False
        self.assertEqual(statuses(s)["concurrency_status"], FAIL)

    def test_explicit_effective_value_unknown_is_inconclusive(self):
        s = summary(native=False)
        row_of(s, "baseline", 1)["explicit_source_concurrency_override"] = None
        self.assertEqual(statuses(s)["concurrency_status"], INC)


class MeasurementStatus(unittest.TestCase):
    def test_missing_replicate_row_is_inconclusive(self):
        s = summary()
        s["replicates"] = [r for r in s["replicates"] if not (r["variant"] == "optimized" and r["replicate"] == 3)]
        self.assertEqual(statuses(s)["measurement_status"], INC)
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_parse_error_row_is_inconclusive(self):
        s = summary()
        s["replicates"][0] = {"variant": "baseline", "replicate": 1, "parse_error": "missing result marker"}
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_duplicate_rows_are_inconclusive(self):
        s = summary()
        s["replicates"].append(copy.deepcopy(row_of(s, "baseline", 1)))
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_tool_error_is_inconclusive_never_pass(self):
        # A top-level MCP error means the call produced no valid measurement. That is not a proven product
        # defect (FAIL list), so it is INCONCLUSIVE: it blocks PASS without claiming a confirmed violation.
        s = summary()
        row_of(s, "optimized", 2)["results"]["repeat_full_search"]["tool_error"] = True
        st = statuses(s)
        self.assertEqual(st["measurement_status"], INC)
        self.assertEqual(st["overall_status"], INC)

    def test_incomplete_source_set_is_fail(self):
        s = summary()
        r = row_of(s, "baseline", 2)["results"]["first_full_search"]
        r["sources_queried"] = r["sources_queried"][:48]
        r["sources_queried_count"] = 48
        self.assertEqual(statuses(s)["measurement_status"], FAIL)

    def test_lost_outcome_record_is_inconclusive(self):
        s = summary()
        r = row_of(s, "baseline", 2)["results"]["first_full_search"]
        r["source_outcomes"] = r["source_outcomes"][:48]
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_outcome_count_mismatch_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 2)["results"]["first_full_search"]["source_outcomes_count"] = 48
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_duplicate_marketplace_outcome_is_fail(self):
        s = summary()
        r = row_of(s, "baseline", 2)["results"]["first_full_search"]
        r["source_outcomes"][0] = outcome("wildberries")
        r["source_outcomes"][1] = outcome("wildberries")
        r["source_outcomes"][1]["source"] = "wildberries"
        self.assertEqual(statuses(s)["measurement_status"], FAIL)

    def test_missing_ozon_outcome_is_inconclusive(self):
        s = summary()
        r = row_of(s, "optimized", 1)["results"]["parallel_search_b"]
        r["source_outcomes"] = [o for o in r["source_outcomes"] if o["source"] != "ozon"]
        r["source_outcomes_count"] = 48
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_unknown_outcome_status_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 2)["results"]["first_full_search"]["source_outcomes"][5]["status"] = "weird"
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_incomplete_rss_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 3)["rss_validation"] = {"complete": False, "missing": [{"phase": "cold_metrics"}]}
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_unreadable_cgroup_sampling_rows_are_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["cgroup_sampling"] = {"rows": 100, "unreadable": 3}
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_missing_cgroup_sampling_is_inconclusive(self):
        s = summary()
        del row_of(s, "baseline", 1)["cgroup_sampling"]
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_truncated_csv_zero_rows_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["cgroup_sampling"] = {"rows": 0, "unreadable": 0}
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_missing_search_cgroup_snapshot_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 3)["results"]["repeat_full_search"]["metrics"]["memory_peak_bytes"] = None
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_cpu_limit_mismatch_is_fail(self):
        s = summary()
        row_of(s, "baseline", 1)["runtime_config"]["nano_cpus"] = 2_000_000_000
        self.assertEqual(statuses(s)["measurement_status"], FAIL)

    def test_cpu_limit_unread_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["runtime_config"]["nano_cpus"] = None
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_docker_version_unknown_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["runtime_config"]["docker_server_version"] = "unknown"
        self.assertEqual(statuses(s)["measurement_status"], INC)

    def test_parallel_no_overlap_is_fail(self):
        s = summary()
        row_of(s, "optimized", 1)["timeline"]["parallel_search_overlap_ms"] = 0
        self.assertEqual(statuses(s)["measurement_status"], FAIL)

    def test_parallel_overlap_missing_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 1)["timeline"] = {}
        self.assertEqual(statuses(s)["measurement_status"], INC)


class OomSafetyStatus(unittest.TestCase):
    def test_user_reported_baseline_rep3_incident_is_fail(self):
        """baseline replicate 3 hit the 2 GiB limit: oom=11, oom_kill=2 must fail, never pass."""
        s = summary()
        row = row_of(s, "baseline", 3)
        row["final_metrics"]["oom_events"] = {"oom": 11, "oom_kill": 2}
        row["final_cgroup"]["oom_events"] = {"oom": 11, "oom_kill": 2}
        st = statuses(s)
        self.assertEqual(st["oom_safety_status"], FAIL)
        self.assertEqual(st["overall_status"], FAIL)

    def test_oom_kill_only_is_fail(self):
        s = summary()
        row_of(s, "optimized", 2)["results"]["first_full_search"]["metrics"]["oom_events"] = {"oom": 0, "oom_kill": 1}
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_oom_counter_before_measurement_is_fail(self):
        s = summary()
        row_of(s, "optimized", 2)["results"]["cold_metrics"]["oom_events"] = {"oom": 1, "oom_kill": 0}
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_container_oom_killed_is_fail(self):
        s = summary()
        row_of(s, "baseline", 2)["container_state_before_stop"] = "true;0;true"
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_container_restart_is_fail(self):
        s = summary()
        row_of(s, "baseline", 2)["container_state_before_stop"] = "false;1;true"
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_unclean_stop_is_fail(self):
        s = summary()
        row_of(s, "optimized", 1)["container_state_after_stop"] = "false;137;0"
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_missing_memory_events_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["final_metrics"]["oom_events"] = None
        self.assertEqual(statuses(s)["oom_safety_status"], INC)

    def test_missing_oom_key_is_inconclusive(self):
        s = summary()
        del row_of(s, "baseline", 1)["final_metrics"]["oom_events"]["oom_kill"]
        self.assertEqual(statuses(s)["oom_safety_status"], INC)

    def test_memory_limit_mismatch_is_fail(self):
        s = summary()
        row_of(s, "baseline", 1)["runtime_config"]["memory_limit_bytes"] = 4 * 1024**3
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_unreadable_container_state_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["container_state_before_stop"] = None
        self.assertEqual(statuses(s)["oom_safety_status"], INC)


class ProvenanceAndOverall(unittest.TestCase):
    def test_pin_missing_makes_overall_inconclusive_not_pass(self):
        s = summary()
        s["expected_baseline_sha"] = None
        st = statuses(s)
        self.assertEqual(st["concurrency_status"], PASS)
        self.assertEqual(st["overall_status"], INC)

    def test_sha_mismatch_is_fail(self):
        s = summary()
        s["expected_optimized_sha"] = "d" * 40
        self.assertEqual(statuses(s)["overall_status"], FAIL)

    def test_row_sha_differs_from_run_is_fail(self):
        s = summary()
        row_of(s, "optimized", 1)["variant_sha"] = "e" * 40
        self.assertEqual(statuses(s)["overall_status"], FAIL)

    def test_malformed_recorded_sha_blocks_pass(self):
        s = summary()
        s["baseline_sha"] = "not-a-sha"
        self.assertNotEqual(statuses(s)["overall_status"], PASS)
        reasons = bws.compute_statuses(s)["reasons"]["provenance"]
        self.assertTrue(any(f["check"] == "recorded_sha" and f["status"] == INC for f in reasons))
        # Replicate rows carry a valid SHA that differs from the malformed run SHA: a confirmed mismatch.
        self.assertTrue(any(f["check"] == "row_sha" and f["status"] == FAIL for f in reasons))

    def test_legacy_validation_failure_blocks_pass(self):
        s = summary()
        s["validation_failures"] = [{"reason": "unexplained"}]
        st = statuses(s)
        self.assertEqual(st["concurrency_status"], PASS)
        self.assertEqual(st["overall_status"], INC)

    def test_overall_pass_requires_every_required_status_pass(self):
        """Any single non-PASS required status prevents overall PASS (INCONCLUSIVE or FAIL)."""
        mutations = {
            "concurrency": lambda s: row_of(s, "baseline", 1).__setitem__("observed_runtime_source_concurrency", None),
            "measurement": lambda s: row_of(s, "baseline", 1)["rss_validation"].update(complete=False),
            "oom": lambda s: row_of(s, "baseline", 1)["final_metrics"]["oom_events"].update(oom_kill=None),
            "provenance": lambda s: s.update(expected_baseline_sha=None),
        }
        for name, mutate in mutations.items():
            with self.subTest(status=name):
                s = summary()
                mutate(s)
                self.assertNotEqual(statuses(s)["overall_status"], PASS)

    def test_mixed_fail_and_inconclusive_is_fail(self):
        s = summary()
        row_of(s, "baseline", 1)["observed_runtime_source_concurrency"] = None
        row_of(s, "optimized", 1)["observed_runtime_source_concurrency"] = 16
        st = statuses(s)
        self.assertEqual(st["concurrency_status"], FAIL)
        self.assertEqual(st["overall_status"], FAIL)

    def test_mixed_pass_and_inconclusive_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 3)["rss_validation"] = {"complete": False, "missing": []}
        st = statuses(s)
        self.assertEqual(st["concurrency_status"], PASS)
        self.assertEqual(st["measurement_status"], INC)
        self.assertEqual(st["oom_safety_status"], PASS)
        self.assertEqual(st["overall_status"], INC)

    def test_status_combinations_matrix(self):
        """Every combination of the three category outcomes maps to the documented overall."""
        levels = {PASS: lambda s: None,
                  INC: lambda s: row_of(s, "baseline", 1).__setitem__("observed_runtime_source_concurrency", None),
                  FAIL: lambda s: row_of(s, "baseline", 1).__setitem__("observed_runtime_source_concurrency", 99)}
        oom_levels = {PASS: lambda s: None,
                      INC: lambda s: row_of(s, "baseline", 2)["final_metrics"]["oom_events"].update(oom=None),
                      FAIL: lambda s: row_of(s, "baseline", 2)["final_metrics"]["oom_events"].update(oom=3)}
        meas_levels = {PASS: lambda s: None,
                       INC: lambda s: row_of(s, "optimized", 1)["rss_validation"].update(complete=False),
                       FAIL: lambda s: row_of(s, "optimized", 1)["timeline"].update(parallel_search_overlap_ms=0)}
        for c in (PASS, INC, FAIL):
            for m in (PASS, INC, FAIL):
                for o in (PASS, INC, FAIL):
                    with self.subTest(concurrency=c, measurement=m, oom=o):
                        s = summary()
                        levels[c](s)
                        meas_levels[m](s)
                        oom_levels[o](s)
                        st = statuses(s)
                        self.assertEqual(st["concurrency_status"], c)
                        self.assertEqual(st["measurement_status"], m)
                        self.assertEqual(st["oom_safety_status"], o)
                        if FAIL in (c, m, o):
                            expected = FAIL
                        elif PASS == c == m == o:
                            expected = PASS
                        else:
                            expected = INC
                        self.assertEqual(st["overall_status"], expected)


class Comparability(unittest.TestCase):
    """D1: renderer limit is reported INSIDE measurement_status, configured and observed kept apart."""

    def _m(self, s):
        return bws.compute_statuses(s)["statuses"]["measurement_status"]

    def test_baseline_configured_2_observed_2_passes(self):
        s = summary()
        self.assertEqual(row_of(s, "baseline", 1)["observed_renderer_process_limit"], 2)
        self.assertEqual(self._m(s), PASS)

    def test_optimized_configured_2_observed_2_passes(self):
        s = summary()
        self.assertEqual(row_of(s, "optimized", 1)["observed_renderer_process_limit"], 2)
        self.assertEqual(self._m(s), PASS)

    def test_configured_1_observed_2_is_measurement_fail(self):
        s = summary()
        s["configured_renderer_limit"] = 1
        row_of(s, "baseline", 1)["observed_renderer_process_limit"] = 2
        self.assertEqual(self._m(s), FAIL)
        self.assertEqual(statuses(s)["overall_status"], FAIL)
        self.assertTrue(any(f["check"] == "renderer_limit_applied" and f["status"] == FAIL
                            for f in bws.compute_statuses(s)["reasons"]["measurement"]))

    def test_unknown_observed_is_measurement_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 2)["observed_renderer_process_limit"] = None
        self.assertEqual(self._m(s), INC)
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_pinned_mismatch_is_fail_even_when_observed_matches_configured(self):
        s = summary()
        s["configured_renderer_limit"] = 1
        s["expected_renderer_limit"] = 2
        for row in s["replicates"]:
            row["observed_renderer_process_limit"] = 1
        self.assertEqual(self._m(s), FAIL)

    def test_missing_pinned_value_is_inconclusive(self):
        s = summary()
        del s["expected_renderer_limit"]
        self.assertEqual(self._m(s), INC)

    def test_variants_observed_differ_in_same_replicate_is_fail(self):
        s = summary()
        row_of(s, "baseline", 2)["observed_renderer_process_limit"] = 1
        row_of(s, "optimized", 2)["observed_renderer_process_limit"] = 2
        reasons = bws.compute_statuses(s)["reasons"]["measurement"]
        self.assertTrue(any(f["check"] == "renderer_limit_matched" and f["status"] == FAIL for f in reasons))


class ProcessScanErrors(unittest.TestCase):
    """D6: process_scan_errors must be a confirmed zero; any other value is INCONCLUSIVE."""

    def _m(self, s):
        return bws.compute_statuses(s)["statuses"]["measurement_status"]

    def test_zero_passes(self):
        self.assertEqual(self._m(summary()), PASS)

    def test_positive_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["results"]["first_full_search"]["metrics"]["process_scan_errors"] = 3
        self.assertEqual(self._m(s), INC)
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_positive_final_scan_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 3)["final_process_rss"]["process_scan_errors"] = 1
        self.assertEqual(self._m(s), INC)

    def test_missing_field_is_inconclusive(self):
        s = summary()
        del row_of(s, "optimized", 1)["results"]["cold_metrics"]["process_scan_errors"]
        self.assertEqual(self._m(s), INC)

    def test_corrupt_value_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 1)["results"]["parallel_search_metrics"]["process_scan_errors"] = "x"
        self.assertEqual(self._m(s), INC)

    def test_negative_value_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 1)["process_rss_time_series"]["process_scan_errors"] = -1
        self.assertEqual(self._m(s), INC)

    def test_rss_metrics_available_without_scan_field_is_inconclusive(self):
        s = summary()
        del row_of(s, "baseline", 2)["results"]["repeat_full_search"]["rss_metrics_available"]["python_process_scan_errors"]
        self.assertEqual(self._m(s), INC)

    def test_rss_series_without_peaks_is_inconclusive(self):
        s = summary()
        del row_of(s, "baseline", 1)["process_rss_time_series"]["renderer_rss_peak_bytes"]
        self.assertEqual(self._m(s), INC)


class HarnessEventsAndLegacy(unittest.TestCase):
    """D3: one classification path. Severity comes from the code, never from message text."""

    def _ev(self, code, **extra):
        s = summary()
        s["harness_events"] = [dict({"code": code, "variant": "baseline", "replicate": 1, "detail": "x"}, **extra)]
        return bws.compute_statuses(s)["statuses"]

    def test_every_fail_code_is_fail_in_its_category(self):
        expected = {
            "container_oom_killed": "oom_safety_status", "container_restarted": "oom_safety_status",
            "clean_shutdown_violation": "oom_safety_status", "memory_limit_violation": "oom_safety_status",
            "sha_mismatch": "overall_status", "concurrency_violation": "concurrency_status",
            "native_default_mismatch": "concurrency_status", "renderer_limit_violation": "measurement_status",
            "runtime_version_mismatch": "measurement_status", "source_set_violation": "measurement_status",
            "duplicate_outcome": "measurement_status", "parallel_no_overlap": "measurement_status",
        }
        for code, key in expected.items():
            with self.subTest(code=code):
                st = self._ev(code)
                self.assertEqual(st[key], FAIL)
                self.assertEqual(st["overall_status"], FAIL)

    def test_every_inconclusive_code_is_inconclusive_not_fail(self):
        for code in ("docker_build_failed", "docker_run_failed", "docker_exec_failed", "container_not_ready",
                     "result_missing", "sampler_failed", "cgroup_read_failed", "summary_failed", "finalize_failed",
                     "redaction_failed", "probe_failed", "events_unreadable"):
            with self.subTest(code=code):
                st = self._ev(code)
                self.assertEqual(st["overall_status"], INC)
                self.assertNotEqual(st["overall_status"], FAIL)

    def test_unknown_code_is_inconclusive_never_pass(self):
        st = self._ev("something_new_and_unlisted")
        self.assertEqual(st["overall_status"], INC)

    def test_message_text_alone_does_not_fail(self):
        s = summary()
        s["harness_events"] = [{"code": None, "detail": "OOM sha_mismatch container_restarted"}]
        self.assertEqual(bws.compute_statuses(s)["statuses"]["overall_status"], INC)

    def test_legacy_item_with_fail_code_is_fail(self):
        s = summary()
        s["validation_failures"] = [{"code": "sha_mismatch", "reason": "anything"}]
        self.assertEqual(bws.compute_statuses(s)["statuses"]["overall_status"], FAIL)

    def test_legacy_item_without_code_is_inconclusive_even_with_scary_text(self):
        s = summary()
        s["validation_failures"] = [{"reason": "non-zero or missing oom_kill: OOM SHA mismatch"}]
        st = bws.compute_statuses(s)["statuses"]
        self.assertEqual(st["overall_status"], INC)
        self.assertEqual(st["oom_safety_status"], PASS)

    def test_legacy_non_dict_item_is_inconclusive(self):
        s = summary()
        s["validation_failures"] = ["plain string"]
        self.assertEqual(bws.compute_statuses(s)["statuses"]["overall_status"], INC)

    def test_fail_dominates_inconclusive_across_sources(self):
        s = summary()
        s["harness_events"] = [{"code": "docker_run_failed", "variant": "baseline", "replicate": 2},
                               {"code": "container_restarted", "variant": "baseline", "replicate": 3}]
        self.assertEqual(bws.compute_statuses(s)["statuses"]["overall_status"], FAIL)


class FinalizeFailures(unittest.TestCase):
    def test_internal_finalize_error_exits_2_not_a_verdict(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "in.json")
            out = os.path.join(tmp, "out.json")
            with open(src, "w", encoding="utf-8") as fh:
                fh.write("[1, 2, 3]")  # valid JSON, not an object
            old = dict(os.environ)
            try:
                os.environ["EXPECTED_BASE_SHA"] = BASE_SHA
                os.environ["EXPECTED_OPTIMIZED_SHA"] = OPT_SHA
                rc = bws._main(["finalize", "--summary", src, "--out", out])
            finally:
                os.environ.clear()
                os.environ.update(old)
            self.assertEqual(rc, 2)
            self.assertFalse(os.path.exists(out))

    def test_atomic_write_leaves_no_partial_output_on_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "in.json")
            out = os.path.join(tmp, "out.json")
            with open(src, "w", encoding="utf-8") as fh:
                json.dump(summary(), fh)
            rc = bws._main(["finalize", "--summary", src, "--out", out, "--markdown-out", os.path.join(tmp, "m.md")])
            self.assertIn(rc, (0, 1))
            self.assertFalse(os.path.exists(out + ".tmp"))
            self.assertTrue(os.path.exists(os.path.join(tmp, "m.md")))


class MarkdownTable(unittest.TestCase):
    """D5: the WB/Ozon table has the required columns, per variant and per source."""

    HEADER = ("| Variant | Source | Total | OK | Timeout | Blocked | Error | Unhealthy | Not installed "
              "| Zero-result | CAPTCHA/WAF | Missing |")

    def test_header_matches_required_columns_exactly(self):
        md = bws.marketplace_markdown(bws.marketplace_table(summary()))
        self.assertEqual(md.splitlines()[0], self.HEADER)

    def test_one_row_per_variant_and_source(self):
        md = bws.marketplace_markdown(bws.marketplace_table(summary()))
        rows = [l for l in md.splitlines() if l.startswith("| baseline ") or l.startswith("| optimized ")]
        self.assertEqual(len(rows), 4)
        self.assertTrue(any(l.startswith("| baseline | wildberries |") for l in rows))
        self.assertTrue(any(l.startswith("| optimized | ozon |") for l in rows))

    def test_values_come_from_recorded_outcomes(self):
        s = summary()
        r = row_of(s, "baseline", 1)["results"]
        r["first_full_search"]["source_outcomes"][0] = outcome("wildberries", "unhealthy", 0)
        r["repeat_full_search"]["source_outcomes"][0] = outcome("wildberries", "not_installed", 0)
        r["parallel_search_a"]["source_outcomes"][0] = outcome("wildberries", "blocked", 0, challenge_type="captcha")
        md = bws.marketplace_markdown(bws.marketplace_table(s))
        row = next(l for l in md.splitlines() if l.startswith("| baseline | wildberries |"))
        cells = [c.strip() for c in row.strip("|").split("|")]
        self.assertEqual(cells[2], "12")   # Total
        self.assertEqual(cells[7], "1")    # Unhealthy
        self.assertEqual(cells[8], "1")    # Not installed
        self.assertEqual(cells[10], "1")   # CAPTCHA/WAF
        self.assertEqual(cells[11], "0")   # Missing

    def test_ozon_missing_is_missing_not_error(self):
        s = summary()
        r = row_of(s, "optimized", 2)["results"]["first_full_search"]
        r["source_outcomes"] = [o for o in r["source_outcomes"] if o["source"] != "ozon"]
        md = bws.marketplace_markdown(bws.marketplace_table(s))
        row = next(l for l in md.splitlines() if l.startswith("| optimized | ozon |"))
        cells = [c.strip() for c in row.strip("|").split("|")]
        self.assertEqual(cells[11], "1")
        self.assertEqual(cells[6], "0")


class EachCategoryTable(unittest.TestCase):
    def test_every_upstream_status_has_its_own_category(self):
        expect = {"ok": None, "timeout": "timeout", "blocked": "blocked", "error": "error",
                  "unhealthy": "unhealthy", "not_installed": "not_installed"}
        for status, cat in expect.items():
            with self.subTest(status=status):
                got = bws.classify_outcome(outcome("ozon", status, 0 if status == "ok" else 1))
                if cat is None:
                    self.assertEqual(got, "zero_result")
                else:
                    self.assertEqual(got, cat)


class OutcomeClassification(unittest.TestCase):
    def test_ok_with_zero_offers_is_zero_result_not_product_evidence(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "ok", 0)), "zero_result")

    def test_ok_with_offers(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "ok", 4)), "ok_with_offers")

    def test_ok_without_offer_count_is_unknown_not_zero(self):
        item = outcome("ozon", "ok")
        item["offers_returned"] = None
        self.assertEqual(bws.classify_outcome(item), "unknown_status")

    def test_timeout(self):
        self.assertEqual(bws.classify_outcome(outcome("wildberries", "timeout", 0)), "timeout")

    def test_blocked_without_challenge_is_blocked(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "blocked", 0)), "blocked")

    def test_captcha_challenge_is_captcha_waf(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "blocked", 0, challenge_type="captcha")), "captcha_waf")

    def test_login_or_captcha_is_captcha_waf(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "blocked", 0, challenge_type="login_or_captcha")), "captcha_waf")

    def test_waf_error_code_is_captcha_waf(self):
        self.assertEqual(bws.classify_outcome(outcome("wildberries", "blocked", 0, error_code="waf_block")), "captcha_waf")

    def test_login_challenge_alone_is_blocked_not_captcha(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "blocked", 0, challenge_type="login")), "blocked")

    def test_error_statuses_are_distinct_categories(self):
        for status in ("error", "unhealthy", "not_installed", "timeout"):
            with self.subTest(status=status):
                self.assertEqual(bws.classify_outcome(outcome("ozon", status, 0)), status)

    def test_unknown_status_and_non_dict(self):
        self.assertEqual(bws.classify_outcome(outcome("ozon", "no_offers", 0)), "unknown_status")
        self.assertEqual(bws.classify_outcome(None), "unknown_status")


class MarketplaceTable(unittest.TestCase):
    def test_complete_run_has_twelve_requests_per_marketplace_and_variant(self):
        table = bws.marketplace_table(summary())
        for variant in bws.VARIANTS:
            for marketplace in bws.MARKETPLACES:
                entry = table[variant][marketplace]
                with self.subTest(variant=variant, marketplace=marketplace):
                    self.assertEqual(entry["total"], 12)
                    self.assertEqual(entry["ok_with_offers"], 12)
                    self.assertEqual(entry["zero_result"], 0)
                    self.assertEqual(entry["missing"], 0)
                    self.assertTrue(entry["accounted"])

    def test_zero_result_timeout_captcha_and_missing_are_separate(self):
        s = summary()
        r = row_of(s, "baseline", 1)["results"]
        r["first_full_search"]["source_outcomes"][0] = outcome("wildberries", "ok", 0)
        r["repeat_full_search"]["source_outcomes"][0] = outcome("wildberries", "timeout", 0)
        r["parallel_search_a"]["source_outcomes"][0] = outcome("wildberries", "blocked", 0, challenge_type="captcha")
        r["parallel_search_b"]["source_outcomes"] = [o for o in r["parallel_search_b"]["source_outcomes"]
                                                    if o["source"] != "wildberries"]
        entry = bws.marketplace_table(s)["baseline"]["wildberries"]
        self.assertEqual(entry["zero_result"], 1)
        self.assertEqual(entry["ok_with_offers"], 8)
        self.assertEqual(entry["ok"], 9)
        self.assertEqual(entry["timeout"], 1)
        self.assertEqual(entry["captcha_waf"], 1)
        self.assertEqual(entry["missing"], 1)
        self.assertTrue(entry["accounted"])

    def test_duplicate_outcome_is_counted_not_dropped(self):
        s = summary()
        r = row_of(s, "optimized", 2)["results"]["first_full_search"]
        r["source_outcomes"].append(outcome("ozon"))
        entry = bws.marketplace_table(s)["optimized"]["ozon"]
        self.assertEqual(entry["duplicate"], 1)
        self.assertTrue(entry["accounted"])

    def test_missing_replicate_counts_as_missing_requests(self):
        s = summary()
        s["replicates"] = [r for r in s["replicates"] if not (r["variant"] == "baseline" and r["replicate"] == 3)]
        entry = bws.marketplace_table(s)["baseline"]["ozon"]
        self.assertEqual(entry["total"], 12)
        self.assertEqual(entry["missing"], 4)
        self.assertTrue(entry["accounted"])


class FinalizeCli(unittest.TestCase):
    def _run(self, s, env_base, env_opt):
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "in.json")
            out = os.path.join(tmp, "out.json")
            with open(src, "w", encoding="utf-8") as fh:
                json.dump(s, fh)
            old = dict(os.environ)
            try:
                os.environ["EXPECTED_BASE_SHA"] = env_base
                os.environ["EXPECTED_OPTIMIZED_SHA"] = env_opt
                rc = bws._main(["finalize", "--summary", src, "--out", out])
            finally:
                os.environ.clear()
                os.environ.update(old)
            with open(out, encoding="utf-8") as fh:
                return rc, json.load(fh)

    def test_finalize_pass_sets_flat_statuses_and_comparison_valid(self):
        rc, out = self._run(summary(), BASE_SHA, OPT_SHA)
        self.assertEqual(rc, 0)
        self.assertEqual(out["overall_status"], PASS)
        self.assertTrue(out["comparison_valid"])
        self.assertIn("marketplace_outcomes_table", out)
        self.assertIn("comparison_scope", out)

    def test_finalize_without_pins_is_inconclusive_and_nonzero(self):
        rc, out = self._run(summary(), "", "")
        self.assertNotEqual(rc, 0)
        self.assertEqual(out["overall_status"], INC)
        self.assertFalse(out["comparison_valid"])

    def test_finalize_oom_incident_is_fail_and_nonzero(self):
        s = summary()
        row_of(s, "baseline", 3)["final_metrics"]["oom_events"] = {"oom": 11, "oom_kill": 2}
        rc, out = self._run(s, BASE_SHA, OPT_SHA)
        self.assertNotEqual(rc, 0)
        self.assertEqual(out["oom_safety_status"], FAIL)
        self.assertEqual(out["overall_status"], FAIL)
        self.assertFalse(out["comparison_valid"])

    def test_finalize_reasons_name_the_failing_check(self):
        s = summary()
        row_of(s, "baseline", 3)["final_metrics"]["oom_events"] = {"oom": 11, "oom_kill": 2}
        _, out = self._run(s, BASE_SHA, OPT_SHA)
        reasons = [f for f in out["status_reasons"]["oom_safety"] if f["status"] == FAIL]
        self.assertTrue(any(f["replicate"] == 3 and f["variant"] == "baseline" for f in reasons))


class OomCounterEachKey(unittest.TestCase):
    """Each memory.events counter alone is a confirmed OOM, at every snapshot where it is read."""

    def test_each_counter_alone_is_fail_at_final_and_search_snapshots(self):
        for key in ("oom", "oom_kill", "oom_group_kill"):
            for where in ("final", "search", "cold", "parallel"):
                with self.subTest(counter=key, where=where):
                    s = summary()
                    row = row_of(s, "optimized", 2)
                    events = {"oom": 0, "oom_kill": 0, "oom_group_kill": 0, key: 1}
                    if where == "final":
                        row["final_metrics"]["oom_events"] = events
                    elif where == "search":
                        row["results"]["repeat_full_search"]["metrics"]["oom_events"] = events
                    elif where == "cold":
                        row["results"]["cold_metrics"]["oom_events"] = events
                    else:
                        row["results"]["parallel_search_metrics"]["oom_events"] = events
                    self.assertEqual(statuses(s)["oom_safety_status"], FAIL)
                    self.assertEqual(statuses(s)["overall_status"], FAIL)

    def test_missing_oom_group_kill_is_inconclusive(self):
        s = summary()
        del row_of(s, "baseline", 2)["final_metrics"]["oom_events"]["oom_group_kill"]
        self.assertEqual(statuses(s)["oom_safety_status"], INC)


class RestartAndExitCode(unittest.TestCase):
    def test_nonzero_restart_count_before_stop_is_fail(self):
        s2 = summary()
        row_of(s2, "optimized", 1)["container_state_before_stop"] = "false;1;true"
        self.assertEqual(statuses(s2)["oom_safety_status"], FAIL)

    def test_nonzero_exit_code_after_stop_is_fail(self):
        s = summary()
        row_of(s, "baseline", 1)["container_state_after_stop"] = "false;137;0"
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)

    def test_clean_stop_exit_code_zero_passes(self):
        s = summary()
        self.assertEqual(row_of(s, "baseline", 1)["container_state_after_stop"], "false;0;0")
        self.assertEqual(statuses(s)["oom_safety_status"], PASS)

    def test_unreadable_restart_count_is_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["container_state_before_stop"] = "false;x;true"
        self.assertEqual(statuses(s)["oom_safety_status"], INC)


class SingleClassification(unittest.TestCase):
    """D3: every harness event and legacy item is classified once; a shared condition is counted once."""

    def _findings(self, s, category):
        return [f for f in bws.compute_statuses(s)["reasons"][category] if f["status"] != PASS]

    def test_renderer_violation_as_legacy_item_is_one_fail_not_two(self):
        # Scenario A: the built-in renderer check and the legacy item describe the same mismatch.
        s = summary()
        row = row_of(s, "baseline", 1)
        row["configured_renderer_process_limit"] = 2
        row["observed_renderer_process_limit"] = 1  # the browser runs with 1 while 2 was configured
        s["validation_failures"] = [{"code": "renderer_limit_violation", "variant": "baseline", "replicate": 1,
                                     "reason": "configured 2, observed 1", "configured": 2, "observed": 1}]
        self.assertEqual(statuses(s)["measurement_status"], FAIL)
        mine = [f for f in self._findings(s, "measurement") if f["variant"] == "baseline" and f["replicate"] == 1]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["status"], FAIL)
        self.assertEqual(mine[0]["check"], "renderer_limit_applied")
        self.assertEqual(mine[0]["occurrences"], 2)

    def test_unreadable_renderer_in_event_and_legacy_is_one_inconclusive(self):
        # Scenario B: the same condition arrives as a harness event and as a legacy item.
        s = summary()
        row_of(s, "optimized", 2)["observed_renderer_process_limit"] = None
        s["harness_events"] = [{"code": "renderer_limit_unreadable", "variant": "optimized", "replicate": 2, "detail": "d"}]
        s["validation_failures"] = [{"code": "renderer_limit_unreadable", "variant": "optimized", "replicate": 2, "reason": "r"}]
        self.assertEqual(statuses(s)["measurement_status"], INC)
        mine = [f for f in self._findings(s, "measurement") if f["variant"] == "optimized" and f["replicate"] == 2]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["check"], "renderer_limit_observed")

    def test_runtime_verification_incomplete_is_explicitly_inconclusive_concurrency(self):
        # Scenario C: the harness emits this code; it must have an explicit rule, not rely on the unknown fallback.
        s = summary()
        s["validation_failures"] = [{"code": "runtime_verification_incomplete", "variant": "baseline", "replicate": 1, "reason": "r"}]
        got = statuses(s)
        self.assertEqual(got["concurrency_status"], INC)
        self.assertEqual(got["overall_status"], INC)
        f = self._findings(s, "concurrency")[0]
        self.assertEqual(f["check"], "runtime_verification_incomplete")
        self.assertNotIn("unrecognized", f["reason"])

    def test_identical_repeated_harness_event_counts_once(self):
        s = summary()
        ev = {"code": "docker_inspect_failed", "variant": "baseline", "replicate": 1, "detail": "state unavailable"}
        s["harness_events"] = [dict(ev), dict(ev), dict(ev)]
        mine = [f for f in self._findings(s, "measurement") if f["check"] == "docker_inspect_failed"]
        self.assertEqual(len(mine), 1)
        self.assertEqual(mine[0]["occurrences"], 3)

    def test_tool_error_event_and_built_in_check_count_once(self):
        # Scenario E: coded tool_error carries its search label; it maps to the built-in "<label>_tool_error".
        s = summary()
        row_of(s, "baseline", 1)["results"]["first_full_search"]["tool_error"] = True
        s["validation_failures"] = [{"code": "tool_error", "variant": "baseline", "replicate": 1,
                                     "reason": "first_full_search top-level MCP error", "label": "first_full_search"}]
        self.assertEqual(statuses(s)["overall_status"], INC)
        mine = [f for f in self._findings(s, "measurement") if f["variant"] == "baseline" and f["replicate"] == 1]
        self.assertEqual([f["check"] for f in mine], ["first_full_search_tool_error"])
        self.assertEqual(mine[0]["status"], INC)

    def test_oom_counter_event_and_built_in_final_check_count_once(self):
        # Scenario F: a nonzero final counter is reported by the built-in check and by the coded item.
        s = summary()
        row_of(s, "baseline", 1)["final_metrics"]["oom_events"] = {"oom": 0, "oom_kill": 1, "oom_group_kill": 0}
        s["validation_failures"] = [{"code": "oom_event_nonzero", "variant": "baseline", "replicate": 1,
                                     "reason": "oom_kill=1", "value": 1, "key": "oom_kill"}]
        self.assertEqual(statuses(s)["oom_safety_status"], FAIL)
        mine = [f for f in self._findings(s, "oom_safety") if f["variant"] == "baseline" and f["replicate"] == 1]
        self.assertEqual([f["check"] for f in mine], ["final_oom_kill"])

    def test_missing_counter_event_and_built_in_check_count_once(self):
        # Scenario G: a missing counter is reported by the built-in check and by cgroup_read_failed.
        s = summary()
        del row_of(s, "baseline", 1)["final_metrics"]["oom_events"]["oom_group_kill"]
        s["validation_failures"] = [{"code": "cgroup_read_failed", "variant": "baseline", "replicate": 1,
                                     "reason": "oom_group_kill counter missing", "key": "oom_group_kill"}]
        self.assertEqual(statuses(s)["oom_safety_status"], INC)
        mine = [f for f in self._findings(s, "oom_safety") if f["variant"] == "baseline" and f["replicate"] == 1]
        self.assertEqual([f["check"] for f in mine], ["final_oom_group_kill"])

    def test_deduplication_never_lowers_a_fail(self):
        # Same check, two sources, different severities: the FAIL survives.
        findings = [
            bws._finding(INC, "measurement", "baseline", 1, "renderer_limit_applied", "unknown"),
            bws._finding(FAIL, "measurement", "baseline", 1, "renderer_limit_applied", "confirmed"),
        ]
        kept = bws._dedupe(findings)
        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0]["status"], FAIL)
        self.assertEqual(kept[0]["reason"], "confirmed")

    def test_distinct_unknown_codes_are_not_merged_and_never_pass(self):
        s = summary()
        s["validation_failures"] = [{"code": "mystery_a", "variant": "baseline", "replicate": 1, "reason": "r"},
                                    {"code": "mystery_b", "variant": "baseline", "replicate": 1, "reason": "r"}]
        mine = [f for f in self._findings(s, "measurement") if f["check"].startswith("unknown_code:")]
        self.assertEqual(sorted(f["check"] for f in mine), ["unknown_code:mystery_a", "unknown_code:mystery_b"])
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_reasons_do_not_repeat_harness_events_as_a_separate_list(self):
        s = summary()
        s["harness_events"] = [{"code": "docker_run_failed", "variant": "baseline", "replicate": 2}]
        reasons = bws.compute_statuses(s)["reasons"]
        self.assertEqual(set(reasons), {"concurrency", "measurement", "oom_safety", "provenance"})
        counted = sum(1 for cat in reasons.values() for f in cat if f["check"] == "docker_run_failed")
        self.assertEqual(counted, 1)


class CanonicalConditions(unittest.TestCase):
    """D3 second pass: a condition reported by a built-in check, a coded harness event and a legacy item
    is one finding; different conditions (phase, replicate, unknown code) stay separate."""

    def _all(self, s, category):
        return [f for f in bws.compute_statuses(s)["reasons"][category] if f["status"] != PASS]

    def _named(self, s, category, check, variant=None, rep=None):
        return [f for f in self._all(s, category) if f["check"] == check
                and (variant is None or f["variant"] == variant) and (rep is None or f["replicate"] == rep)]

    def test_unreadable_state_before_stop_is_one_finding_across_event_and_legacy(self):
        s = summary()
        row_of(s, "baseline", 1)["container_state_before_stop"] = "unavailable"
        s["harness_events"] = [{"code": "docker_inspect_failed", "variant": "baseline", "replicate": 1,
                                "detail": "state before stop unavailable", "key": "before_stop"}]
        s["validation_failures"] = [{"code": "container_state_unreadable", "variant": "baseline", "replicate": 1,
                                     "reason": "container state before stop unreadable", "key": "before_stop"}]
        found = self._named(s, "oom_safety", "state_before_stop", "baseline", 1)
        self.assertEqual(len(found), 1, found)
        self.assertEqual(found[0]["status"], INC)
        self.assertEqual(found[0]["occurrences"], 3)  # built-in check + event + legacy item

    def test_unreadable_before_and_after_stop_are_two_distinct_findings(self):
        s = summary()
        row_of(s, "baseline", 1)["container_state_before_stop"] = "unavailable"
        row_of(s, "baseline", 1)["container_state_after_stop"] = "unavailable"
        s["harness_events"] = [
            {"code": "docker_inspect_failed", "variant": "baseline", "replicate": 1, "detail": "b", "key": "before_stop"},
            {"code": "docker_inspect_failed", "variant": "baseline", "replicate": 1, "detail": "a", "key": "after_stop"},
        ]
        checks = sorted(f["check"] for f in self._all(s, "oom_safety") if f["variant"] == "baseline" and f["replicate"] == 1)
        self.assertEqual(checks, ["state_after_stop", "state_before_stop"])

    def test_same_inspect_failure_in_two_replicates_stays_two_findings(self):
        s = summary()
        s["harness_events"] = [
            {"code": "docker_inspect_failed", "variant": "baseline", "replicate": 1, "detail": "x", "key": "before_stop"},
            {"code": "docker_inspect_failed", "variant": "baseline", "replicate": 2, "detail": "x", "key": "before_stop"},
        ]
        self.assertEqual(len(self._named(s, "measurement", "docker_inspect_failed") +
                             self._named(s, "oom_safety", "state_before_stop")), 2)

    def test_docker_inspect_without_phase_keeps_its_own_measurement_check(self):
        s = summary()
        s["harness_events"] = [{"code": "docker_inspect_failed", "variant": None, "replicate": None,
                                "detail": "runtime config unavailable", "key": None}]
        self.assertEqual(len(self._named(s, "measurement", "docker_inspect_failed")), 1)

    def test_parallel_no_overlap_legacy_and_built_in_is_one_fail(self):
        s = summary()
        row_of(s, "optimized", 1)["timeline"]["parallel_search_overlap_ms"] = -12.5
        s["validation_failures"] = [{"code": "parallel_no_overlap", "variant": "optimized", "replicate": 1,
                                     "reason": "parallel MCP sessions did not overlap", "overlap_ms": -12.5}]
        found = self._named(s, "measurement", "parallel_overlap", "optimized", 1)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["status"], FAIL)
        self.assertEqual(found[0]["occurrences"], 2)

    def test_parallel_overlap_missing_legacy_and_built_in_is_one_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 1)["timeline"] = {}
        s["validation_failures"] = [{"code": "parallel_incomplete", "variant": "optimized", "replicate": 1,
                                     "reason": "parallel MCP overlap not recorded", "key": "overlap"}]
        found = self._named(s, "measurement", "parallel_overlap", "optimized", 1)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])

    def test_parallel_completion_legacy_and_built_in_is_one_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 2)["results"]["parallel_search_completed_requests"] = 1
        s["validation_failures"] = [{"code": "parallel_incomplete", "variant": "baseline", "replicate": 2,
                                     "reason": "parallel MCP request pair incomplete", "key": "completed"}]
        found = self._named(s, "measurement", "parallel_completed", "baseline", 2)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])

    def test_sub_millisecond_overlap_is_a_real_overlap(self):
        for value, expected in ((0.0004, PASS), (0.0, FAIL), (-0.0004, FAIL)):
            with self.subTest(overlap_ms=value):
                s = summary()
                row_of(s, "optimized", 1)["timeline"]["parallel_search_overlap_ms"] = value
                self.assertEqual(statuses(s)["measurement_status"], expected)

    def test_unreadable_oom_counters_legacy_and_built_in_is_one_inconclusive(self):
        s = summary()
        row_of(s, "baseline", 1)["final_metrics"]["oom_events"] = None
        s["validation_failures"] = [{"code": "cgroup_read_failed", "variant": "baseline", "replicate": 1,
                                     "reason": "missing cgroup memory.events", "key": "oom_counters"}]
        found = self._named(s, "oom_safety", "final_oom_counters", "baseline", 1)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])

    def test_unreadable_final_cgroup_is_one_measurement_finding(self):
        s = summary()
        row_of(s, "baseline", 1)["final_cgroup"] = None
        s["validation_failures"] = [{"code": "cgroup_read_failed", "variant": "baseline", "replicate": 1,
                                     "reason": "final cgroup snapshot unreadable", "key": "final_cgroup"}]
        found = self._named(s, "measurement", "final_cgroup", "baseline", 1)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])
        self.assertEqual(self._named(s, "oom_safety", "final_cgroup"), [])

    def test_incomplete_rss_legacy_and_built_in_is_one_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 2)["rss_validation"] = {"complete": False, "missing": {"final": True}}
        s["validation_failures"] = [{"code": "rss_incomplete", "variant": "optimized", "replicate": 2,
                                     "reason": "RSS evidence incomplete", "missing": {"final": True}}]
        found = self._named(s, "measurement", "rss_complete", "optimized", 2)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])

    def test_memory_limit_violation_legacy_and_built_in_is_one_fail(self):
        s = summary()
        row_of(s, "baseline", 1)["runtime_config"]["memory_limit_bytes"] = 1024**3
        s["validation_failures"] = [{"code": "memory_limit_violation", "variant": "baseline", "replicate": 1,
                                     "reason": "unexpected cgroup limit (not 2 GiB)"}]
        found = self._named(s, "oom_safety", "memory_limit", "baseline", 1)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(FAIL, 2)])

    def test_clean_shutdown_and_container_state_legacy_merge_with_built_in_checks(self):
        s = summary()
        row_of(s, "baseline", 2)["container_state_after_stop"] = "false;1;0"
        row_of(s, "baseline", 2)["container_state_before_stop"] = "false;0;false"
        s["validation_failures"] = [
            {"code": "clean_shutdown_violation", "variant": "baseline", "replicate": 2, "reason": "x"},
            {"code": "container_state_violation", "variant": "baseline", "replicate": 2, "reason": "x"},
        ]
        self.assertEqual([(f["status"], f["occurrences"]) for f in self._named(s, "oom_safety", "clean_stop", "baseline", 2)],
                         [(FAIL, 2)])
        self.assertEqual([(f["status"], f["occurrences"]) for f in self._named(s, "oom_safety", "container_running", "baseline", 2)],
                         [(FAIL, 2)])

    def test_renderer_legacy_items_merge_with_built_in_renderer_checks(self):
        s = summary()
        row = row_of(s, "baseline", 1)
        row["observed_renderer_process_limit"] = None
        s["validation_failures"] = [{"code": "renderer_limit_unreadable", "variant": "baseline", "replicate": 1,
                                     "reason": "observed unknown"}]
        found = self._named(s, "measurement", "renderer_limit_observed", "baseline", 1)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])

    def test_tool_error_never_counts_as_fail_from_either_source(self):
        s = summary()
        row_of(s, "baseline", 1)["results"]["first_full_search"]["tool_error"] = True
        s["validation_failures"] = [{"code": "tool_error", "variant": "baseline", "replicate": 1,
                                     "reason": "first_full_search top-level MCP error", "label": "first_full_search"}]
        found = self._named(s, "measurement", "first_full_search_tool_error", "baseline", 1)
        self.assertEqual([(f["status"], f["occurrences"]) for f in found], [(INC, 2)])
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_duplicate_never_lowers_fail_and_never_turns_inconclusive_into_pass(self):
        fail = bws._finding(FAIL, "measurement", "baseline", 1, "x", "confirmed")
        inc = bws._finding(INC, "measurement", "baseline", 1, "x", "missing")
        for order in ([fail, inc], [inc, fail]):
            with self.subTest(order=[f["status"] for f in order]):
                (kept,) = bws._dedupe(order)
                self.assertEqual(kept["status"], FAIL)
                self.assertEqual(kept["occurrences"], 2)
        (kept,) = bws._dedupe([inc, dict(inc)])
        self.assertEqual(kept["status"], INC)

    def test_non_text_and_unknown_codes_are_inconclusive_and_not_merged(self):
        s = summary()
        s["validation_failures"] = [
            {"code": ["not", "text"], "variant": "baseline", "replicate": 1, "reason": "x"},
            {"code": {"a": 1}, "variant": "baseline", "replicate": 1, "reason": "y"},
            {"code": "mystery_alpha", "variant": "baseline", "replicate": 1, "reason": "z"},
            {"code": "mystery_beta", "variant": "baseline", "replicate": 1, "reason": "w"},
        ]
        got = statuses(s)
        self.assertEqual(got["measurement_status"], INC)
        self.assertEqual(got["overall_status"], INC)
        checks = [f["check"] for f in self._all(s, "measurement")]
        self.assertEqual(len(checks), len(set(checks)), checks)
        self.assertIn("mystery_alpha", " ".join(checks))
        self.assertIn("mystery_beta", " ".join(checks))


if __name__ == "__main__":
    unittest.main()
