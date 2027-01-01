#!/usr/bin/env python3
"""End-to-end check of the harness summary path, without Docker.

The test extracts the real summary Python heredoc from browser-worker-memory-comparison.sh, feeds
it per-replicate log, CSV, RSS, runtime-config and verdict files written in the same formats the
harness produces, then runs the status finalizer. This covers the log-parsing code that the
synthetic unit tests cannot reach.
"""
from __future__ import annotations

import copy
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import browser_worker_benchmark_diagnostics as diag  # noqa: E402
import browser_worker_benchmark_status as bws  # noqa: E402
import test_browser_worker_benchmark_status as synth  # noqa: E402


# Same isolation as test_harness_shell_mocked.clean_env: workflow-exported GITHUB_ENV variables are not inherited.
_PROCESS_ENV_KEYS = ("PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ", "USER", "LOGNAME", "SHELL")


def _clean_env() -> dict:
    env = {key: os.environ[key] for key in _PROCESS_ENV_KEYS if key in os.environ}
    env.setdefault("PATH", "/usr/bin:/bin")
    return env

HARNESS = os.path.join(HERE, "browser-worker-memory-comparison.sh")
PASS, FAIL, INC = bws.PASS, bws.FAIL, bws.INC


def extract_summary_heredoc() -> str:
    """The real summary builder: the heredoc the harness writes to $SUMMARY_SCRIPT (no copy)."""
    lines = open(HARNESS, encoding="utf-8").read().splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith('cat >"$SUMMARY_SCRIPT" <<') and line.endswith("<<'PY'"))
    end = next(i for i in range(start + 1, len(lines)) if lines[i] == "PY")
    return "\n".join(lines[start + 1:end]) + "\n"


def write_replicate(root: str, variant: str, rep: int, row: dict) -> None:
    prefix = os.path.join(root, f"{variant}-{rep}")
    payload = {
        "timeline": copy.deepcopy(row["timeline"]),
        "results": copy.deepcopy(row["results"]),
        "final_metrics": copy.deepcopy(row["final_metrics"]),
        "rss_validation": {"complete": True, "missing": {}},
    }
    for snap in [payload["results"]["cold_metrics"], payload["results"]["parallel_search_metrics"]] + [
            payload["results"][label]["metrics"] for label in bws.SEARCH_LABELS]:
        snap.update(synth.RSS)
    fc = row["final_cgroup"]
    with open(prefix + ".log", "w", encoding="utf-8") as fh:
        fh.write("CHROMIUM_CDP Chrome/120.0\n")
        fh.write("CONTAINER_STARTUP_MS 4000\n")
        fh.write("BUYWISE_RAM_RESULT " + json.dumps(payload, ensure_ascii=False) + "\n")
        fh.write('FINAL_PROCESS_RSS {"python_rss_bytes": 1000, "chromium_rss_bytes": 2000, "renderer_rss_bytes": 500, '
                 '"chromium_processes": 3, "renderer_processes": 1, "process_scan_errors": 0}\n')
        fh.write(f"FINAL_CGROUP current={fc['memory_current_bytes']} peak={fc['memory_peak_bytes']} "
                 f"limit={fc['memory_limit_bytes']}\n")
        fh.write(f"CONTAINER_STATE_BEFORE_STOP {row['container_state_before_stop']}\n")
        fh.write(f"CONTAINER_STATE_AFTER_STOP {row['container_state_after_stop']}\n")
    with open(prefix + "-stats.csv", "w", encoding="utf-8") as fh:
        for i in range(5):
            fh.write(f"{1700000000 + i}.5;{800_000_000 + i};12.5%\n")
    with open(prefix + "-process-rss.jsonl", "w", encoding="utf-8") as fh:
        for i in range(5):
            fh.write(json.dumps({"python_rss_bytes": 1000, "chromium_rss_bytes": 2000, "renderer_rss_bytes": 500,
                                 "python_chromium_rss_sum_bytes": 3000, "process_scan_errors": 0}) + "\n")
    with open(prefix + "-runtime-config.txt", "w", encoding="utf-8") as fh:
        fh.write("2147483648;2147483648;1000000000;sha256:" + "c" * 12 + "\n")
    # Effective renderer limit as the harness reads it from the running browser command line.
    with open(prefix + "-renderer-limit.txt", "w", encoding="utf-8") as fh:
        fh.write(f"configured={row.get('configured_renderer_process_limit', 2)}\n")
        fh.write(f"effective={row.get('observed_renderer_process_limit', 2)}\n")
    with open(prefix + "-container-env-names.txt", "w", encoding="utf-8") as fh:
        fh.write("PATH\nPORT\n")
    # Native verdict produced by the real diagnostics module from a startup log and probe.
    pid = 40 + rep
    startup = synth_startup(pid)
    expected = 16 if variant == "baseline" else 4
    probe = {"pid": pid, "alive": True, "environ_readable": True, "error": None,
             "override_in_mcp_env": False, "values": [expected], "mcp_process_count": 1, "pids": [pid]}
    event = None
    if variant == "optimized":
        event = expected
    verdict = diag.verify_native_runtime(variant, startup, probe, event)
    with open(prefix + "-runtime-verification.json", "w", encoding="utf-8") as fh:
        json.dump(verdict, fh)
    with open(prefix + "-startup.log", "w", encoding="utf-8") as fh:
        fh.write(startup)


