#!/usr/bin/env python3
"""Apply reproducible memory/concurrency improvements to the pinned upstream tree.

The upstream source is fetched by immutable commit in Dockerfile.backend. These
exact-one-anchor edits are applied identically by the Docker build and Stage 10
CI, so the upstream submodule working tree is never modified or left dirty.
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(".preview-mcp").resolve()


def replace_once(path: str, old: str, new: str) -> None:
    target = ROOT / path
    content = target.read_text(encoding="utf-8")
    count = content.count(old)
    if count != 1:
        raise SystemExit(f"{path}: expected exactly one patch anchor, found {count}")
    target.write_text(content.replace(old, new, 1), encoding="utf-8")


def replace_function(path: str, start: str, end: str, replacement: str) -> None:
    target = ROOT / path
    content = target.read_text(encoding="utf-8")
    a = content.find(start)
    if a < 0:
        raise SystemExit(f"{path}: start anchor not found: {start}")
    b = content.find(end, a + len(start))
    if b < 0:
        raise SystemExit(f"{path}: end anchor not found: {end}")
    if content.find(start, a + len(start)) >= 0:
        raise SystemExit(f"{path}: start anchor is not unique: {start}")
    target.write_text(content[:a] + replacement + content[b:], encoding="utf-8")


# 1) Keep one global source budget, but acquire a separate single-page browser
# gate before the global semaphore. Browser waiters must not starve HTTP sources.
isolation = "packages/compare-connector/src/compare_connector/isolation.py"
replace_once(
    isolation,
    "_DEFAULT_SOURCE_CONCURRENCY = 16",
    "_DEFAULT_SOURCE_CONCURRENCY = 4",
)
replace_once(
    isolation,
    "import time\nimport weakref\nfrom collections.abc import Awaitable, Callable, Sequence\n",
    "import time\nimport weakref\nfrom contextlib import asynccontextmanager\nfrom collections.abc import Awaitable, Callable, Sequence\n",
)
replace_once(
    isolation,
    '    "run_isolated_source",\n',
    '    "run_isolated_source",\n    "source_concurrency_limit",\n    "source_slot",\n',
)
replace_once(
    isolation,
    "\ndef parse_optional_timeout(",
    '''

_BROWSER_SOURCE_LIMITERS: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = weakref.WeakKeyDictionary()


def _browser_source_limiter() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    limiter = _BROWSER_SOURCE_LIMITERS.get(loop)
    if limiter is None:
        limiter = asyncio.Semaphore(1)
        _BROWSER_SOURCE_LIMITERS[loop] = limiter
    return limiter


def _source_uses_browser(source_name: str) -> bool:
    # WB's DOM fallback is dynamic; other browser-capable tiers are registry facts.
    if source_name == "wildberries":
        return source_route(source_name) in {"dom", "api_then_dom"}
    return source_route(source_name) in {"cdp", "http_then_cdp", "graphql_then_cdp"}


@asynccontextmanager
async def source_slot(source_name: str | None = None):
    """Acquire the one-page Chrome gate first, then the global source budget.

    The visible Chrome page is serialized by CHROME_SINGLE_BROWSER_SESSION.
    Waiting browser jobs must not reserve global slots while waiting for it.
    """
    if source_name is not None and _source_uses_browser(source_name):
        async with _browser_source_limiter():
            async with _source_limiter():
                yield
    else:
        async with _source_limiter():
            yield


def source_concurrency_limit() -> int:
    """Return the configured source ceiling for read-only diagnostics."""
    return _configured_source_concurrency()


def parse_optional_timeout(''',
)

replace_once(
    isolation,
    "from mcp_core.sources import BY_NAME, FOREIGN_CURRENCY_SOURCES",
    "from mcp_core.sources import BY_NAME, FOREIGN_CURRENCY_SOURCES, source_route",
)

replace_once(
    isolation,
    '''    if limiter is None:
        limiter = asyncio.Semaphore(_configured_source_concurrency())
        _SOURCE_LIMITERS[loop] = limiter''',
    '''    if limiter is None:
        configured = _configured_source_concurrency()
        limiter = asyncio.Semaphore(configured)
        _SOURCE_LIMITERS[loop] = limiter
        log_event("compare.source_concurrency_configured", max_concurrent_sources=configured)''',
)

replace_once(
    isolation,
    '''    async def _invoke(source_name: str) -> tuple[SourceOutcome, list[MarketOffer]]:
        async with _source_limiter():
            return await runner(source_name)''',
    '''    async def _invoke(source_name: str) -> tuple[SourceOutcome, list[MarketOffer]]:
        async with source_slot(source_name):
            return await runner(source_name)''',
)

# 2) Replace eager import of all selected source modules with a thread-safe,
# one-shot mapping. Metadata and selection remain immediately enumerable;
# modules load only when an adapter or card operation indexes/gets that source.
server = "packages/compare-connector/src/compare_connector/server.py"
replace_once(
    server,
    "import sys\nfrom collections import OrderedDict\nfrom collections.abc import Iterable\n",
    "import sys\nfrom collections import OrderedDict\nfrom collections.abc import Iterable\n",
)
replace_once(
    server,
    "import datetime\nimport importlib\nimport json",
    "import datetime\nimport json",
)
replace_once(
    server,
    "from compare_connector.isolation import gather_sources, parse_optional_timeout, run_isolated_source",
    "from compare_connector.isolation import gather_sources, parse_optional_timeout, run_isolated_source, source_slot\nfrom compare_connector.source_registry import LazySourceRegistry",
)
replace_function(
    server,
    "def _available_sources() -> dict[str, Any]:",
    "\ndef _require_selected(",
    '''def _available_sources() -> LazySourceRegistry:
    chosen = selected()
    return LazySourceRegistry(n for n in COMPARE_SOURCES if chosen is None or n in chosen)

''',
)

registry_module = ROOT / "packages/compare-connector/src/compare_connector/source_registry.py"
registry_module.write_text(
    "from __future__ import annotations\n\nimport importlib\nimport threading\nfrom collections.abc import Iterable, Iterator, MutableMapping\nfrom typing import Any\n\nfrom mcp_core.logging import log_event\nfrom mcp_core.sources import BY_NAME\n\n\nclass LazySourceRegistry(MutableMapping[str, Any]):\n    \"\"\"Thread-safe, dict-compatible lazy source module registry.\"\"\"\n\n    def __init__(self, names: Iterable[str] | dict[str, str]) -> None:\n        self._module_paths = dict(names) if isinstance(names, dict) else {name: BY_NAME[name].module for name in names}\n        self._loaded: dict[str, Any] = {}\n        self._failed: dict[str, str] = {}\n        self._lock = threading.RLock()\n\n    def __getitem__(self, name: str) -> Any:\n        if not isinstance(name, str):\n            raise KeyError(name)\n        with self._lock:\n            if name in self._loaded:\n                return self._loaded[name]\n            module_path = self._module_paths.get(name)\n            if module_path is None:\n                raise KeyError(name)\n            failure = self._failed.get(name)\n            if failure is not None:\n                raise ImportError(f\"source {name!r} previously failed to load: {failure}\")\n            spec = BY_NAME.get(name)\n            if spec is None or spec.module != module_path:\n                raise ImportError(f\"source {name!r} is not backed by the authoritative source registry\")\n            try:\n                module = importlib.import_module(BY_NAME[name].module)\n            except Exception as exc:\n                detail = type(exc).__name__\n                self._failed[name] = detail\n                log_event(\"compare.source_unavailable\", source=name, error=detail)\n                raise\n            self._loaded[name] = module\n            return module\n\n    def __setitem__(self, name: str, value: Any) -> None:\n        if not isinstance(name, str):\n            raise TypeError(\"source registry keys must be strings\")\n        with self._lock:\n            self._module_paths.setdefault(name, \"\")\n            self._failed.pop(name, None)\n            self._loaded[name] = value\n\n    def __delitem__(self, name: str) -> None:\n        with self._lock:\n            if name not in self._module_paths:\n                raise KeyError(name)\n            self._module_paths.pop(name, None)\n            self._loaded.pop(name, None)\n            self._failed.pop(name, None)\n\n    def __contains__(self, name: object) -> bool:\n        if not isinstance(name, str):\n            return False\n        with self._lock:\n            return name in self._module_paths and name not in self._failed\n\n    def __iter__(self) -> Iterator[str]:\n        with self._lock:\n            names = tuple(name for name in self._module_paths if name not in self._failed)\n        return iter(names)\n\n    def __len__(self) -> int:\n        with self._lock:\n            return len(self._module_paths) - len(self._failed)\n\n    def get(self, name: str, default: Any = None) -> Any:\n        if not isinstance(name, str) or name not in self._module_paths:\n            return default\n        try:\n            return self[name]\n        except Exception:\n            return default\n\n    @property\n    def loaded_names(self) -> frozenset[str]:\n        with self._lock:\n            return frozenset(self._loaded)\n",
    encoding="utf-8",
)

source_selection_tests = "packages/compare-connector/tests/test_source_selection.py"
replace_once(
    source_selection_tests,
    '''    async with Client(compare.mcp) as client:
        report = (await client.call_tool("compare_sources", {})).data
    assert set(report["searchable"]) == ALLOWED
    assert set(imported) == ALLOWED''',
    '''    async with Client(compare.mcp) as client:
        report = (await client.call_tool("compare_sources", {})).data
        assert set(report["searchable"]) == ALLOWED
        assert imported == []

        result = (
            await client.call_tool(
                "compare_prices",
                {"query": "realme P4 8/256", "per_source_limit": 3},
            )
        ).structured_content
        assert set(result["sources_queried"]) == ALLOWED
        assert set(imported) == ALLOWED''',
)

decision_server = "packages/compare-connector/src/compare_connector/decision_server.py"
replace_once(
    decision_server,
    '''        if name == "wildberries":
            # wb_card exposes the SKU, not the root ID indexing the shared feedback pool.
            root = await module.wb_root_info(nm_id=int(numeric_id))
            imt_id = root.model_dump(mode="json")["imt_id"] if hasattr(root, "model_dump") else root["imt_id"]
            if type(imt_id) is not int or imt_id <= 0:
                raise ParserDriftError("wb_root_info did not return a positive imt_id", provider="wb")
            result = await tool(imt_id=imt_id, limit=_REVIEW_LIMIT)
        else:
            result = await tool(sku_or_path=product_id_or_url, limit=_REVIEW_LIMIT)''',
    '''        async with compare.source_slot(name):
            if name == "wildberries":
                # wb_card exposes the SKU, not the root ID indexing the shared feedback pool.
                root = await module.wb_root_info(nm_id=int(numeric_id))
                imt_id = root.model_dump(mode="json")["imt_id"] if hasattr(root, "model_dump") else root["imt_id"]
                if type(imt_id) is not int or imt_id <= 0:
                    raise ParserDriftError("wb_root_info did not return a positive imt_id", provider="wb")
                result = await tool(imt_id=imt_id, limit=_REVIEW_LIMIT)
            else:
                result = await tool(sku_or_path=product_id_or_url, limit=_REVIEW_LIMIT)''',
)

# compare_verify_offer and decision_inspect call this function directly. Route
# their native card read through the same semaphore used by search fan-out.
replace_once(
    server,
    "async def _call_card_tool(name: str, product_id_or_url: str, *, include_reviews: bool = False) -> tuple[Any, str]:",
    """async def _call_card_tool(name: str, product_id_or_url: str, *, include_reviews: bool = False) -> tuple[Any, str]:
    async with source_slot(name): return await _call_card_tool_unlimited(name, product_id_or_url, include_reviews=include_reviews)


