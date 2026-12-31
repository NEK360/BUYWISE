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


if __name__ == "__main__":
    unittest.main()