def synth_startup(pid: int) -> str:
    return (f"buywise-backend: MCP process PID is {pid}\n"
            f"INFO:     Started server process [{pid}]\n"
            "buywise-backend: MCP HTTP listener is ready on 127.0.0.1:8000\n")


def build_and_summarize(mutate=None, pins=True):
    """Write a complete fixture, optionally mutate it, run the real heredoc, then finalize."""
    root = tempfile.mkdtemp(prefix="bw-e2e-")
    try:
        rows = {}
        for variant in bws.VARIANTS:
            for rep in bws.REPLICATES:
                row = synth.replicate(variant, rep, native=True)
                rows[(variant, rep)] = row
                write_replicate(root, variant, rep, row)
        with open(os.path.join(root, "runtime-versions.txt"), "w", encoding="utf-8") as fh:
            fh.write("BASELINE\\nPython 3.12.3\\nChromium 120\\nOPTIMIZED\\nPython 3.12.3\\nChromium 120\\n")
        if mutate:
            mutate(root)
        env = _clean_env()
        env.update({
            "BENCHMARK_MODE": "native_default", "BASE_OVERRIDE": "16", "OPT_OVERRIDE": "4",
            "BASE_EXPECTED": "16", "OPT_EXPECTED": "4", "BASE_NATIVE": "16", "OPT_NATIVE": "4",
            "BASE_AUTH_URL": "https://127.0.0.1:9", "UPSTREAM_REF": "16",
            "EXPERIMENT_KIND": "native_default_comparison", "REQUESTED_SOURCES": ",".join(synth.REQUESTED),
            "DOCKER_SERVER_VERSION": "27.0.1", "RENDERER_LIMIT": "2", "EXPECTED_RENDERER_LIMIT": "2",
        })
        script = os.path.join(root, "summary_heredoc.py")
        with open(script, "w", encoding="utf-8") as fh:
            fh.write(extract_summary_heredoc())
        proc = subprocess.run([sys.executable, script, root, synth.BASE_SHA, synth.OPT_SHA],
                              env=env, capture_output=True, text=True)
        if proc.returncode != 0:
            raise AssertionError("summary heredoc failed: " + proc.stderr[-2000:])
        summary_path = os.path.join(root, "smartphones-49-source-summary.json")
        with open(summary_path, encoding="utf-8") as fh:
            summary = json.load(fh)
        summary["expected_baseline_sha"] = synth.BASE_SHA if pins else None
        summary["expected_optimized_sha"] = synth.OPT_SHA if pins else None
        finalized = bws.finalize_summary(summary)
        return finalized, root
    except Exception:
        shutil.rmtree(root, ignore_errors=True)
        raise


