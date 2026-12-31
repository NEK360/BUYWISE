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


def _startup_log(pid, server_pid="same", extra=""):
    server = pid if server_pid == "same" else server_pid
    lines = [
        "buywise-backend: starting",
        f"buywise-backend: MCP process PID is {pid}",
        "INFO:     Started server process [%s]" % server if server is not None else "",
        "buywise-backend: MCP HTTP listener is ready on 127.0.0.1:8000",
        extra,
    ]
    return "\n".join(line for line in lines if line) + "\n"


def _full_probe(pid, value, override=False, alive=True, readable=True, error=None):
    return {
        "pid": pid, "alive": alive, "environ_readable": readable, "error": error,
        "override_in_mcp_env": override,
        "values": [] if value is None else [value],
        "mcp_process_count": 1, "pids": [pid],
    }


EVENT_LINE = '{"event": "compare.source_concurrency_configured", "max_concurrent_sources": %d}'


class RuntimeProcessDiscoveryTests(unittest.TestCase):
    SECRET = "-".join(["synthetic", "runtime", "secret", "0005"])  # assembled at runtime, not real

    def test_baseline_startup_format_yields_pid(self):
        check = diag.check_mcp_pid(_startup_log(4321))
        self.assertTrue(check["ok"])
        self.assertEqual(check["pid"], 4321)

    def test_optimized_startup_format_yields_pid_with_event_line(self):
        check = diag.check_mcp_pid(_startup_log(77, extra=EVENT_LINE % 4))
        self.assertTrue(check["ok"])
        self.assertEqual(check["pid"], 77)

    def test_pid_matches_started_server_process(self):
        check = diag.check_mcp_pid(_startup_log(9))
        self.assertTrue(check["server_log_present"])
        self.assertEqual(check["server_pids"], [9])

    def test_missing_pid_fails_closed(self):
        check = diag.check_mcp_pid("boot only\nINFO:     Started server process [5]\n")
        self.assertFalse(check["ok"])
        self.assertIsNone(check["pid"])
        self.assertIn("mcp_pid_not_found", check["error_codes"])

    def test_mismatched_server_pid_fails(self):
        check = diag.check_mcp_pid(_startup_log(12, server_pid=13))
        self.assertFalse(check["ok"])
        self.assertIn("mcp_pid_mismatch", check["error_codes"])

    def test_ambiguous_pids_fail(self):
        log = "MCP process PID is 3\nMCP process PID is 4\n"
        check = diag.check_mcp_pid(log)
        self.assertFalse(check["ok"])
        self.assertIn("mcp_pid_ambiguous", check["error_codes"])

    def test_absent_server_line_is_recorded_not_failure(self):
        check = diag.check_mcp_pid(_startup_log(21, server_pid=None))
        self.assertTrue(check["ok"])
        self.assertFalse(check["server_log_present"])

    def test_dead_process_fails(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5),
                                       _full_probe(5, 16, alive=False, error="mcp_process_not_alive"), None)
        self.assertFalse(v["ok"])
        self.assertIn("mcp_process_not_alive", v["error_codes"])

    def test_inaccessible_environ_fails(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5),
                                       _full_probe(5, None, override=None, readable=False,
                                                   error="mcp_environ_unreadable"), None)
        self.assertFalse(v["ok"])
        self.assertIn("mcp_environ_unreadable", v["error_codes"])

    def test_probe_target_that_is_not_python_fails(self):
        probe = _full_probe(5, 16)
        probe.update({"error": "mcp_process_not_python", "exe": "sh"})
        v = diag.verify_native_runtime("baseline", _startup_log(5), probe, None)
        self.assertFalse(v["ok"])
        self.assertIn("mcp_process_not_python", v["error_codes"])

    def test_environ_unreadable_is_reported_as_code_not_as_unknown_pass(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5),
                                       _full_probe(5, None, override=None, readable=False,
                                                   error="mcp_environ_unreadable"), None)
        self.assertFalse(v["ok"])
        self.assertIn("mcp_environ_unreadable", v["error_codes"])
        self.assertIsNone(v["runtime_concurrency"]["observed"])

    def test_missing_pid_in_probe_fails(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5),
                                       {"pid": None, "alive": False, "environ_readable": False,
                                        "error": "mcp_pid_not_provided", "override_in_mcp_env": None,
                                        "values": []}, None)
        self.assertFalse(v["ok"])
        self.assertIn("mcp_pid_not_provided", v["error_codes"])

    def test_probe_pid_must_equal_startup_pid(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(6, 16), None)
        self.assertFalse(v["ok"])
        self.assertIn("mcp_pid_mismatch", v["error_codes"])

    def test_environment_without_override_passes_baseline_16(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(5, 16, override=False), None)
        self.assertTrue(v["ok"], v["reasons"])
        self.assertTrue(v["override_absent"])
        self.assertEqual(v["runtime_concurrency"], {"status": "PASS", "observed": 16, "expected": 16})

    def test_environment_with_override_fails(self):
        v = diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(5, 16, override=True), None)
        self.assertFalse(v["ok"])
        self.assertIn("override_present_or_unknown", v["error_codes"])
        self.assertFalse(v["override_absent"])

    def test_optimized_4_with_event_passes(self):
        v = diag.verify_native_runtime("optimized", _startup_log(8), _full_probe(8, 4), 4)
        self.assertTrue(v["ok"], v["reasons"])
        self.assertEqual(v["event"], {"required": True, "value": 4, "status": "PASS"})

    def test_wrong_or_missing_runtime_value_fails(self):
        self.assertFalse(diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(5, 4), None)["ok"])
        self.assertFalse(diag.verify_native_runtime("optimized", _startup_log(5), _full_probe(5, 16), 4)["ok"])
        v = diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(5, None, error="concurrency_evaluation_failed"), None)
        self.assertFalse(v["ok"])
        self.assertIn("concurrency_evaluation_failed", v["error_codes"])

    def test_optimized_event_missing_or_wrong_fails(self):
        missing = diag.verify_native_runtime("optimized", _startup_log(8), _full_probe(8, 4), None)
        self.assertFalse(missing["ok"])
        self.assertIn("runtime_event_missing", missing["error_codes"])
        self.assertEqual(missing["event"]["status"], "FAIL")
        wrong = diag.verify_native_runtime("optimized", _startup_log(8), _full_probe(8, 4), 16)
        self.assertFalse(wrong["ok"])
        self.assertIn("runtime_event_mismatch", wrong["error_codes"])

    def test_baseline_needs_no_event_but_wrong_event_fails(self):
        self.assertTrue(diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(5, 16), None)["ok"])
        bad = diag.verify_native_runtime("baseline", _startup_log(5), _full_probe(5, 16), 4)
        self.assertFalse(bad["ok"])
        self.assertIn("runtime_event_mismatch", bad["error_codes"])

    def test_verdict_never_contains_secret_or_environment_values(self):
        noisy = _startup_log(5, extra=f"token={self.SECRET}")
        v = diag.verify_native_runtime("baseline", noisy, _full_probe(5, 16), None)
        self.assertNotIn(self.SECRET, json.dumps(v))

    def test_sub_statuses_are_separate_from_measurement_fields(self):
        v = diag.verify_native_runtime("optimized", _startup_log(8), _full_probe(8, 4), 4)
        self.assertEqual(set(v), {"ok", "variant", "error_codes", "reasons", "pid",
                                  "runtime_concurrency", "override_absent", "event"})
        self.assertNotIn("comparison_valid", v)

    def test_cli_verify_runtime_exit_codes(self):
        with tempfile.TemporaryDirectory() as tmp:
            startup = Path(tmp, "s.log"); startup.write_text(_startup_log(5))
            cont = Path(tmp, "c.log"); cont.write_text("")
            probe = Path(tmp, "p.log"); probe.write_text("NATIVE_RUNTIME_PROBE " + json.dumps(_full_probe(5, 16)) + "\n")
            out = Path(tmp, "v.json")
            ok = subprocess.run([sys.executable, str(SCRIPT), "verify-runtime", "--variant", "baseline",
                                 "--startup-log", str(startup), "--container-log", str(cont),
                                 "--probe-log", str(probe), "--out", str(out)], capture_output=True, text=True)
            self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
            self.assertTrue(json.loads(out.read_text())["ok"])
            probe.write_text("NATIVE_RUNTIME_PROBE " + json.dumps(_full_probe(5, 4, override=True)) + "\n")
            bad = subprocess.run([sys.executable, str(SCRIPT), "verify-runtime", "--variant", "baseline",
                                  "--startup-log", str(startup), "--container-log", str(cont),
                                  "--probe-log", str(probe), "--out", str(out)], capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1)
            self.assertIn("NATIVE_RUNTIME_FAIL", bad.stdout)

    def test_cli_mcp_pid_fails_without_pid_and_prints_pid_with_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp, "s.log")
            log.write_text("nothing here\n")
            none = subprocess.run([sys.executable, str(SCRIPT), "mcp-pid", "--startup-log", str(log)],
                                  capture_output=True, text=True)
            self.assertEqual(none.returncode, 1)
            self.assertEqual(none.stdout.strip(), "")
            log.write_text(_startup_log(31))
            got = subprocess.run([sys.executable, str(SCRIPT), "mcp-pid", "--startup-log", str(log)],
                                 capture_output=True, text=True)
            self.assertEqual(got.returncode, 0)
            self.assertEqual(got.stdout.strip(), "31")

    def test_preflight_summary_requires_both_verdicts_and_clean_shutdown(self):
        with tempfile.TemporaryDirectory() as tmp:
            def write(variant, verdict, state):
                Path(tmp, f"{variant}-1-runtime-verification.json").write_text(json.dumps(verdict))
                Path(tmp, f"{variant}-1-preflight-state.json").write_text(json.dumps(state))
                Path(tmp, f"{variant}-1-renderer-limit.txt").write_text("configured=2\neffective=2\n")
            clean = {"status": "exited", "exit_code": 143, "oom_killed": False, "restart_count": 0}
            ok_verdict = {"ok": True, "error_codes": [], "pid": {"probe_pid": 5}, "runtime_concurrency": {"observed": 16}, "override_absent": True, "event": {"value": None}}
            write("baseline", ok_verdict, clean)
            write("optimized", dict(ok_verdict, runtime_concurrency={"observed": 4}), clean)
            self.assertTrue(diag.preflight_summary(tmp)["ok"])
            write("optimized", dict(ok_verdict), dict(clean, oom_killed=True))
            self.assertFalse(diag.preflight_summary(tmp)["ok"])
            Path(tmp, "baseline-1-runtime-verification.json").unlink()
            self.assertFalse(diag.preflight_summary(tmp)["ok"])