async def _call_card_tool_unlimited(name: str, product_id_or_url: str, *, include_reviews: bool = False) -> tuple[Any, str]:""",
)

# The upstream basket test used DNS as its concurrency probe, but DNS is a
# real single-page CDP source. Probe the HTTP-only Regard adapter instead so the
# test continues to verify basket-item fan-out without contradicting Chrome's
# one-page serialization contract.
basket_tests = "packages/compare-connector/tests/test_basket.py"
replace_once(
    basket_tests,
    '''    in_flight = 0
    max_in_flight = 0
    batch_full = asyncio.Event()
    release = asyncio.Event()

    async def fake_dns(query: str, limit: int) -> list[MarketOffer]:
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        try:
            if in_flight == 2:
                batch_full.set()
                release.set()
            elif not release.is_set():
                await asyncio.wait_for(release.wait(), timeout=2.0)
            return [MarketOffer(source="dns", product_id=f"d-{query}", title=query, price_rub=1000.0)]
        finally:
            in_flight -= 1

    async def fake_regard(query: str, limit: int) -> list[MarketOffer]:
        return [MarketOffer(source="regard", product_id=f"r-{query}", title=query, price_rub=900.0)]''',
    '''    in_flight = 0
    max_in_flight = 0
    batch_full = asyncio.Event()
    release = asyncio.Event()

    async def fake_dns(query: str, limit: int) -> list[MarketOffer]:
        # DNS is CDP-only and is intentionally serialized by the one-page Chrome gate.
        return [MarketOffer(source="dns", product_id=f"d-{query}", title=query, price_rub=1000.0)]

    async def fake_regard(query: str, limit: int) -> list[MarketOffer]:
        # Regard is HTTP-only: use it to assert basket-item fan-out is still 2
        # while the browser-backed DNS source remains single-session.
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        try:
            if in_flight == 2:
                batch_full.set()
                release.set()
            elif not release.is_set():
                await asyncio.wait_for(release.wait(), timeout=2.0)
            return [MarketOffer(source="regard", product_id=f"r-{query}", title=query, price_rub=900.0)]
        finally:
            in_flight -= 1''',
)

# DNS is CDP-only and is intentionally serialized behind the one visible Chrome
# page. The basket test must measure item fan-out on the anonymous HTTP adapter.
basket_test = "packages/compare-connector/tests/test_basket.py"
replace_once(
    basket_test,
    """    in_flight = 0
    max_in_flight = 0
    batch_full = asyncio.Event()
    release = asyncio.Event()

    async def fake_dns(query: str, limit: int) -> list[MarketOffer]:
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        try:
            if in_flight == 2:
                batch_full.set()
                release.set()
            elif not release.is_set():
                await asyncio.wait_for(release.wait(), timeout=2.0)
            return [MarketOffer(source="dns", product_id=f"d-{query}", title=query, price_rub=1000.0)]
        finally:
            in_flight -= 1

    async def fake_regard(query: str, limit: int) -> list[MarketOffer]:
        return [MarketOffer(source="regard", product_id=f"r-{query}", title=query, price_rub=900.0)]
