#!/usr/bin/env python3
"""Static trigger, dispatch and concurrency checks for the two RAM benchmark workflows.

No GitHub access, no Docker, no benchmark. It reads the workflow YAML, models GitHub's
path filters for single PR changes, and executes the real run-mode script and the real
explicit-run confirmation step with controlled inputs.
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
EXPLICIT = WORKFLOWS / "browser-worker-memory-comparison.yml"
NATIVE = WORKFLOWS / "browser-worker-native-default-ram.yml"
CI = WORKFLOWS / "ci.yml"
RUN_MODE = ROOT / "scripts" / "ram-run-mode.sh"
CONFIRM_VALUE = "RUN-EXPLICIT-49-SOURCE-RAM"
SHARED_GROUP = "browser-worker-ram-benchmarks"


def load(path: Path) -> dict:
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def triggers(doc: dict) -> dict:
    # PyYAML reads the bare key `on` as boolean True.
    return doc[True] if True in doc else doc["on"]


def glob_regex(pattern: str) -> re.Pattern:
    out, i = "", 0
    while i < len(pattern):
        if pattern.startswith("**", i):
            out += ".*"
            i += 2
            if pattern[i:i + 1] == "/":
                i += 1
        elif pattern[i] == "*":
            out += "[^/]*"
            i += 1
        else:
            out += re.escape(pattern[i])
            i += 1
    return re.compile("^" + out + "$")


def pr_would_run(doc: dict, changed: list[str]) -> bool:
    """GitHub semantics for a single pull_request event with the given changed files."""
    pr = triggers(doc).get("pull_request") if isinstance(triggers(doc), dict) else None
    if pr is None:
        return False
    paths = pr.get("paths")
    if not paths:
        return True
    return any(glob_regex(p).match(f) for p in paths for f in changed)


def run_mode(event: str, mode: str | None) -> tuple[int, str, dict]:
    """Execute scripts/ram-run-mode.sh with the given event and dispatch mode."""
    with tempfile.TemporaryDirectory() as tmp:
        github_env = Path(tmp, "github_env")
        github_env.write_text("")
        env = {"PATH": os.environ.get("PATH", ""), "EVENT_NAME": event, "GITHUB_ENV": str(github_env)}
        if mode is not None:
            env["DISPATCH_MODE"] = mode
        done = subprocess.run(["bash", str(RUN_MODE)], env=env, capture_output=True, text=True)
        written = {}
        for line in github_env.read_text().splitlines():
            key, _, value = line.partition("=")
            written[key] = value
        return done.returncode, done.stdout + done.stderr, written


def step_run_text(doc: dict, job: str, name_prefix: str) -> str:
    for step in doc["jobs"][job]["steps"]:
        if step.get("name", "").startswith(name_prefix):
            return step["run"]
    raise AssertionError(f"step {name_prefix!r} not found")


class WorkflowYamlTests(unittest.TestCase):
    def test_every_workflow_parses(self):
        files = sorted(WORKFLOWS.glob("*.yml"))
        self.assertGreaterEqual(len(files), 5)
        for path in files:
            with self.subTest(workflow=path.name):
                self.assertIsInstance(load(path), dict)


class TriggerMatrixTests(unittest.TestCase):
    """PR path filters: which workflows a single-file change would start."""

    def setUp(self):
        self.explicit = load(EXPLICIT)
        self.native = load(NATIVE)

    def check(self, changed: list[str], native: bool, explicit: bool):
        self.assertEqual(pr_would_run(self.native, changed), native, f"native for {changed}")
        self.assertEqual(pr_would_run(self.explicit, changed), explicit, f"explicit for {changed}")

    def test_shared_harness_triggers_native_preflight_only(self):
        self.check(["scripts/browser-worker-memory-comparison.sh"], native=True, explicit=False)

    def test_diagnostics_module_triggers_native_only(self):
        self.check(["scripts/browser_worker_benchmark_diagnostics.py"], native=True, explicit=False)

    def test_diagnostics_tests_trigger_native_only(self):
        self.check(["scripts/test_browser_worker_benchmark_diagnostics.py"], native=True, explicit=False)

    def test_run_mode_script_triggers_native_only(self):
        self.check(["scripts/ram-run-mode.sh"], native=True, explicit=False)

    def test_native_workflow_file_triggers_native_only(self):
        self.check([".github/workflows/browser-worker-native-default-ram.yml"], native=True, explicit=False)

    def test_explicit_workflow_file_triggers_neither(self):
        self.check([".github/workflows/browser-worker-memory-comparison.yml"], native=False, explicit=False)

    def test_dockerfile_and_deployment_changes_trigger_neither_ram_workflow(self):
        self.check(["Dockerfile.backend"], native=False, explicit=False)
        self.check(["deployment/backend/entrypoint.sh"], native=False, explicit=False)
        self.check(["deployment/backend/apply-browser-worker-optimizations.py"], native=False, explicit=False)

    def test_unrelated_changes_trigger_neither(self):
        self.check(["README.md"], native=False, explicit=False)
        self.check(["apps/api/src/index.ts"], native=False, explicit=False)

    def test_mixed_pr_with_harness_and_dockerfile_is_still_preflight_only(self):
        self.check(["Dockerfile.backend", "scripts/browser-worker-memory-comparison.sh"],
                   native=True, explicit=False)

    def test_explicit_workflow_has_no_automatic_trigger_at_all(self):
        on = triggers(self.explicit)
        self.assertEqual(sorted(on), ["workflow_dispatch"])

    def test_no_ram_workflow_has_push_or_schedule_trigger(self):
        for doc in (self.explicit, self.native):
            on = triggers(doc)
            self.assertNotIn("push", on)
            self.assertNotIn("schedule", on)

    def test_pr_run_mode_is_always_preflight_even_if_full_is_forced_in_env(self):
        for mode in (None, "", "preflight", "full"):
            code, out, written = run_mode("pull_request", mode)
            self.assertEqual(code, 0, out)
            self.assertEqual(written["PREFLIGHT_ONLY"], "true", (mode, out))
            self.assertEqual(written["RUN_KIND"], "preflight")


class NativeDispatchTests(unittest.TestCase):
    def setUp(self):
        self.doc = load(NATIVE)

    def test_mode_input_is_a_choice_of_preflight_and_full_defaulting_to_preflight(self):
        mode = triggers(self.doc)["workflow_dispatch"]["inputs"]["mode"]
        self.assertEqual(mode["type"], "choice")
        self.assertEqual(sorted(mode["options"]), ["full", "preflight"])
        self.assertEqual(mode["default"], "preflight")

    def test_dispatch_matrix(self):
        cases = [
            ("workflow_dispatch", "preflight", 0, "true", "preflight"),
            ("workflow_dispatch", "full", 0, "false", "full"),
            ("workflow_dispatch", "", 0, "true", "preflight"),   # missing -> safe default
            ("workflow_dispatch", None, 0, "true", "preflight"),
            ("workflow_dispatch", "fulll", 1, None, None),        # invalid -> fails
            ("workflow_dispatch", "FULL", 1, None, None),
            ("push", None, 1, None, None),                        # unsupported event -> fails
            ("schedule", None, 1, None, None),
        ]
        for event, mode, code, preflight, kind in cases:
            with self.subTest(event=event, mode=mode):
                got, out, written = run_mode(event, mode)
                self.assertEqual(got, code, out)
                if code == 0:
                    self.assertEqual(written["PREFLIGHT_ONLY"], preflight)
                    self.assertEqual(written["RUN_KIND"], kind)
                else:
                    self.assertEqual(written, {}, "failed selection must not write a run mode")

    def test_mode_selection_runs_before_any_benchmark_step(self):
        steps = self.doc["jobs"]["native-default-baseline-vs-optimized"]["steps"]
        names = [s.get("name", "") for s in steps]
        select = next(i for i, n in enumerate(names) if n.startswith("Select run mode"))
        bench = next(i for i, n in enumerate(names) if n.startswith("Run native-default comparison"))
        self.assertLess(select, bench)
        self.assertLess(select, next(i for i, n in enumerate(names) if n.startswith("Checkout pinned baseline")))

    def test_run_step_cannot_set_run_mode_itself(self):
        for step in self.doc["jobs"]["native-default-baseline-vs-optimized"]["steps"]:
            env = step.get("env") or {}
            self.assertNotIn("PREFLIGHT_ONLY", env)
            self.assertNotIn("RUN_KIND", env)

    def test_single_job_so_preflight_and_full_never_run_as_parallel_jobs(self):
        self.assertEqual(list(self.doc["jobs"]), ["native-default-baseline-vs-optimized"])
        self.assertNotIn("strategy", self.doc["jobs"]["native-default-baseline-vs-optimized"])


class ExplicitDispatchTests(unittest.TestCase):
    def setUp(self):
        self.doc = load(EXPLICIT)
        self.steps = self.doc["jobs"]["matched-baseline-optimized"]["steps"]

    def test_confirm_input_is_optional_string_defaulting_to_empty(self):
        confirm = triggers(self.doc)["workflow_dispatch"]["inputs"]["confirm"]
        self.assertEqual(confirm["type"], "string")
        self.assertFalse(confirm["required"])
        self.assertEqual(confirm["default"], "")

    def test_confirmation_guard_is_the_first_step_and_precedes_every_checkout(self):
        self.assertTrue(self.steps[0]["name"].startswith("Confirm explicit opt-in"))
        checkouts = [i for i, step in enumerate(self.steps) if "checkout" in str(step.get("uses", ""))]
        self.assertTrue(checkouts, "expected checkout steps in the explicit workflow")
        self.assertLess(0, min(checkouts))

    def _run_guard(self, value: str | None) -> int:
        script = step_run_text(self.doc, "matched-baseline-optimized", "Confirm explicit opt-in")
        env = {"PATH": os.environ.get("PATH", "")}
        if value is not None:
            env["CONFIRM"] = value
        else:
            env["CONFIRM"] = ""
        return subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True).returncode

    def test_guard_accepts_only_the_exact_confirmation_string(self):
        self.assertEqual(self._run_guard(CONFIRM_VALUE), 0)
        for bad in ("", None, "run", CONFIRM_VALUE.lower(), CONFIRM_VALUE + " ", "RUN-EXPLICIT-49-SOURCE"):
            with self.subTest(value=bad):
                self.assertNotEqual(self._run_guard(bad), 0)

    def test_guard_output_never_echoes_secrets_or_values(self):
        script = step_run_text(self.doc, "matched-baseline-optimized", "Confirm explicit opt-in")
        self.assertNotIn("secrets.", script)
        self.assertNotIn("MCP_", script)


class ConcurrencyTests(unittest.TestCase):
    def test_both_ram_workflows_share_one_static_group_without_cancellation(self):
        for path in (EXPLICIT, NATIVE):
            with self.subTest(workflow=path.name):
                conc = load(path)["concurrency"]
                self.assertEqual(conc["group"], SHARED_GROUP)
                self.assertIs(conc["cancel-in-progress"], False)

    def test_no_cross_workflow_calls_or_needs(self):
        for path in (EXPLICIT, NATIVE):
            doc = load(path)
            self.assertNotIn("workflow_call", triggers(doc))
            for job in doc["jobs"].values():
                self.assertNotIn("needs", job)


class CiWiringTests(unittest.TestCase):
    def test_ci_runs_these_static_checks_on_every_pull_request(self):
        ci = load(CI)
        self.assertIn("pull_request", triggers(ci))
        run_text = "\n".join(step.get("run", "") for step in ci["jobs"]["verify"]["steps"])
        self.assertIn("scripts/test_ram_workflow_triggers.py", run_text)
        self.assertIn("scripts/test_browser_worker_benchmark_diagnostics.py", run_text)


if __name__ == "__main__":
    unittest.main()
