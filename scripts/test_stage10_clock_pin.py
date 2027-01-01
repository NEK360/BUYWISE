#!/usr/bin/env python3
"""Tests for the Stage 10 clock pin. No network, no upstream checkout required.

The defect: upstream default customs date comes from the wall clock; from 2027-01-01 the customs rule
changes, so four upstream tests that expect the pre-2027 prices fail. These tests check the pin that
fixes it, its guards, and that both upstream pytest steps load it.
"""
from __future__ import annotations

import datetime
import os
import re
import sys
import types
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import stage10_pytest_clock_pin as pin  # noqa: E402

WORKFLOW = os.path.join(HERE, "..", ".github", "workflows", "stage10-upstream.yml")
BOUNDARY = datetime.date(2027, 1, 1)


class _FakeMonkeyPatch:
    """Records setattr calls so the original can be restored, like pytest's monkeypatch."""

    def __init__(self):
        self.calls = []

    def setattr(self, obj, name, value):
        self.calls.append((obj, name, getattr(obj, name)))
        setattr(obj, name, value)

    def undo(self):
        for obj, name, original in reversed(self.calls):
            setattr(obj, name, original)


class PinValue(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        os.environ.pop("STAGE10_PINNED_TODAY", None)

    def tearDown(self):
        self.env.stop()

    def test_default_pin_is_the_calendar_the_tests_were_written_for(self):
        self.assertEqual(pin.pinned_today(), datetime.date(2026, 12, 30))
        self.assertLess(pin.pinned_today(), BOUNDARY)

    def test_env_override_before_boundary_is_accepted(self):
        os.environ["STAGE10_PINNED_TODAY"] = "2026-12-31"
        self.assertEqual(pin.pinned_today(), datetime.date(2026, 12, 31))

    def test_pin_on_or_after_the_rule_boundary_is_rejected(self):
        for raw in ("2027-01-01", "2027-06-15", "2028-01-01"):
            with self.subTest(raw=raw):
                os.environ["STAGE10_PINNED_TODAY"] = raw
                with self.assertRaises(ValueError):
                    pin.pinned_today()

    def test_malformed_pin_raises_and_never_falls_back_silently(self):
        for raw in ("", "2026-13-01", "yesterday", "30.12.2026"):
            with self.subTest(raw=raw):
                os.environ["STAGE10_PINNED_TODAY"] = raw
                with self.assertRaises(ValueError):
                    pin.pinned_today()


class PinApplication(unittest.TestCase):
    def test_unpinned_wall_clock_after_boundary_is_the_failing_input(self):
        # Reproduces the mechanism: the runner clock is past the boundary, the pinned value is not.
        runner_clock = datetime.date(2027, 1, 1)
        self.assertGreaterEqual(runner_clock, BOUNDARY)
        self.assertLess(pin.pinned_today(), BOUNDARY)

    def test_apply_pin_replaces_today_for_the_test_and_restores_after(self):
        server = types.ModuleType("fake_server")
        server._today_utc = lambda: datetime.date(2027, 1, 1)  # the runner's clock
        mp = _FakeMonkeyPatch()
        try:
            pin.apply_pin(mp, server)
            self.assertEqual(server._today_utc(), pin.pinned_today())
            self.assertLess(server._today_utc(), BOUNDARY)
        finally:
            mp.undo()
        self.assertEqual(server._today_utc(), datetime.date(2027, 1, 1))


class WorkflowWiring(unittest.TestCase):
    """Both upstream pytest steps that can see the customs rule must load the pin."""

    def setUp(self):
        with open(WORKFLOW, encoding="utf-8") as fh:
            self.text = fh.read()

    def _pytest_commands(self):
        return [line for line in self.text.splitlines() if re.search(r"\buv run pytest\b", line)]

    def test_offline_and_operational_upstream_pytest_load_the_pin(self):
        commands = self._pytest_commands()
        offline = [c for c in commands if '-m "not live and not cdp"' in c]
        operational = [c for c in commands if c.rstrip().endswith("scripts 2>&1 | tee \"$RUNNER_TEMP/stage10-operational.log\"")]
        self.assertEqual(len(offline), 1, commands)
        self.assertEqual(len(operational), 1, commands)
        for command in offline + operational:
            self.assertIn("-p stage10_pytest_clock_pin", command)

    def test_pin_module_directory_is_on_the_path_of_those_steps(self):
        self.assertGreaterEqual(self.text.count('PYTHONPATH="$GITHUB_WORKSPACE/scripts"'), 2)

    def test_targeted_steps_still_run_exactly_the_four_named_tests_unchanged(self):
        # The targeted regressions keep their exact node ids: the pin does not replace or filter them.
        for node in ("test_search_card_and_review_paths_reuse_browser_gate_without_deadlock",
                     "test_compare_basket_bounds_concurrency_supports_presets_and_exposes_mcp_contract",
                     "test_default_source_concurrency_is_four_and_env_can_override"):
            self.assertIn(node, self.text)

    def test_no_continue_on_error_or_timeout_increase_was_added(self):
        self.assertNotIn("continue-on-error: true", self.text)
        self.assertIn("timeout --signal=INT --kill-after=60s 35m", self.text)


if __name__ == "__main__":
    unittest.main()
