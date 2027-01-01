"""Pytest plugin for the Stage 10 upstream runs: pin the calendar the upstream tests were written for.

Root cause (proven): upstream compare_connector takes the default customs date from the wall clock
(server._today_utc). From 2027-01-01 the RF customs rule switches from the pre-2027 EAEU duty to 22% VAT.
Four upstream tests expect the pre-2027 prices but do not pin the date, so on any runner whose UTC clock
is in 2027 they see the 2027 rule (for example 39990 RUB becomes 48787.8 RUB, exactly x1.22).
Sibling upstream tests already pin the same function with monkeypatch; these four do not.

This plugin applies that same pin to the whole run. It changes no expectation, no production code and no
upstream file. Tests that pass an explicit as_of date (including the 2027 rule tests) are unaffected.
The pin must stay before the 2027 rule boundary: a later date is rejected, so it cannot silently change
which customs rule a test expects.

Load with:  PYTHONPATH=<this directory> pytest -p stage10_pytest_clock_pin ...
"""
from __future__ import annotations

import datetime
import importlib
import os

try:  # pytest is always present when this file is loaded with `pytest -p`; the pure helpers work without it
    import pytest
except ImportError:  # pragma: no cover - only for importing the helpers outside pytest
    pytest = None

RULE_BOUNDARY = datetime.date(2027, 1, 1)
DEFAULT_PINNED_TODAY = "2026-12-30"


def pinned_today() -> datetime.date:
    """The pinned date. Read from STAGE10_PINNED_TODAY when set; invalid or post-boundary values raise."""
    raw = os.environ.get("STAGE10_PINNED_TODAY", DEFAULT_PINNED_TODAY)
    value = datetime.date.fromisoformat(raw)  # ValueError on malformed input, never a silent fallback
    if value >= RULE_BOUNDARY:
        raise ValueError(f"STAGE10_PINNED_TODAY={raw} is not before the 2027 customs rule boundary")
    return value


def apply_pin(monkeypatch, server_module) -> None:
    """Make the module's default 'today' return the pinned date until the test ends."""
    monkeypatch.setattr(server_module, "_today_utc", pinned_today)


if pytest is not None:

    @pytest.fixture(autouse=True)
    def _stage10_pin_customs_today(monkeypatch):
        # Not guarded: if compare_connector cannot be imported the run must fail loudly, not run unpinned.
        server = importlib.import_module("compare_connector.server")
        apply_pin(monkeypatch, server)
        yield