""",
    """    in_flight = 0
    max_in_flight = 0
    batch_full = asyncio.Event()
    release = asyncio.Event()

    # DNS is requires_cdp=True and remains single-page serialized. Regard is
    # anonymous_http, so it correctly measures concurrent basket item work.
    async def fake_dns(query: str, limit: int) -> list[MarketOffer]:
        return [MarketOffer(source="dns", product_id=f"d-{query}", title=query, price_rub=1000.0)]

    async def fake_regard(query: str, limit: int) -> list[MarketOffer]:
        nonlocal in_flight, max_in_flight
        in_flight += 1
        max_in_flight = max(max_in_flight, in_flight)
        try:
            if in_flight == 2:
                batch_full.set()
                release.set()
            elif not release.is_set():
                await asyncio.wait_for(release.wait(), timeout=2.0)
            return [MarketOffer(source="regard", product_id=f"r-{query}", title=query, price_rub=900.0)]
        finally:
            in_flight -= 1
""",
)
# Focused offline regressions: all 49 text-search sources remain discoverable,
# imports are lazy and one-shot, failures are isolated, and all source-operation
# paths share the 4/6/8 concurrency ceiling including cancellation cleanup.
tests = ROOT / "packages/compare-connector/tests/test_buywise_memory_optimizations.py"
tests.write_text(
    '''from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from compare_connector import decision_server, isolation, server, source_registry
from mcp_core.source_selection import ENV_VAR
from mcp_core.sources import BY_NAME, COMPARE_SOURCES


def _text_search_names() -> tuple[str, ...]:
    return tuple(name for name in COMPARE_SOURCES if BY_NAME[name].text_search)


def test_default_source_concurrency_is_four_and_env_can_override(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BUYWISE_MAX_CONCURRENT_SOURCES", raising=False)
    assert isolation.source_concurrency_limit() == 4
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "8")
    assert isolation.source_concurrency_limit() == 8


def test_browser_source_classification_uses_declared_access_and_wb_route(monkeypatch: pytest.MonkeyPatch) -> None:
    assert isolation._source_uses_browser("avito")
    assert isolation._source_uses_browser("dns")
    assert isolation._source_uses_browser("ozon")
    assert isolation._source_uses_browser("lamoda")
    assert isolation._source_uses_browser("dns")
    assert not isolation._source_uses_browser("yandex_market")
    assert not isolation._source_uses_browser("regard")
    assert not isolation._source_uses_browser("compday")

    monkeypatch.setenv("WB_TRANSPORT", "api")
    monkeypatch.setenv("WB_DOM_FALLBACK", "1")
    assert isolation._source_uses_browser("wildberries")
    monkeypatch.setenv("WB_DOM_FALLBACK", "0")
    assert not isolation._source_uses_browser("wildberries")


@pytest.mark.asyncio
async def test_browser_waiters_do_not_reserve_global_slots_or_starve_http_sources(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "2")
    monkeypatch.delenv("WB_TRANSPORT", raising=False)
    monkeypatch.delenv("WB_DOM_FALLBACK", raising=False)
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    browser_first_entered = asyncio.Event()
    browser_second_entered = asyncio.Event()
    http_entered = asyncio.Event()
    release_browser_first = asyncio.Event()
    release_browser_second = asyncio.Event()
    release_http = asyncio.Event()

    async def browser_operation(name: str, entered: asyncio.Event, release: asyncio.Event) -> None:
        async with isolation.source_slot(name):
            entered.set()
            await release.wait()

    async def http_operation() -> None:
        async with isolation.source_slot("yandex_market"):
            http_entered.set()
            await release_http.wait()

    first = asyncio.create_task(browser_operation("avito", browser_first_entered, release_browser_first))
    await asyncio.wait_for(browser_first_entered.wait(), timeout=1.0)
    second = asyncio.create_task(browser_operation("dns", browser_second_entered, release_browser_second))
    await asyncio.sleep(0.03)
    assert not browser_second_entered.is_set(), "the second browser operation must wait for the single Chrome page"

    http = asyncio.create_task(http_operation())
    await asyncio.wait_for(http_entered.wait(), timeout=1.0)
    assert not browser_second_entered.is_set(), "browser waiters must not take global source slots from HTTP-only sources"

    release_browser_first.set()
    release_http.set()
    await asyncio.wait_for(browser_second_entered.wait(), timeout=1.0)
    release_browser_second.set()
    await asyncio.gather(first, second, http)
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
async def test_cancelled_browser_waiter_releases_browser_gate_while_waiting_for_global_slot(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "1")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    http_entered = asyncio.Event()
    browser_entered = asyncio.Event()
    next_browser_entered = asyncio.Event()
    release_http = asyncio.Event()
    release_next = asyncio.Event()

    async def hold_http() -> None:
        async with isolation.source_slot("regard"):
            http_entered.set()
            await release_http.wait()

    async def wait_for_browser(entered: asyncio.Event, release: asyncio.Event) -> None:
        async with isolation.source_slot("dns"):
            entered.set()
            await release.wait()

    http = asyncio.create_task(hold_http())
    try:
        await asyncio.wait_for(http_entered.wait(), timeout=1.0)
        waiting_browser = asyncio.create_task(wait_for_browser(browser_entered, asyncio.Event()))
        await asyncio.sleep(0.03)
        assert not browser_entered.is_set()
        assert isolation._browser_source_limiter()._value == 0
        assert isolation._source_limiter()._value == 0

        waiting_browser.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiting_browser

        # Cancellation while waiting for the global slot must release the
        # already-acquired browser slot as well.
        assert isolation._browser_source_limiter()._value == 1
        next_browser = asyncio.create_task(wait_for_browser(next_browser_entered, release_next))
        release_http.set()
        await asyncio.wait_for(next_browser_entered.wait(), timeout=1.0)
        release_next.set()
        await asyncio.gather(http, next_browser)
    finally:
        release_http.set()
        for task in (http,):
            if not task.done():
                task.cancel()
        await asyncio.gather(http, return_exceptions=True)
        isolation._SOURCE_LIMITERS.pop(loop, None)
        isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
async def test_cancelled_browser_operation_releases_both_slots(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "2")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    entered = asyncio.Event()
    never_release = asyncio.Event()

    async def blocked_browser() -> None:
        async with isolation.source_slot("dns"):
            entered.set()
            await never_release.wait()

    try:
        task = asyncio.create_task(blocked_browser())
        await asyncio.wait_for(entered.wait(), timeout=1.0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

        http_entered = asyncio.Event()
        browser_entered = asyncio.Event()
        release_http = asyncio.Event()
        release_browser = asyncio.Event()

        async def hold_http() -> None:
            async with isolation.source_slot("regard"):
                http_entered.set()
                await release_http.wait()

        async def hold_browser() -> None:
            async with isolation.source_slot("avito"):
                browser_entered.set()
                await release_browser.wait()

        http = asyncio.create_task(hold_http())
        browser = asyncio.create_task(hold_browser())
        await asyncio.wait_for(asyncio.gather(http_entered.wait(), browser_entered.wait()), timeout=1.0)
        release_http.set()
        release_browser.set()
        await asyncio.gather(http, browser)
    finally:
        isolation._SOURCE_LIMITERS.pop(loop, None)
        isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
async def test_browser_exception_releases_both_slots(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "2")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    with pytest.raises(RuntimeError, match="synthetic browser failure"):
        async with isolation.source_slot("dns"):
            raise RuntimeError("synthetic browser failure")

    http_entered = asyncio.Event()
    browser_entered = asyncio.Event()
    release_http = asyncio.Event()
    release_browser = asyncio.Event()

    async def hold_http() -> None:
        async with isolation.source_slot("regard"):
            http_entered.set()
            await release_http.wait()

    async def hold_browser() -> None:
        async with isolation.source_slot("avito"):
            browser_entered.set()
            await release_browser.wait()

    try:
        http = asyncio.create_task(hold_http())
        browser = asyncio.create_task(hold_browser())
        await asyncio.wait_for(asyncio.gather(http_entered.wait(), browser_entered.wait()), timeout=1.0)
        release_http.set()
        release_browser.set()
        await asyncio.gather(http, browser)
    finally:
        isolation._SOURCE_LIMITERS.pop(loop, None)
        isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


def test_all_49_text_search_sources_are_registered_without_imports(monkeypatch: pytest.MonkeyPatch) -> None:
    names = _text_search_names()
    assert len(names) == 49
    monkeypatch.setenv(ENV_VAR, ",".join(names))

    source_modules = {BY_NAME[name].module for name in names}
    imported: list[str] = []
    real_import = source_registry.importlib.import_module

    def record_import(module_path: str, package: str | None = None):
        if module_path in source_modules:
            imported.append(module_path)
        return real_import(module_path, package)

    monkeypatch.setattr(source_registry.importlib, "import_module", record_import)
    registry = server._available_sources()

    assert len(registry) == 49
    assert set(registry) == set(names)
    assert registry.loaded_names == frozenset()
    assert imported == []


def test_all_49_text_search_source_modules_import_on_first_access(monkeypatch: pytest.MonkeyPatch) -> None:
    names = _text_search_names()
    monkeypatch.setenv(ENV_VAR, ",".join(names))
    registry = server._available_sources()

    for name in names:
        spec = BY_NAME[name]
        module = registry[name]
        assert getattr(module, f"{spec.tool_prefix}search", None) is not None, name
        assert getattr(module, spec.card_tool, None) is not None, name

    assert registry.loaded_names == frozenset(names)


def test_only_first_requested_source_imports_and_module_is_cached(monkeypatch: pytest.MonkeyPatch) -> None:
    module = object()
    calls: list[str] = []

    def fake_import(module_path: str, package: str | None = None):
        calls.append(module_path)
        return module

    monkeypatch.setattr(source_registry.importlib, "import_module", fake_import)
    registry = source_registry.LazySourceRegistry({"wildberries": BY_NAME["wildberries"].module})

    assert "wildberries" in registry
    assert calls == []
    assert registry.get("wildberries") is module
    assert registry["wildberries"] is module
    assert registry.get("wildberries") is module
    assert calls == [BY_NAME["wildberries"].module]
    assert registry.loaded_names == frozenset({"wildberries"})


def test_registry_supports_dict_style_item_assignment_and_deletion() -> None:
    registry = source_registry.LazySourceRegistry({"wildberries": BY_NAME["wildberries"].module})
    replacement = object()

    registry["wildberries"] = replacement
    registry["test-only-source"] = replacement
    assert registry["wildberries"] is replacement
    assert registry["test-only-source"] is replacement
    assert set(registry) == {"wildberries", "test-only-source"}

    del registry["test-only-source"]
    assert "test-only-source" not in registry
    with pytest.raises(KeyError):
        _ = registry["test-only-source"]


def test_concurrent_first_access_imports_a_source_exactly_once(monkeypatch: pytest.MonkeyPatch) -> None:
    from concurrent.futures import ThreadPoolExecutor
    import threading
    import time

    module = object()
    import_count = 0
    count_lock = threading.Lock()
    start = threading.Barrier(12)

    def fake_import(module_path: str, package: str | None = None):
        nonlocal import_count
        assert module_path == BY_NAME["wildberries"].module
        with count_lock:
            import_count += 1
        time.sleep(0.03)
        return module

    monkeypatch.setattr(source_registry.importlib, "import_module", fake_import)
    registry = source_registry.LazySourceRegistry({"wildberries": BY_NAME["wildberries"].module})

    def load():
        start.wait(timeout=2)
        return registry["wildberries"]

    with ThreadPoolExecutor(max_workers=12) as pool:
        loaded = list(pool.map(lambda _index: load(), range(12)))

    assert all(value is module for value in loaded)
    assert import_count == 1
    assert registry.loaded_names == frozenset({"wildberries"})


def test_one_failed_import_is_cached_and_does_not_block_sibling_sources(monkeypatch: pytest.MonkeyPatch) -> None:
    healthy = object()
    broken_name, healthy_name = "wildberries", "yandex_market"
    broken_path = BY_NAME[broken_name].module
    healthy_path = BY_NAME[healthy_name].module
    calls: list[str] = []

    def fake_import(module_path: str, package: str | None = None):
        calls.append(module_path)
        if module_path == broken_path:
            raise ModuleNotFoundError("optional dependency is absent")
        return healthy

    monkeypatch.setattr(source_registry.importlib, "import_module", fake_import)
    registry = source_registry.LazySourceRegistry(
        {
            broken_name: broken_path,
            healthy_name: healthy_path,
        }
    )

    with pytest.raises(ModuleNotFoundError):
        registry[broken_name]
    assert registry.get(broken_name) is None
    assert broken_name not in registry
    assert registry[healthy_name] is healthy
    with pytest.raises(ImportError):
        registry[broken_name]

    assert calls.count(broken_path) == 1
    assert calls.count(healthy_path) == 1
    assert set(registry) == {healthy_name}


@pytest.mark.asyncio
async def test_decision_review_reads_share_the_global_source_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "1")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)

    search_entered = asyncio.Event()
    release_search = asyncio.Event()
    review_started = asyncio.Event()

    async def search_runner(name: str):
        search_entered.set()
        await release_search.wait()
        return isolation._format_success_outcome(name, [], "2026-12-28T00:00:00Z", 1)

    class Root:
        def model_dump(self, **_kwargs):
            return {"imt_id": 42}

    class Reviews:
        def model_dump(self, **_kwargs):
            return {"feedbacks": [{"id": "review-1"}]}

    async def root_info(**_kwargs):
        review_started.set()
        return Root()

    async def reviews(**_kwargs):
        return Reviews()

    monkeypatch.setattr(
        decision_server.compare,
        "SOURCES",
        {"wildberries": SimpleNamespace(wb_root_info=root_info, wb_reviews=reviews)},
    )

    search_task = asyncio.create_task(isolation.gather_sources(["wildberries"], search_runner))
    await asyncio.wait_for(search_entered.wait(), timeout=1.0)
    review_task = asyncio.create_task(decision_server._review_sample("wildberries", "123", "123"))
    await asyncio.sleep(0.03)
    assert not review_started.is_set(), "review requests must wait behind the same process-wide semaphore"

    release_search.set()
    await asyncio.gather(search_task, review_task)
    assert review_started.is_set()
    assert isolation._SOURCE_LIMITERS.get(loop) is not None
    isolation._SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
@pytest.mark.parametrize("configured_limit", [4, 6, 8])
async def test_search_and_card_verification_share_the_global_source_limit(
    monkeypatch: pytest.MonkeyPatch, configured_limit: int
) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", str(configured_limit))
    monkeypatch.setenv(ENV_VAR, "wildberries")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)

    active = 0
    peak = 0
    reached_limit = asyncio.Event()
    release = asyncio.Event()

    async def occupy_slot() -> None:
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        if active == configured_limit:
            reached_limit.set()
        try:
            await release.wait()
        finally:
            active -= 1

    async def search_runner(name: str):
        await occupy_slot()
        return isolation._format_success_outcome(name, [], "2026-12-28T00:00:00Z", 1)

    async def card_tool(**_kwargs):
        await occupy_slot()
        return {"items": []}

    monkeypatch.setattr(
        server,
        "SOURCES",
        {"wildberries": SimpleNamespace(wildberries_card=card_tool)},
    )
    monkeypatch.setattr(server, "_CARD_TOOL_NAMES", {"wildberries": "wildberries_card"})

    search_names = [f"synthetic-source-{i}" for i in range(configured_limit + 2)]
    search_task = asyncio.create_task(isolation.gather_sources(search_names, search_runner))
    card_tasks = [
        asyncio.create_task(server._call_card_tool("wildberries", str(1000 + i)))
        for i in range(configured_limit + 2)
    ]
    all_tasks = [search_task, *card_tasks]

    try:
        await asyncio.wait_for(reached_limit.wait(), timeout=2.0)
        assert active == configured_limit
        assert peak == configured_limit
    finally:
        release.set()
        await asyncio.gather(*all_tasks, return_exceptions=True)
        isolation._SOURCE_LIMITERS.pop(loop, None)

    assert active == 0
    assert peak == configured_limit


@pytest.mark.asyncio
async def test_cancelled_source_fanout_drains_tasks_and_releases_global_slots(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    configured_limit = 4
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", str(configured_limit))
    monkeypatch.setenv(ENV_VAR, "wildberries")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)

    active = 0
    four_started = asyncio.Event()
    never = asyncio.Event()

    async def hanging_runner(_name: str):
        nonlocal active
        active += 1
        if active == configured_limit:
            four_started.set()
        try:
            await never.wait()
            return isolation._format_success_outcome(_name, [], "2026-12-28T00:00:00Z", 1)
        finally:
            active -= 1

    task = asyncio.create_task(
        isolation.gather_sources([f"pending-{i}" for i in range(7)], hanging_runner)
    )
    await asyncio.wait_for(four_started.wait(), timeout=2.0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert active == 0

    async def immediate_card(**_kwargs):
        return {"items": []}

    monkeypatch.setattr(
        server,
        "SOURCES",
        {"wildberries": SimpleNamespace(wildberries_card=immediate_card)},
    )
    monkeypatch.setattr(server, "_CARD_TOOL_NAMES", {"wildberries": "wildberries_card"})
    payload, requested_id = await server._call_card_tool("wildberries", "123")
    assert payload == {"items": []}
    assert requested_id == "123"
    isolation._SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.parametrize("failure_mode", ["cancel", "exception"])
@pytest.mark.asyncio
async def test_browser_and_global_slots_release_after_cancellation_or_exception(
    monkeypatch: pytest.MonkeyPatch, failure_mode: str
) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "1")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    entered = asyncio.Event()
    never = asyncio.Event()

    async def browser_operation() -> None:
        async with isolation.source_slot("avito"):
            entered.set()
            if failure_mode == "exception":
                raise RuntimeError("intentional semaphore cleanup test")
            await never.wait()

    task = asyncio.create_task(browser_operation())
    await asyncio.wait_for(entered.wait(), timeout=1.0)
    if failure_mode == "cancel":
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    else:
        with pytest.raises(RuntimeError, match="intentional semaphore cleanup test"):
            await task

    # The HTTP-only global slot and the single browser slot must both be reusable.
    async def acquire(name: str) -> str:
        async with isolation.source_slot(name):
            return name

    assert await asyncio.wait_for(acquire("yandex_market"), timeout=1.0) == "yandex_market"
    assert await asyncio.wait_for(acquire("dns"), timeout=1.0) == "dns"
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
async def test_cancelled_browser_waiter_does_not_leak_queue_or_block_http(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "2")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    first_entered = asyncio.Event()
    waiter_entered = asyncio.Event()
    http_entered = asyncio.Event()
    recovery_entered = asyncio.Event()
    release_first = asyncio.Event()
    release_http = asyncio.Event()
    release_recovery = asyncio.Event()

    async def hold_browser(name: str, entered: asyncio.Event, release: asyncio.Event) -> None:
        async with isolation.source_slot(name):
            entered.set()
            await release.wait()

    first = asyncio.create_task(hold_browser("avito", first_entered, release_first))
    await asyncio.wait_for(first_entered.wait(), timeout=1.0)
    waiter = asyncio.create_task(hold_browser("dns", waiter_entered, asyncio.Event()))
    await asyncio.sleep(0.03)
    assert not waiter_entered.is_set(), "the second browser task must wait for the single Chrome page"

    async def http_operation() -> None:
        async with isolation.source_slot("regard"):
            http_entered.set()
            await release_http.wait()

    http = asyncio.create_task(http_operation())
    await asyncio.wait_for(http_entered.wait(), timeout=1.0)
    waiter.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiter

    release_first.set()
    release_http.set()
    await asyncio.gather(first, http)

    recovery = asyncio.create_task(hold_browser("dns", recovery_entered, release_recovery))
    await asyncio.wait_for(recovery_entered.wait(), timeout=1.0)
    release_recovery.set()
    await recovery
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
async def test_search_card_and_review_paths_reuse_browser_gate_without_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "4")
    monkeypatch.setenv("WB_TRANSPORT", "api")
    monkeypatch.setenv("WB_DOM_FALLBACK", "1")
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)
    calls: list[str] = []

    async def search_runner(name: str):
        calls.append("search")
        return isolation._format_success_outcome(name, [], "2026-12-28T00:00:00Z", 1)

    async def card_tool(*, nm_ids):
        calls.append("card")
        return {"items": [{"nm_id": nm_ids[0]}]}

    async def root_info(*, nm_id: int):
        calls.append("review-root")
        return SimpleNamespace(model_dump=lambda **_kwargs: {"imt_id": 42})

    async def reviews(*, imt_id: int, limit: int):
        calls.append("reviews")
        return SimpleNamespace(model_dump=lambda **_kwargs: {"feedbacks": []})

    monkeypatch.setattr(server, "SOURCES", {"wildberries": SimpleNamespace(wildberries_card=card_tool)})
    monkeypatch.setattr(server, "_CARD_TOOL_NAMES", {"wildberries": "wildberries_card"})
    monkeypatch.setattr(
        decision_server.compare,
        "SOURCES",
        {"wildberries": SimpleNamespace(wb_root_info=root_info, wb_reviews=reviews)},
    )

    await asyncio.wait_for(isolation.gather_sources(["wildberries"], search_runner), timeout=1.0)
    card, requested_id = await asyncio.wait_for(server._call_card_tool("wildberries", "123"), timeout=1.0)
    review = await asyncio.wait_for(decision_server._review_sample("wildberries", "123", "123"), timeout=1.0)

    assert card["items"][0]["nm_id"] == 123
    assert requested_id == "123"
    assert review["status"] == "ok"
    assert calls == ["search", "card", "review-root", "reviews"]
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)
''',
    encoding="utf-8",
)

print("BUYWISE browser-worker lazy source registry and unified source limiter patch applied.")
