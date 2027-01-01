#!/usr/bin/env python3
"""Shell tests for the RAM harness lifecycle, with `docker` mocked. No Docker, no network.

The real browser-worker-memory-comparison.sh runs against two temporary git repositories and a
fake `docker` on PATH. The fake answers only the commands the harness issues before the workload.
Each test checks the same contract: the summary JSON and the WB/Ozon markdown are written, the
original exit status is kept, and a run is never reported as success unless finalize succeeded.
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
HARNESS = os.path.join(HERE, "browser-worker-memory-comparison.sh")

MOCK_DOCKER = r'''#!/bin/bash
# Mocked docker: no daemon. Behaviour is controlled by environment variables.
echo "docker $*" >>"$MOCK_LOG"
case "$1" in
  build)
    if [ "${MOCK_BUILD_RC:-0}" != "0" ]; then echo "mock build failure" >&2; exit "$MOCK_BUILD_RC"; fi
    echo "built"; exit 0 ;;
  run)
    case "$*" in
      *"--rm"*) printf 'Python 3.12.3\nChromium 120.0\n'; exit 0 ;;
    esac
    if [ "${MOCK_RUN_RC:-0}" != "0" ]; then echo "mock run failure" >&2; exit "$MOCK_RUN_RC"; fi
    echo "container-id"; exit 0 ;;
  version) echo "27.0.1"; exit 0 ;;
  inspect) echo "unavailable" >&2; exit 1 ;;
  *) exit 0 ;;
esac
'''

GOOD_STATUS = r'''#!/usr/bin/env python3
import sys
sys.exit(2)
'''


# Workflow steps export variables through GITHUB_ENV (for example PREFLIGHT_ONLY and RUN_KIND from
# scripts/ram-run-mode.sh). A test run must never inherit them, so the environment is built from an
# allowlist of process basics only. Harness control variables are set explicitly by each test.
PROCESS_ENV_KEYS = ("PATH", "HOME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ", "USER", "LOGNAME", "SHELL")


def clean_env() -> dict:
    env = {key: os.environ[key] for key in PROCESS_ENV_KEYS if key in os.environ}
    env.setdefault("PATH", "/usr/bin:/bin")
    return env


def make_git_repo(path: str) -> str:
    os.makedirs(path, exist_ok=True)
    subprocess.run(["git", "init", "-q", path], check=True)
    subprocess.run(["git", "-C", path, "-c", "user.email=t@example.invalid", "-c", "user.name=t",
                    "commit", "-q", "--allow-empty", "-m", "fixture"], check=True)
    return path


class InheritedWorkflowEnvIsolation(unittest.TestCase):
    """Regression: a native preflight step exported PREFLIGHT_ONLY=true through GITHUB_ENV; the mocked run inherited it
    and failed with 'PREFLIGHT_ONLY requires BENCHMARK_MODE=native_default' instead of testing the harness."""

    def test_clean_env_drops_workflow_exports_and_keeps_process_basics(self):
        saved = {k: os.environ.get(k) for k in ("PREFLIGHT_ONLY", "RUN_KIND", "PATH")}
        try:
            os.environ["PREFLIGHT_ONLY"] = "true"
            os.environ["RUN_KIND"] = "preflight"
            os.environ["PATH"] = "/usr/bin:/bin"
            env = clean_env()
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        # Assert on key names only: a failure message must never print environment values.
        self.assertFalse("PREFLIGHT_ONLY" in env, "PREFLIGHT_ONLY leaked into the test environment")
        self.assertFalse("RUN_KIND" in env, "RUN_KIND leaked into the test environment")
        self.assertTrue("PATH" in env)

    def test_harness_run_is_unaffected_by_inherited_preflight_variables(self):
        saved = {k: os.environ.get(k) for k in ("PREFLIGHT_ONLY", "RUN_KIND")}
        try:
            os.environ["PREFLIGHT_ONLY"] = "true"
            os.environ["RUN_KIND"] = "preflight"
            case = HarnessLifecycle("test_abort_keeps_the_original_exit_code_and_writes_summary")
            case.setUp()
            try:
                proc = case.run_harness(build_rc=0, run_rc=0)
                output = proc.stdout + proc.stderr
                artifact_dir = case.log_dir()  # raises if the harness never reached its artifact directory
                self.assertTrue(os.path.isdir(artifact_dir))
            finally:
                case.tearDown()
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        self.assertNotIn("PREFLIGHT_ONLY requires", output)


class HarnessLifecycle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="bw-shell-")
        self.bin = os.path.join(self.tmp, "bin")
        os.makedirs(self.bin)
        docker = os.path.join(self.bin, "docker")
        with open(docker, "w", encoding="utf-8") as fh:
            fh.write(MOCK_DOCKER)
        os.chmod(docker, 0o755)
        self.base = make_git_repo(os.path.join(self.tmp, "base"))
        self.opt = make_git_repo(os.path.join(self.tmp, "opt"))
        self.runner_temp = os.path.join(self.tmp, "runner")
        os.makedirs(self.runner_temp)
        self.mock_log = os.path.join(self.tmp, "docker-calls.log")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_harness(self, build_rc=0, run_rc=0, harness_dir=None):
        env = clean_env()
        env.update({
            "PATH": self.bin + os.pathsep + env.get("PATH", ""),
            "RUNNER_TEMP": self.runner_temp,
            "MOCK_LOG": self.mock_log,
            "MOCK_BUILD_RC": str(build_rc),
            "MOCK_RUN_RC": str(run_rc),
            "GITHUB_RUN_ID": "shelltest",
            "GITHUB_RUN_ATTEMPT": "1",
        })
        # HARNESS_DIR is the checkout that holds scripts/ (the workflow sets it the same way).
        env["HARNESS_DIR"] = harness_dir or os.path.dirname(HERE)
        proc = subprocess.run(["bash", HARNESS, self.base, self.opt], env=env, capture_output=True,
                              text=True, timeout=300)
        return proc

    def log_dir(self) -> str:
        found = glob.glob(os.path.join(self.runner_temp, "buywise-ram-comparison-smartphones-shelltest-1"))
        self.assertEqual(len(found), 1, "artifact directory was not created")
        return found[0]

    def read_summary(self) -> dict:
        with open(os.path.join(self.log_dir(), "smartphones-49-source-summary.json"), encoding="utf-8") as fh:
            return json.load(fh)

    def assert_artifacts(self):
        self.assertTrue(os.path.exists(os.path.join(self.log_dir(), "smartphones-49-source-summary.json")))
        self.assertTrue(os.path.exists(os.path.join(self.log_dir(), "wb-ozon-outcomes.md")))

    def test_every_replicate_failing_still_collects_all_six_and_writes_outputs(self):
        proc = self.run_harness(run_rc=1)
        self.assertNotEqual(proc.returncode, 0)
        self.assert_artifacts()
        events = [json.loads(line) for line in open(os.path.join(self.log_dir(), "harness-events.jsonl"), encoding="utf-8") if line.strip()]
        failed = [e for e in events if e["code"] == "replicate_failed"]
        self.assertEqual(len(failed), 6, "every replicate must be attempted and recorded")
        summary = self.read_summary()
        self.assertNotEqual(summary.get("statuses", {}).get("overall_status") or summary.get("overall_status"), "PASS")
        self.assertEqual(proc.stdout.count("ARTIFACT_DIR="), 1, "finalizer must run exactly once")

    def test_success_is_never_reported_when_no_replicate_ran(self):
        proc = self.run_harness(run_rc=1)
        self.assertNotIn("Four statuses are PASS", proc.stdout + proc.stderr)
        self.assertIn("NOT PASS", proc.stdout + proc.stderr)

    def test_abort_keeps_the_original_exit_code_and_writes_summary(self):
        proc = self.run_harness(build_rc=3)
        self.assertEqual(proc.returncode, 3, proc.stderr[-800:])
        self.assert_artifacts()
        summary = self.read_summary()
        self.assertEqual(summary.get("overall_status"), "INCONCLUSIVE")
        self.assertEqual(len(summary.get("replicates", [])), 6)

    def test_finalize_internal_error_still_writes_json_and_markdown(self):
        hdir = os.path.join(self.tmp, "broken-harness")
        os.makedirs(os.path.join(hdir, "scripts"))
        with open(os.path.join(hdir, "scripts", "browser_worker_benchmark_status.py"), "w", encoding="utf-8") as fh:
            fh.write(GOOD_STATUS)
        with open(os.path.join(hdir, "scripts", "browser_worker_benchmark_diagnostics.py"), "w", encoding="utf-8") as fh:
            fh.write("")
        proc = self.run_harness(build_rc=3, harness_dir=hdir)
        self.assertNotEqual(proc.returncode, 0)
        self.assert_artifacts()
        summary = self.read_summary()
        self.assertEqual(summary.get("overall_status"), "INCONCLUSIVE")
        self.assertIn("finalize_error", summary)
        # finalize_failed is appended after the summary builder took its snapshot; it must still reach the JSON.
        codes = [event.get("code") for event in summary.get("harness_events", []) if isinstance(event, dict)]
        self.assertIn("finalize_failed", codes)
        with open(os.path.join(self.log_dir(), "wb-ozon-outcomes.md"), encoding="utf-8") as fh:
            self.assertTrue(fh.read().strip())

    def test_failure_path_removes_no_evidence_of_the_failed_replicate(self):
        self.run_harness(run_rc=1)
        with open(self.mock_log, encoding="utf-8") as fh:
            calls = fh.read()
        self.assertIn("docker rm -f buywise-ram-baseline-1", calls)
        self.assertIn("docker rm -f buywise-ram-optimized-3", calls)


class HarnessStaticContract(unittest.TestCase):
    """Cheap structural checks that the lifecycle pieces are wired as the tests above assume."""

    def setUp(self):
        with open(HARNESS, encoding="utf-8") as fh:
            self.text = fh.read()

    def test_no_recursion_guard_and_single_trap(self):
        self.assertEqual(self.text.count("trap on_exit EXIT"), 1)
        self.assertIn('FINALIZED" != "0"', self.text)
        self.assertIn("trap - EXIT", self.text)

    def test_no_dropped_critical_errors(self):
        for line in self.text.splitlines():
            if "docker build" in line or "docker run -d" in line:
                self.assertNotIn("|| true", line, line)

    def test_replicates_run_through_isolation_wrapper(self):
        self.assertNotIn("run_one baseline \"$BASE_IMAGE\" \"$rep\"; done", self.text)
        self.assertIn("run_replicate baseline", self.text)
        self.assertIn("run_replicate optimized", self.text)

    def test_renderer_limit_pinned_to_two(self):
        self.assertIn("RENDERER_LIMIT=2\n", self.text)
        self.assertIn("EXPECTED_RENDERER_LIMIT=2\n", self.text)


class HarnessEventsAndOverlapFromSource(unittest.TestCase):
    """Runs the real harness_event function and the real overlap expression, extracted from the harness text."""

    def setUp(self):
        with open(HARNESS, encoding="utf-8") as fh:
            self.text = fh.read()

    def test_harness_event_records_key_and_null_when_absent(self):
        start = self.text.index("harness_event() {\n")
        fn = self.text[start:self.text.index("\n}\n", start) + 3]
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "events.jsonl")
            script = (fn + '\nHARNESS_EVENTS="$1"\n'
                      'harness_event docker_inspect_failed baseline 1 "state before stop unavailable" before_stop\n'
                      'harness_event docker_inspect_failed baseline 2 "plain"\n')
            proc = subprocess.run(["bash", "-c", script, "bash", out], capture_output=True, text=True, timeout=60)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            with open(out, encoding="utf-8") as fh:
                events = [json.loads(line) for line in fh if line.strip()]
        self.assertEqual([e["key"] for e in events], ["before_stop", None])
        self.assertEqual([e["replicate"] for e in events], [1, 2])

    def test_overlap_expression_keeps_sub_millisecond_overlap_and_never_raises(self):
        import textwrap
        begin = "        overlap_ms = (\n"
        end_marker = '        timeline["parallel_search_overlap_ms"] = overlap_ms\n'
        start = self.text.index(begin)
        block = textwrap.dedent(self.text[start:self.text.index(end_marker, start) + len(end_marker)])
        self.assertNotIn("round(", block)
        ns = {"timeline": {"parallel_search_a_started_ts": 0.0, "parallel_search_a_finished_ts": 1.000001,
                           "parallel_search_b_started_ts": 1.0000006, "parallel_search_b_finished_ts": 2.0}}
        exec(block, ns)  # sub-millisecond intersection: 0.4 microseconds of overlap
        self.assertGreater(ns["timeline"]["parallel_search_overlap_ms"], 0)
        self.assertAlmostEqual(ns["timeline"]["parallel_search_overlap_ms"], 0.0004, places=6)
        ns = {"timeline": {"parallel_search_a_started_ts": 0.0, "parallel_search_a_finished_ts": 1.0,
                           "parallel_search_b_started_ts": 1.5, "parallel_search_b_finished_ts": 2.0}}
        exec(block, ns)  # disjoint calls: recorded as a negative value, classified later as FAIL, no exception
        self.assertAlmostEqual(ns["timeline"]["parallel_search_overlap_ms"], -500.0)

    def test_no_overlap_is_not_raised_inside_the_harness(self):
        self.assertNotIn("did not overlap: overlap_ms", self.text)


if __name__ == "__main__":
    unittest.main()