class PreflightRendererLimit(unittest.TestCase):
    """D4: preflight reads configured and effective renderer limits; both must be 2. Synthetic inputs."""

    CLEAN = {"status": "exited", "exit_code": 143, "oom_killed": False, "restart_count": 0}
    OK = {"ok": True, "error_codes": []}

    def _dir(self, renderer_text=None, skip_renderer=False):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for variant in ("baseline", "optimized"):
            Path(tmp.name, f"{variant}-1-runtime-verification.json").write_text(json.dumps(self.OK))
            Path(tmp.name, f"{variant}-1-preflight-state.json").write_text(json.dumps(self.CLEAN))
            if skip_renderer:
                continue
            text = renderer_text if isinstance(renderer_text, str) else "configured=2\neffective=2\n"
            Path(tmp.name, f"{variant}-1-renderer-limit.txt").write_text(text)
        return tmp.name

    def test_configured_and_effective_2_both_variants_pass(self):
        out = diag.preflight_summary(self._dir())
        self.assertTrue(out["ok"])
        self.assertEqual(out["renderer_limit_status"], "PASS")
        for variant in ("baseline", "optimized"):
            self.assertEqual(out["variants"][variant]["renderer_limit"]["status"], "PASS")

    def test_configured_1_effective_2_is_fail_not_ok(self):
        out = diag.preflight_summary(self._dir("configured=1\neffective=2\n"))
        self.assertFalse(out["ok"])
        self.assertEqual(out["renderer_limit_status"], "FAIL")

    def test_configured_2_effective_1_is_fail(self):
        out = diag.preflight_summary(self._dir("configured=2\neffective=1\n"))
        self.assertFalse(out["ok"])
        self.assertEqual(out["renderer_limit_status"], "FAIL")

    def test_unknown_effective_value_is_inconclusive(self):
        out = diag.preflight_summary(self._dir("configured=2\neffective=\n"))
        self.assertFalse(out["ok"])
        self.assertEqual(out["renderer_limit_status"], "INCONCLUSIVE")

    def test_missing_renderer_file_is_inconclusive(self):
        out = diag.preflight_summary(self._dir(skip_renderer=True))
        self.assertFalse(out["ok"])
        self.assertEqual(out["renderer_limit_status"], "INCONCLUSIVE")
        self.assertEqual(out["variants"]["baseline"]["renderer_limit"]["reason"], "renderer-limit.txt missing")

    def test_corrupt_renderer_file_is_inconclusive(self):
        out = diag.preflight_summary(self._dir("configured=two\n"))
        self.assertFalse(out["ok"])
        self.assertEqual(out["renderer_limit_status"], "INCONCLUSIVE")

    def test_no_six_replica_requirement(self):
        # Preflight only needs replicate 1 of each variant.
        out = diag.preflight_summary(self._dir())
        self.assertTrue(out["ok"])


