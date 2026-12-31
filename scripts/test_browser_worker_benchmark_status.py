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


RSS = {"python_rss_bytes": 1000, "chromium_rss_bytes": 2000, "renderer_rss_bytes": 500}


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
        "process_rss_time_series": {"sample_count": 60},
        "cgroup_sampling": {"rows": 100, "unreadable": 0},
        "runtime_config": {"memory_limit_bytes": GIB2, "nano_cpus": 1_000_000_000,
                           "docker_server_version": "27.0.1", "image_id": "sha256:" + "c" * 12},
        "final_cgroup": {"memory_current_bytes": 800_000_000, "memory_peak_bytes": 950_000_000,
                         "memory_limit_bytes": GIB2, "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}},
        "final_process_rss": {"python_rss_bytes": 1, "chromium_rss_bytes": 2, "renderer_rss_bytes": 1},
        "final_metrics": {**RSS, "memory_current_bytes": 800_000_000, "oom_events": {"oom": 0, "oom_kill": 0, "oom_group_kill": 0}},
        "effective_renderer_process_limit": 1,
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
        "configured_renderer_limit": 1,
        "validation_failures": [],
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

    def test_tool_error_is_fail(self):
        s = summary()
        row_of(s, "optimized", 2)["results"]["repeat_full_search"]["tool_error"] = True
        self.assertEqual(statuses(s)["measurement_status"], FAIL)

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
                       FAIL: lambda s: row_of(s, "optimized", 1)["results"]["parallel_search_a"].update(tool_error=True)}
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
    """Renderer limit is read from the running browser. A hard-coded baseline limit is a confirmed FAIL."""

    def test_baseline_hardcoded_renderer_2_against_configured_1_fails_overall(self):
        s = summary()
        row_of(s, "baseline", 1)["effective_renderer_process_limit"] = 2
        st = statuses(s)
        self.assertEqual(st["concurrency_status"], PASS)
        self.assertEqual(st["measurement_status"], PASS)
        self.assertEqual(st["oom_safety_status"], PASS)
        self.assertEqual(st["overall_status"], FAIL)
        self.assertTrue(any(f["check"] == "renderer_limit_applied" and f["status"] == FAIL
                            for f in bws.compute_statuses(s)["reasons"]["comparability"]))

    def test_variants_with_different_effective_limits_fail_matched_check(self):
        s = summary()
        s["configured_renderer_limit"] = 2
        row_of(s, "baseline", 2)["effective_renderer_process_limit"] = 2
        row_of(s, "optimized", 2)["effective_renderer_process_limit"] = 1
        reasons = bws.compute_statuses(s)["reasons"]["comparability"]
        self.assertTrue(any(f["check"] == "renderer_limit_matched" and f["status"] == FAIL and f["replicate"] == 2
                            for f in reasons))
        self.assertEqual(statuses(s)["overall_status"], FAIL)

    def test_unreadable_effective_limit_is_inconclusive(self):
        s = summary()
        row_of(s, "optimized", 3)["effective_renderer_process_limit"] = None
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_configured_limit_missing_is_inconclusive(self):
        s = summary()
        del s["configured_renderer_limit"]
        self.assertEqual(statuses(s)["overall_status"], INC)

    def test_matched_limits_at_configured_value_pass(self):
        s = summary()
        self.assertEqual(statuses(s)["overall_status"], PASS)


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

    def test_error_statuses(self):
        for status in ("error", "unhealthy", "not_installed"):
            with self.subTest(status=status):
                self.assertEqual(bws.classify_outcome(outcome("ozon", status, 0)), "error")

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
                    self.assertEqual(entry["total_requests"], 12)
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
        self.assertEqual(entry["ok_status_total"], 9)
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
        self.assertEqual(entry["total_requests"], 12)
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


if __name__ == "__main__":
    unittest.main()