class HarnessSummaryE2E(unittest.TestCase):
    def setUp(self):
        self._roots: list[str] = []

    def tearDown(self):
        for root in self._roots:
            shutil.rmtree(root, ignore_errors=True)

    def _run(self, mutate=None, pins=True):
        summary, root = build_and_summarize(mutate, pins)
        self._roots.append(root)
        return summary

    def test_complete_fixture_passes_and_reads_observed_runtime_from_verdict(self):
        s = self._run()
        self.assertEqual(s["statuses"]["overall_status"], PASS, s["status_reasons"])
        # Regression guard: observed concurrency must come from runtime_concurrency.observed.
        for row in s["replicates"]:
            expected = 16 if row["variant"] == "baseline" else 4
            self.assertEqual(row["observed_runtime_source_concurrency"], expected)
        self.assertTrue(s["comparison_valid"])
        self.assertEqual(s["requested_sources"], synth.REQUESTED)
        self.assertEqual(s["docker_server_version"], "27.0.1")

    def test_marketplace_table_is_built_from_real_outcome_records(self):
        s = self._run()
        table = s["marketplace_outcomes_table"]
        self.assertEqual(table["baseline"]["wildberries"]["total"], 12)
        self.assertEqual(table["optimized"]["ozon"]["ok_with_offers"], 12)
        self.assertTrue(table["optimized"]["ozon"]["accounted"])

    def test_missing_pins_is_inconclusive(self):
        s = self._run(pins=False)
        self.assertEqual(s["statuses"]["overall_status"], INC)
        self.assertFalse(s["comparison_valid"])

    def test_unreadable_cgroup_sample_is_inconclusive_not_zero(self):
        def mutate(root):
            with open(os.path.join(root, "baseline-2-stats.csv"), "a", encoding="utf-8") as fh:
                fh.write("1700000009.5;NA;NA\n")
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["measurement_status"], INC)
        row = next(r for r in s["replicates"] if r["variant"] == "baseline" and r["replicate"] == 2)
        self.assertEqual(row["cgroup_sampling"]["unreadable"], 1)
        self.assertNotEqual(s["statuses"]["overall_status"], PASS)

    def test_missing_stats_file_is_inconclusive(self):
        def mutate(root):
            os.remove(os.path.join(root, "optimized-3-stats.csv"))
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["measurement_status"], INC)

    def test_missing_runtime_config_is_inconclusive(self):
        def mutate(root):
            os.remove(os.path.join(root, "baseline-1-runtime-config.txt"))
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["measurement_status"], INC)
        self.assertNotEqual(s["statuses"]["overall_status"], PASS)

    def test_oom_kill_in_log_is_fail(self):
        def mutate(root):
            path = os.path.join(root, "baseline-3.log")
            text = open(path, encoding="utf-8").read()
            text = text.replace('"oom_kill": 0', '"oom_kill": 2').replace('"oom": 0', '"oom": 11')
            open(path, "w", encoding="utf-8").write(text)
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["oom_safety_status"], FAIL, s["status_reasons"]["oom_safety"][:3])
        self.assertEqual(s["statuses"]["overall_status"], FAIL)
        self.assertFalse(s["comparison_valid"])

    def test_missing_result_line_is_inconclusive(self):
        def mutate(root):
            path = os.path.join(root, "optimized-2.log")
            lines = [l for l in open(path, encoding="utf-8").read().splitlines() if not l.startswith("BUYWISE_RAM_RESULT")]
            open(path, "w", encoding="utf-8").write("\n".join(lines) + "\n")
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["concurrency_status"], INC)
        self.assertNotEqual(s["statuses"]["overall_status"], PASS)

    def test_truncated_result_json_is_inconclusive(self):
        def mutate(root):
            path = os.path.join(root, "optimized-2.log")
            text = open(path, encoding="utf-8").read().replace("BUYWISE_RAM_RESULT {", "BUYWISE_RAM_RESULT {\"broken\": ", 1)
            open(path, "w", encoding="utf-8").write(text)
        s = self._run(mutate)
        self.assertNotEqual(s["statuses"]["overall_status"], PASS)

    def test_renderer_2_2_passes_for_both_variants(self):
        s = self._run()
        self.assertEqual(s["configured_renderer_limit"], 2)
        for row in s["replicates"]:
            self.assertEqual(row["configured_renderer_process_limit"], 2)
            self.assertEqual(row["observed_renderer_process_limit"], 2)
        self.assertEqual(s["statuses"]["measurement_status"], PASS)

    def test_configured_1_observed_2_is_measurement_fail_from_real_files(self):
        def mutate(root):
            with open(os.path.join(root, "baseline-1-renderer-limit.txt"), "w", encoding="utf-8") as fh:
                fh.write("configured=1\neffective=2\n")
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["measurement_status"], FAIL)
        self.assertEqual(s["statuses"]["overall_status"], FAIL)
        self.assertFalse(s["comparison_valid"])

    def test_unknown_observed_renderer_limit_is_inconclusive(self):
        def mutate(root):
            with open(os.path.join(root, "optimized-2-renderer-limit.txt"), "w", encoding="utf-8") as fh:
                fh.write("configured=2\neffective=\n")
        s = self._run(mutate)
        self.assertEqual(s["statuses"]["measurement_status"], INC)
        self.assertNotEqual(s["statuses"]["overall_status"], PASS)

    def test_no_secrets_or_env_values_in_summary(self):
        s = self._run()
        text = json.dumps(s, ensure_ascii=False)
        self.assertNotIn("buywise-ci-ram-benchmark-mcp-token", text)
        self.assertNotIn("BUYWISE_MAX_CONCURRENT_SOURCES=", text)


if __name__ == "__main__":
    unittest.main()