class HarnessRuntimeProbeStaticTests(unittest.TestCase):
    HARNESS = Path(__file__).resolve().parent / "browser-worker-memory-comparison.sh"

    def setUp(self):
        self.text = self.HARNESS.read_text(encoding="utf-8")

    def test_probe_is_pid_based_not_cmdline_substring(self):
        self.assertIn("EXPECT_MCP_PID", self.text)
        self.assertNotIn('"compare-mcp" not in cmd', self.text)
        self.assertNotIn("if \"compare-mcp\" not in cmd", self.text)

    def test_probe_never_prints_environment_values(self):
        block = self.text[self.text.index("EXPECT_MCP_PID=\"$mcp_pid\""):]
        block = block[:block.index("\nPY\n")]
        self.assertNotIn("print(env", block)
        self.assertNotIn("print(raw", block)
        self.assertNotIn("print(os.environ", block)

    def test_full_run_uses_strict_verifier(self):
        self.assertIn("verify-runtime", self.text)
        self.assertNotIn("verify-native --variant", self.text)

    def test_preflight_branch_exits_before_workload(self):
        pre = self.text.index('if [ "$PREFLIGHT_ONLY" = "true" ]; then\n    # Preflight')
        workload = self.text.index('    -e BENCHMARK_SOURCES="$SOURCES"')
        self.assertLess(pre, workload)

    def test_preflight_requires_native_mode(self):
        self.assertIn('PREFLIGHT_ONLY requires BENCHMARK_MODE=native_default', self.text)


if __name__ == "__main__":
    unittest.main()
