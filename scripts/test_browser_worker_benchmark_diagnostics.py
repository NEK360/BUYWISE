#!/usr/bin/env python3
"""Unit tests for scripts/browser_worker_benchmark_diagnostics.py (no Docker needed)."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import browser_worker_benchmark_diagnostics as diag  # noqa: E402

SCRIPT = Path(__file__).resolve().parent / "browser_worker_benchmark_diagnostics.py"
# Synthetic redaction probe assembled at runtime (not a credential; never a real value).
PROBE_VALUE = "-".join(["synthetic", "redaction", "probe", "0004"])

# Exact line produced by the baseline (f512b6e) entrypoint when BROWSER_AUTH_URL is absent.
BASELINE_MISSING_AUTH_URL = (
    "/usr/local/bin/buywise-backend-entrypoint: 159: BROWSER_AUTH_URL: "
    "ERROR: BROWSER_AUTH_URL is required in browser-worker mode"
)


def running(log: str, **kw):
    return diag.classify(log, status=kw.pop("status", "running"), exit_code=kw.pop("exit_code", 0),
                         oom_killed=kw.pop("oom_killed", False), restart_count=kw.pop("restart_count", 0), **kw)


class ClassificationTests(unittest.TestCase):
    def test_baseline_missing_auth_url_is_missing_environment(self):
        result = running(BASELINE_MISSING_AUTH_URL + "\n", status="exited", exit_code=1)
        self.assertEqual(result.category, "missing_environment")
        self.assertIn("BROWSER_AUTH_URL is required", result.matched_line)

    def test_missing_mcp_token_is_missing_environment(self):
        log = "/usr/local/bin/buywise-backend-entrypoint: 7: MCP_HTTP_AUTH_TOKEN: ERROR: MCP_HTTP_AUTH_TOKEN is required\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "missing_environment")

    def test_invalid_renderer_limit_is_configuration_error(self):
        log = "ERROR: CHROME_RENDERER_PROCESS_LIMIT must be one of 1, 2, 3 or 4\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "configuration_error")

    def test_secret_key_in_container_is_configuration_error(self):
        log = "ERROR: BROWSER_TICKET_PRIVATE_KEY_B64 must not be set on a browser-worker (API-only signing key)\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "configuration_error")

    def test_chrome_cdp_not_ready_is_chromium_failure(self):
        log = "ERROR: isolated Chrome CDP did not become ready on loopback\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "chromium_cdp_startup_failure")

    def test_xvfb_socket_is_chromium_failure(self):
        log = "ERROR: Xvfb did not create its display socket\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "chromium_cdp_startup_failure")

    def test_mcp_not_listening_is_mcp_failure(self):
        log = "ERROR: MCP did not start listening within ~90s\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "mcp_startup_failure")

    def test_mcp_executable_missing_is_mcp_failure(self):
        log = "ERROR: MCP executable not found: /opt/mcp/.venv/bin/marketplace-mcp\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "mcp_startup_failure")

    def test_api_not_listening_is_other_startup_failure(self):
        log = "ERROR: API did not start listening within 45s\n"
        self.assertEqual(running(log, status="exited", exit_code=1).category, "other_startup_failure")

    def test_oom_takes_precedence_over_log_text(self):
        result = running(BASELINE_MISSING_AUTH_URL, status="exited", exit_code=137, oom_killed=True)
        self.assertEqual(result.category, "oom_or_restart")

    def test_restart_count_is_oom_or_restart(self):
        result = running("", status="running", restart_count=2)
        self.assertEqual(result.category, "oom_or_restart")
        self.assertEqual(result.restart_count, 2)

    def test_running_without_error_is_healthcheck_timeout(self):
        log = "buywise-backend: starting private authenticated Xvfb display\nbuywise-backend: starting public Nginx listener\n"
        self.assertEqual(running(log).category, "healthcheck_timeout")

    def test_exited_without_error_line_is_reported_as_such(self):
        self.assertEqual(running("some benign line\n", status="exited", exit_code=0).category,
                         "container_exited_without_error")

    def test_every_category_is_known(self):
        samples = [
            running(BASELINE_MISSING_AUTH_URL, status="exited", exit_code=1),
            running("ERROR: X must be one of 1", status="exited", exit_code=1),
            running("ERROR: Chrome CDP did not", status="exited", exit_code=1),
            running("ERROR: MCP did not start", status="exited", exit_code=1),
            running("ERROR: API did not start", status="exited", exit_code=1),
            running("", status="running", oom_killed=True),
            running("", status="running"),
            running("ok", status="exited", exit_code=0),
        ]
        self.assertEqual({s.category for s in samples}, set(diag.CATEGORIES))


class RedactionTests(unittest.TestCase):
    def test_secret_value_never_appears_in_excerpt_or_reason(self):
        log = f"ERROR: MCP did not start with token {PROBE_VALUE}\n" + f"debug {PROBE_VALUE}\n" * 3
        result = running(log, status="exited", exit_code=1, secrets=[PROBE_VALUE])
        blob = json.dumps(result.__dict__)
        self.assertNotIn(PROBE_VALUE, blob)
        self.assertIn(diag.REDACTED, blob)

    def test_empty_secret_is_ignored(self):
        self.assertEqual(diag.redact("abc", [""]), "abc")

    def test_longer_secret_is_redacted_before_its_prefix(self):
        out = diag.redact("token=abcdef", ["abc", "abcdef"])
        self.assertEqual(out, f"token={diag.REDACTED}")


class ConcurrencyTests(unittest.TestCase):
    EVENT = '{"event":"compare.source_concurrency_configured","max_concurrent_sources":%d}'

    def test_reads_runtime_event(self):
        self.assertEqual(diag.observed_source_concurrency("boot\n" + self.EVENT % 16 + "\n"), 16)

    def test_last_event_wins(self):
        self.assertEqual(diag.observed_source_concurrency(self.EVENT % 16 + "\n" + self.EVENT % 4 + "\n"), 4)

    def test_missing_event_is_none(self):
        self.assertIsNone(diag.observed_source_concurrency("no event here\n"))

    def test_bool_is_not_a_count(self):
        bad = '{"event":"compare.source_concurrency_configured","max_concurrent_sources":true}'
        self.assertIsNone(diag.observed_source_concurrency(bad))

    def test_reads_event_nested_in_msg_object(self):
        line = '{"msg": {"event": "compare.source_concurrency_configured", "max_concurrent_sources": 16}}'
        self.assertEqual(diag.observed_source_concurrency(line), 16)

    def test_reads_event_nested_as_json_string_in_msg(self):
        inner = json.dumps({"event": "compare.source_concurrency_configured", "max_concurrent_sources": 4})
        line = json.dumps({"msg": inner})
        self.assertEqual(diag.observed_source_concurrency(line), 4)

    def test_other_events_are_ignored(self):
        line = '{"event": "compare.other", "max_concurrent_sources": 99}'
        self.assertIsNone(diag.observed_source_concurrency(line))

    def test_malformed_json_is_skipped(self):
        self.assertIsNone(diag.observed_source_concurrency('{"event":"compare.source_concurrency_configured"'))


class CliTests(unittest.TestCase):
    def test_cli_diagnose_writes_json_and_redacts_stdout(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp, "log.txt")
            log.write_text(f"ERROR: MCP did not start listening within ~90s {PROBE_VALUE}\n")
            inspect = Path(tmp, "inspect.json")
            inspect.write_text(json.dumps({"Status": "exited", "ExitCode": 1, "OOMKilled": False, "RestartCount": 0}))
            out = Path(tmp, "diag.json")
            env = dict(os.environ, BENCH_PROBE_VALUE=PROBE_VALUE)
            proc = subprocess.run(
                [sys.executable, str(SCRIPT), "diagnose", "--log", str(log), "--inspect", str(inspect),
                 "--out", str(out), "--secret-env", "BENCH_PROBE_VALUE"],
                capture_output=True, text=True, env=env, check=True,
            )
            self.assertIn("STARTUP_FAILURE_CATEGORY mcp_startup_failure", proc.stdout)
            self.assertIn("exit_code=1", proc.stdout)
            self.assertNotIn(PROBE_VALUE, proc.stdout)
            self.assertNotIn(PROBE_VALUE, out.read_text())
            self.assertEqual(json.loads(out.read_text())["category"], "mcp_startup_failure")

    def test_cli_redact_file_masks_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp, "c.log")
            src.write_text(f"line {PROBE_VALUE} end\n")
            dst = Path(tmp, "r.log")
            env = dict(os.environ, BENCH_PROBE_VALUE=PROBE_VALUE)
            subprocess.run([sys.executable, str(SCRIPT), "redact-file", "--in", str(src), "--out", str(dst),
                            "--secret-env", "BENCH_PROBE_VALUE"], env=env, check=True)
            self.assertNotIn(PROBE_VALUE, dst.read_text())
            self.assertIn(diag.REDACTED, dst.read_text())

    def test_cli_concurrency_prints_value(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp, "c.log")
            log.write_text('{"event":"compare.source_concurrency_configured","max_concurrent_sources":4}\n')
            proc = subprocess.run([sys.executable, str(SCRIPT), "concurrency", "--log", str(log)],
                                  capture_output=True, text=True, check=True)
            self.assertEqual(proc.stdout.strip(), "4")


HARNESS = Path(__file__).resolve().parent / "browser-worker-memory-comparison.sh"


def _probe(values, override=False):
    return {"values": values, "override_in_mcp_env": override}


class NativeConcurrencyTests(unittest.TestCase):
    def test_expected_native_defaults(self):
        self.assertEqual(diag.NATIVE_EXPECTED_SOURCE_CONCURRENCY, {"baseline": 16, "optimized": 4})

    def test_baseline_native_16_without_event_is_ok(self):
        v = diag.verify_native_concurrency("baseline", _probe([16]), None)
        self.assertTrue(v["ok"], v["reasons"])
        self.assertEqual(v["observed"], 16)

    def test_optimized_native_4_with_event_is_ok(self):
        v = diag.verify_native_concurrency("optimized", _probe([4]), 4)
        self.assertTrue(v["ok"], v["reasons"])

    def test_optimized_without_runtime_event_fails(self):
        v = diag.verify_native_concurrency("optimized", _probe([4]), None)
        self.assertFalse(v["ok"])
        self.assertTrue(any("event" in r and "missing" in r for r in v["reasons"]))

    def test_missing_probe_fails(self):
        for variant in ("baseline", "optimized"):
            v = diag.verify_native_concurrency(variant, None, 16 if variant == "baseline" else 4)
            self.assertFalse(v["ok"])
            self.assertTrue(any("probe missing" in r for r in v["reasons"]))

    def test_wrong_runtime_value_fails(self):
        self.assertFalse(diag.verify_native_concurrency("baseline", _probe([4]), None)["ok"])
        self.assertFalse(diag.verify_native_concurrency("optimized", _probe([16]), 4)["ok"])

    def test_wrong_event_value_fails(self):
        v = diag.verify_native_concurrency("optimized", _probe([4]), 16)
        self.assertFalse(v["ok"])
        self.assertTrue(any("event" in r for r in v["reasons"]))

    def test_override_in_mcp_environment_fails(self):
        v = diag.verify_native_concurrency("baseline", _probe([16], override=True), None)
        self.assertFalse(v["ok"])
        self.assertTrue(any("BUYWISE_MAX_CONCURRENT_SOURCES is set" in r for r in v["reasons"]))

    def test_unknown_override_state_fails(self):
        v = diag.verify_native_concurrency("baseline", {"values": [16]}, None)
        self.assertFalse(v["ok"])

    def test_no_process_or_disagreeing_processes_fail(self):
        self.assertFalse(diag.verify_native_concurrency("baseline", _probe([]), None)["ok"])
        self.assertFalse(diag.verify_native_concurrency("baseline", _probe([16, 4]), None)["ok"])

    def test_bool_and_null_values_are_not_counts(self):
        self.assertFalse(diag.verify_native_concurrency("baseline", _probe([True]), None)["ok"])
        self.assertFalse(diag.verify_native_concurrency("baseline", _probe([None]), None)["ok"])

    def test_probe_line_is_parsed_and_absent_probe_is_none(self):
        text = "noise\nNATIVE_RUNTIME_PROBE {\"values\": [16], \"override_in_mcp_env\": false}\n"
        self.assertEqual(diag.parse_runtime_probe(text), {"values": [16], "override_in_mcp_env": False})
        self.assertIsNone(diag.parse_runtime_probe("no probe here"))
        self.assertIsNone(diag.parse_runtime_probe("NATIVE_RUNTIME_PROBE {not json"))

    def test_cli_verify_native_writes_verdict_and_exit_code(self):
        with tempfile.TemporaryDirectory() as tmp:
            ctr = Path(tmp, "container.log")
            ctr.write_text("")
            probe = Path(tmp, "result.log")
            probe.write_text('NATIVE_RUNTIME_PROBE {"values": [16], "override_in_mcp_env": false}\n')
            out = Path(tmp, "verdict.json")
            proc = subprocess.run([sys.executable, str(SCRIPT), "verify-native", "--variant", "baseline",
                                   "--container-log", str(ctr), "--probe-log", str(probe), "--out", str(out)],
                                  capture_output=True, text=True)
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertTrue(json.loads(out.read_text())["ok"])
            probe.write_text('NATIVE_RUNTIME_PROBE {"values": [4], "override_in_mcp_env": false}\n')
            proc = subprocess.run([sys.executable, str(SCRIPT), "verify-native", "--variant", "baseline",
                                   "--container-log", str(ctr), "--probe-log", str(probe), "--out", str(out)],
                                  capture_output=True, text=True)
            self.assertEqual(proc.returncode, 1)
            self.assertIn("NATIVE_CONCURRENCY_FAIL", proc.stdout)
            self.assertFalse(json.loads(out.read_text())["ok"])


class HarnessNativeModeStaticTests(unittest.TestCase):
    """Static guards on the shell harness: the native path must never pass an override."""

    @classmethod
    def setUpClass(cls):
        cls.text = HARNESS.read_text(encoding="utf-8")
        cls.lines = cls.text.splitlines()

    def test_override_literal_only_in_explicit_branch(self):
        hits = [i for i, line in enumerate(self.lines) if "BUYWISE_MAX_CONCURRENT_SOURCES=" in line]
        self.assertEqual(len(hits), 1, "override must be assigned in exactly one guarded place")
        self.assertIn("concurrency_env", self.lines[hits[0]])

    def test_docker_run_block_does_not_hardcode_override(self):
        start = next(i for i, line in enumerate(self.lines) if line.strip() == "docker run -d \\")
        end = next(i for i in range(start, len(self.lines)) if self.lines[i].strip().endswith('"$image" >/dev/null'))
        block = "\n".join(self.lines[start:end + 1])
        self.assertNotIn("BUYWISE_MAX_CONCURRENT_SOURCES", block)
        self.assertIn("${concurrency_env[@]+", block)

    def test_auth_stub_only_for_baseline(self):
        hits = [line for line in self.lines if "BROWSER_AUTH_URL=" in line and "-e" in line]
        self.assertTrue(hits)
        for line in hits:
            self.assertIn("baseline", line)
            self.assertNotIn("optimized", line)


if __name__ == "__main__":
    unittest.main()
