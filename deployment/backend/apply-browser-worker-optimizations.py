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


# 1) Keep one global source budget and a browser admission queue sized from the
# actual shared CDP navigation budget. Browser waiters must not starve HTTP sources.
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


def _browser_source_capacity() -> int:
    # open_page() creates an owned tab per operation; actual navigations are
    # already bounded by the process-wide NavigationBudget (default 3 globally,
    # 1 per host). Keep one global compare slot available for HTTP-only sources.
    global_limit = source_concurrency_limit()
    if global_limit <= 1:
        return 1
    return max(1, min(navigation_budget().max_concurrent, global_limit - 1))


def _browser_source_limiter() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    limiter = _BROWSER_SOURCE_LIMITERS.get(loop)
    if limiter is None:
        limiter = asyncio.Semaphore(_browser_source_capacity())
        _BROWSER_SOURCE_LIMITERS[loop] = limiter
    return limiter


def _source_uses_browser(source_name: str, *, operation: str = "search") -> bool:
    # SourceSpec describes the whole connector, but a connector can have
    # operation-specific transports. Yandex Eda search is HTTPS-only while its
    # product card is fetched through Chrome CDP. WB reviews are HTTP-only even
    # when search/card are configured to allow a DOM fallback.
    if source_name == "yandex_eda" and operation == "search":
        return False
    if source_name == "wildberries":
        if operation == "review":
            return False
        return source_route(source_name) in {"dom", "api_then_dom"}
    return source_route(source_name) in {"cdp", "http_then_cdp", "graphql_then_cdp"}


@asynccontextmanager
async def source_slot(source_name: str | None = None, *, operation: str = "generic"):
    """Acquire bounded browser admission before the global source budget.

    Each navigation owns its tab. The lower-level process-wide NavigationBudget
    enforces real CDP limits; this queue prevents excess CDP-capable source calls
    from reserving every compare slot while waiting for browser admission.
    """
    if source_name is not None and _source_uses_browser(source_name, operation=operation):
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
        async with source_slot(source_name, operation="search"):
            return await runner(source_name)''',
)

# 2) Replace eager import of all selected source modules with a thread-safe,
# one-shot mapping. Metadata and selection remain immediately enumerable;
# modules load only when an adapter or card operation indexes/gets that source.
server = "packages/compare-connector/src/compare_connector/server.py"
replace_once(
    server,
    "import importlib\nimport sys\nfrom collections import OrderedDict\nfrom collections.abc import Iterable\n",
    "import sys\nfrom collections import OrderedDict\nfrom collections.abc import Iterable, Mapping\n",
)
replace_once(
    server,
    "import datetime\nimport importlib\nimport json",
    "import datetime\nimport importlib\nimport json",
)
replace_once(
    server,
    "from compare_connector.isolation import gather_sources, parse_optional_timeout, run_isolated_source",
    "from compare_connector.isolation import gather_sources, parse_optional_timeout, run_isolated_source, source_slot\nfrom compare_connector.source_registry import LazySourceRegistry, set_default_importer\nfrom compare_connector.source_inventory import build_compare_sources_report\n\nSOURCE_IMPORTER = importlib.import_module\nset_default_importer(SOURCE_IMPORTER)
)
replace_function(
    server,
    "def _available_sources() -> dict[str, Any]:",
    "\ndef _require_selected(",
    '''def _available_sources() -> LazySourceRegistry:
    chosen = selected()
    return LazySourceRegistry((n for n in COMPARE_SOURCES if chosen is None or n in chosen), importer=SOURCE_IMPORTER)

''',
)

registry_module = ROOT / "packages/compare-connector/src/compare_connector/source_registry.py"
registry_module.write_text(
    '''from __future__ import annotations

import threading
from collections.abc import Callable, Iterable, Iterator, MutableMapping
from typing import Any

from mcp_core.logging import log_event
from mcp_core.redact import redact_error_text as _redact
from mcp_core.sources import BY_NAME

_DEFAULT_IMPORTER: Callable[[str], Any] | None = None


def set_default_importer(importer: Callable[[str], Any]) -> None:
    global _DEFAULT_IMPORTER
    _DEFAULT_IMPORTER = importer


class CachedSourceImportError(ImportError):
    """A stable diagnostic raised after the first import attempt has failed."""

    def __init__(self, source: str, module: str, error_type: str, error_message: str) -> None:
        self.source_name = source
        self.module_path = module
        self.original_exception_type = error_type
        self.original_message = error_message
        super().__init__(
            f"marketplace source {source!r} could not load module {module!r}: "
            f"{error_type}: {error_message} (initial import failed; retry suppressed)"
        )


class LazySourceRegistry(MutableMapping[str, Any]):
    """Thread-safe lazy mapping. Mapping membership means registered, not imported."""

    def __init__(self, names: Iterable[str] | dict[str, str], importer: Callable[[str], Any] | None = None) -> None:
        self._module_paths = dict(names) if isinstance(names, dict) else {name: BY_NAME[name].module for name in names}
        self._importer = importer or _DEFAULT_IMPORTER
        if self._importer is None:
            raise TypeError("LazySourceRegistry requires an importer configured by the compare_connector aggregator")
        self._loaded: dict[str, Any] = {}
        # Store only immutable diagnostics, not exception tracebacks (which retain frames).
        self._failed: dict[str, dict[str, str]] = {}
        self._lock = threading.RLock()

    def __getitem__(self, name: str) -> Any:
        if not isinstance(name, str):
            raise KeyError(name)
        with self._lock:
            if name in self._loaded:
                return self._loaded[name]
            module_path = self._module_paths.get(name)
            if module_path is None:
                raise KeyError(name)
            failure = self._failed.get(name)
            if failure is not None:
                raise CachedSourceImportError(
                    name, module_path, failure["error_type"], failure["message"]
                ) from None

            spec = BY_NAME.get(name)
            if spec is None or spec.module != module_path:
                error_type = "SourceRegistryError"
                error_message = (
                    "module path does not match the authoritative metadata registry"
                    if spec is not None else "source is absent from the authoritative metadata registry"
                )
                self._failed[name] = {"error_type": error_type, "message": error_message}
                log_event(
                    "compare.source_unavailable", source=name, module=module_path,
                    error_type=error_type, error=error_message
                )
                raise CachedSourceImportError(name, module_path, error_type, error_message) from None

            try:
                module = self._importer(module_path)
            except Exception as exc:
                error_type = type(exc).__name__
                error_message = _redact(str(exc))[:500] or "(no exception message)"
                self._failed[name] = {"error_type": error_type, "message": error_message}
                # Preserve the original exception type/traceback on the first attempt,
                # while annotating it with source and module context.
                try:
                    setattr(exc, "source_name", name)
                    setattr(exc, "module_path", module_path)
                    add_note = getattr(exc, "add_note", None)
                    if callable(add_note):
                        add_note(f"while importing marketplace source {name!r} from {module_path!r}")
                except Exception:
                    pass
                log_event(
                    "compare.source_unavailable", source=name, module=module_path,
                    error_type=error_type, error=error_message
                )
                raise
            self._loaded[name] = module
            return module

    def __setitem__(self, name: str, value: Any) -> None:
        if not isinstance(name, str):
            raise TypeError("source registry keys must be strings")
        with self._lock:
            self._module_paths.setdefault(name, "")
            self._failed.pop(name, None)
            self._loaded[name] = value

    def __delitem__(self, name: str) -> None:
        with self._lock:
            if name not in self._module_paths:
                raise KeyError(name)
            self._module_paths.pop(name, None)
            self._loaded.pop(name, None)
            self._failed.pop(name, None)

    def __contains__(self, name: object) -> bool:
        # MutableMapping membership reflects key registration, even after a load failure.
        if not isinstance(name, str):
            return False
        with self._lock:
            return name in self._module_paths

    def __iter__(self) -> Iterator[str]:
        with self._lock:
            return iter(tuple(self._module_paths))

    def __len__(self) -> int:
        with self._lock:
            return len(self._module_paths)

    def get(self, name: str, default: Any = None) -> Any:
        # Only an absent key maps to default. Import failures are deliberately propagated.
        if not isinstance(name, str):
            return default
        with self._lock:
            if name not in self._module_paths:
                return default
            return self[name]

    def source_state(self, name: str) -> dict[str, Any]:
        """Return source registration/load state without triggering an import."""
        with self._lock:
            module_path = self._module_paths.get(name)
            if module_path is None:
                return {
                    "source": name, "registered": False, "status": "unregistered",
                    "module": None, "error_type": None, "error": None,
                }
            failure = self._failed.get(name)
            if failure is not None:
                status = "failed"
                error_type, error_message = failure["error_type"], failure["message"]
            elif name in self._loaded:
                status = "loaded"
                error_type, error_message = None, None
            else:
                status = "not_loaded"
                error_type, error_message = None, None
            return {
                "source": name, "registered": True, "status": status, "module": module_path,
                "error_type": error_type, "error": error_message,
            }

    def source_states(self) -> list[dict[str, Any]]:
        """Return all known states in registration order without importing modules."""
        with self._lock:
            names = tuple(self._module_paths)
        return [self.source_state(name) for name in names]

    @property
    def registered_names(self) -> frozenset[str]:
        with self._lock:
            return frozenset(self._module_paths)

    @property
    def loaded_names(self) -> frozenset[str]:
        with self._lock:
            return frozenset(self._loaded)

    @property
    def failed_names(self) -> frozenset[str]:
        with self._lock:
            return frozenset(self._failed)

    @property
    def not_loaded_names(self) -> frozenset[str]:
        with self._lock:
            return frozenset(set(self._module_paths) - set(self._loaded) - set(self._failed))
''',
    encoding="utf-8",
)

inventory_module = ROOT / "packages/compare-connector/src/compare_connector/source_inventory.py"
inventory_module.write_text(
    '''from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from .source_registry import LazySourceRegistry


def build_compare_sources_report(
    *,
    sources: Mapping[str, Any],
    chosen: set[str] | None,
    card_tool_names: Mapping[str, Any],
    searchable_names: list[str],
    search_impls: Mapping[str, Any],
    category_presets: Mapping[str, list[str]],
    comparison_sources: list[str],
    source_metadata: Mapping[str, Any],
    notes_builder: Callable[[list[str], set[str]], Any],
    source_timeout_s: float,
    server_version: str,
    server_started_at: str,
    process_id: int,
) -> dict[str, Any]:
    """Build the public inventory response from lazy or materialized sources."""
    if isinstance(sources, LazySourceRegistry):
        all_states = sources.source_states()
    elif isinstance(sources, Mapping):
        all_states = [
            {
                "source": name,
                "registered": True,
                "status": "loaded",
                "module": getattr(module, "__name__", None),
                "error_type": None,
                "error": None,
            }
            for name, module in sources.items()
        ]
    else:
        raise TypeError("SOURCES must be a LazySourceRegistry or materialized Mapping")

    states = [state for state in all_states if chosen is None or state["source"] in chosen]
    registered = sorted(state["source"] for state in states if state["registered"])
    loaded = sorted(state["source"] for state in states if state["status"] == "loaded")
    not_loaded = sorted(state["source"] for state in states if state["status"] == "not_loaded")
    failed = sorted(state["source"] for state in states if state["status"] == "failed")
    source_errors = {
        state["source"]: {
            "module": state["module"],
            "error_type": state["error_type"],
            "message": state["error"],
        }
        for state in states if state["status"] == "failed"
    }
    deselected = set(card_tool_names) - chosen if chosen is not None else set()
    registered_set = set(registered)
    searchable = [
        name for name in searchable_names
        if name in registered_set and name not in failed
    ]
    not_installed = sorted(set(search_impls) - registered_set - deselected)

    return {
        "installed": loaded,
        "registered": registered,
        "not_loaded": not_loaded,
        "loaded": loaded,
        "failed": failed,
        "source_errors": source_errors,
        "source_status": states,
        "searchable": searchable,
        "not_installed": not_installed,
        "deselected": sorted(deselected),
        "categories": {name: list(source_metadata[name].categories) for name in comparison_sources},
        "presets": {
            f"@{category}": [name for name in members if name in searchable]
            for category, members in category_presets.items()
        },
        "notes": notes_builder(loaded, deselected),
        "source_timeout_s": source_timeout_s,
        "server_version": server_version,
        "server_started_at": server_started_at,
        "process_id": process_id,
    }
''',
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
        assert set(report["registered"]) == ALLOWED
        assert set(report["not_loaded"]) == ALLOWED
        assert report["loaded"] == []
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

replace_once(
    source_selection_tests,
    '''    async with Client(compare.mcp) as client:
        report = (await client.call_tool("compare_sources", {})).data
    assert set(report["installed"]) == ALLOWED
    assert set(report["searchable"]) == ALLOWED
    assert not set(report["installed"]) & set(report["deselected"])
    assert report["not_installed"] == []''',
    '''    async with Client(compare.mcp) as client:
        report = (await client.call_tool("compare_sources", {})).data
    assert report["installed"] == []
    assert set(report["registered"]) == ALLOWED
    assert set(report["not_loaded"]) == ALLOWED
    assert set(report["searchable"]) == ALLOWED
    assert not set(report["registered"]) & set(report["deselected"])
    assert report["not_installed"] == []''',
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
    '''        async with compare.source_slot(name, operation="review"):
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
replace_function(
    server,
    "async def compare_sources(ctx: Context | None = None) -> dict[str, Any]:",
    "\ndef _client_capabilities",
    """async def compare_sources(ctx: Context | None = None) -> dict[str, Any]:
    \"\"\"Report registered, loaded and failed connector sources without importing lazy modules.

    Full field list and error codes: `guide://compare/compare_sources`.
    \"\"\"
    log_event("compare_sources.start")
    return build_compare_sources_report(
        sources=SOURCES,
        chosen=selected(),
        card_tool_names=_CARD_TOOL_NAMES,
        searchable_names=SEARCHABLE,
        search_impls=_SEARCH_IMPLS,
        category_presets=CATEGORY_PRESETS,
        comparison_sources=COMPARE_SOURCES,
        source_metadata=BY_NAME,
        notes_builder=build_source_notes,
        source_timeout_s=SOURCE_TIMEOUT_S,
        server_version=SERVER_VERSION,
        server_started_at=SERVER_STARTED_AT,
        process_id=os.getpid(),
    )""",
)

# 3) Keep the upstream guide and its serialized schema aligned with compare_sources.
guides = "packages/mcp-core/src/mcp_core/guides.py"
replace_once(guides, "    \"compare_sources\": \"\"\"## Return Format\n\nPlain object: {installed, searchable, not_installed, deselected, categories,\npresets, notes, source_timeout_s, server_version, server_started_at, process_id}.\ncategories maps each comparison source to its registry category tags; presets maps\neach @<category> preset to currently searchable sources in that category. notes\nexplains per-source access quirks (CDP-only sources, currencies, missing\ntext search). installed and searchable include only sources allowed by\nMARKETPLACE_SOURCES; cached imports do not override deselection.\n\n## Error Format\n\nNever raises ToolError: pure introspection of available configured connectors —\nnothing here touches the network.\"\"\",", "    \"compare_sources\": \"\"\"## Return Format\n\nPlain object: {installed, registered, not_loaded, loaded, failed, source_errors, source_status, searchable, not_installed, deselected, categories, presets, notes, source_timeout_s, server_version, server_started_at, process_id}.\ninstalled contains only modules successfully imported in this process. registered lists configured sources without importing them; not_loaded lists those still waiting for first access; loaded lists successful imports; failed lists registered sources whose first import failed. A failed import keeps its original source/module/error diagnostic and is not reported as not installed. searchable keeps registered lazy sources eligible for a real comparison, but excludes failed sources. source_status contains one object per registered source with source, registered, status, module, error_type and error. source_errors is keyed by failed source name and contains module, error_type and message. categories maps each comparison source to registry category tags; presets maps each @<category> preset to currently searchable sources in that category. notes explains per-source access quirks (CDP-only sources, currencies, missing text search). All lists respect MARKETPLACE_SOURCES; cached imports do not override deselection.\n\n## Error Format\n\nNever raises ToolError: pure introspection of available configured connectors — nothing here touches the network.\"\"\",")

resources = "packages/mcp-core/src/mcp_core/resources.py"
replace_once(resources, "    \"compare_sources\": [\n        \"installed\",\n        \"searchable\",\n        \"not_installed\",\n        \"deselected\",\n        \"categories\",\n        \"presets\",\n        \"notes\",\n        \"source_timeout_s\",\n        \"server_version\",\n        \"server_started_at\",\n        \"process_id\",\n    ],", "    \"compare_sources\": [\n        \"installed\",\n        \"registered\",\n        \"not_loaded\",\n        \"loaded\",\n        \"failed\",\n        \"source_errors\",\n        \"source_status\",\n        \"searchable\",\n        \"not_installed\",\n        \"deselected\",\n        \"categories\",\n        \"presets\",\n        \"notes\",\n        \"source_timeout_s\",\n        \"server_version\",\n        \"server_started_at\",\n        \"process_id\",\n    ],")
replace_once(resources, '    if tool_name == "compare_verify_offer":', "    if tool_name == \"compare_sources\":\n        string_list = {\"type\": \"array\", \"items\": {\"type\": \"string\"}}\n        source_state = {\n            \"type\": \"object\",\n            \"properties\": {\n                \"source\": {\"type\": \"string\"},\n                \"registered\": {\"type\": \"boolean\"},\n                \"status\": {\"type\": \"string\", \"enum\": [\"not_loaded\", \"loaded\", \"failed\"]},\n                \"module\": {\"type\": [\"string\", \"null\"]},\n                \"error_type\": {\"type\": [\"string\", \"null\"]},\n                \"error\": {\"type\": [\"string\", \"null\"]},\n            },\n            \"required\": [\"source\", \"registered\", \"status\", \"module\", \"error_type\", \"error\"],\n            \"additionalProperties\": False,\n        }\n        source_error = {\n            \"type\": \"object\",\n            \"properties\": {\n                \"module\": {\"type\": \"string\"},\n                \"error_type\": {\"type\": \"string\"},\n                \"message\": {\"type\": \"string\"},\n            },\n            \"required\": [\"module\", \"error_type\", \"message\"],\n            \"additionalProperties\": False,\n        }\n        schema[\"properties\"] = {\n            \"installed\": string_list,\n            \"registered\": string_list,\n            \"not_loaded\": string_list,\n            \"loaded\": string_list,\n            \"failed\": string_list,\n            \"source_errors\": {\"type\": \"object\", \"additionalProperties\": source_error},\n            \"source_status\": {\"type\": \"array\", \"items\": source_state},\n            \"searchable\": string_list,\n            \"not_installed\": string_list,\n            \"deselected\": string_list,\n            \"categories\": {\"type\": \"object\", \"additionalProperties\": string_list},\n            \"presets\": {\"type\": \"object\", \"additionalProperties\": string_list},\n            \"notes\": {\"type\": \"object\", \"additionalProperties\": {\"type\": \"string\"}},\n            \"source_timeout_s\": {\"type\": \"number\"},\n            \"server_version\": {\"type\": \"string\"},\n            \"server_started_at\": {\"type\": \"string\"},\n            \"process_id\": {\"type\": \"integer\"},\n        }\n        return schema\n    if tool_name == \"compare_verify_offer\":")

# Validate dynamic object maps (source_errors/categories/presets/notes) recursively.
guide_contract_tests = "packages/mcp-core/tests/test_guide_contracts.py"
replace_once(guide_contract_tests, "    elif isinstance(value, list) and \"items\" in schema:\n        for item in value:\n            _check_fields(item, schema[\"items\"], root, f\"{path}[]\")", "    elif isinstance(value, list) and \"items\" in schema:\n        for item in value:\n            _check_fields(item, schema[\"items\"], root, f\"{path}[]\")\n    elif isinstance(value, dict) and isinstance(schema.get(\"additionalProperties\"), dict):\n        for key, child in value.items():\n            _check_fields(child, schema[\"additionalProperties\"], root, f\"{path}.{key}\")")


replace_once(
    server,
    "async def _call_card_tool(name: str, product_id_or_url: str, *, include_reviews: bool = False) -> tuple[Any, str]:",
    """async def _call_card_tool(name: str, product_id_or_url: str, *, include_reviews: bool = False) -> tuple[Any, str]:
    async with source_slot(name, operation="card"): return await _call_card_tool_unlimited(name, product_id_or_url, include_reviews=include_reviews)


async def _call_card_tool_unlimited(name: str, product_id_or_url: str, *, include_reviews: bool = False) -> tuple[Any, str]:""",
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
from fastmcp import Client

from compare_connector import decision_server, isolation, server, source_registry
from mcp_core.source_selection import ENV_VAR
from mcp_core.sources import BY_NAME, COMPARE_SOURCES, source_route


def _text_search_names() -> tuple[str, ...]:
    return tuple(name for name in COMPARE_SOURCES if BY_NAME[name].text_search)


def test_default_source_concurrency_is_four_and_env_can_override(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BUYWISE_MAX_CONCURRENT_SOURCES", raising=False)
    assert isolation.source_concurrency_limit() == 4
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "8")
    assert isolation.source_concurrency_limit() == 8


def test_browser_source_classification_uses_declared_access_and_wb_route(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WB_TRANSPORT", "api")
    monkeypatch.setenv("WB_DOM_FALLBACK", "1")
    names = _text_search_names()
    assert len(names) == 49
    for name in names:
        route = source_route(name)
        expected = route in {"cdp", "http_then_cdp", "graphql_then_cdp", "dom", "api_then_dom"}
        if name == "yandex_eda":
            expected = False  # search is HTTPS POST; only the product-card tool is CDP
        assert isolation._source_uses_browser(name, operation="search") is expected, (name, route)

    assert BY_NAME["dns"].access == "cdp"
    assert BY_NAME["dns"].requires_cdp is True
    assert source_route("dns") == "cdp"
    assert isolation._source_uses_browser("dns")
    assert BY_NAME["yandex_market"].access == "anonymous_http"
    assert not isolation._source_uses_browser("yandex_market")
    assert not isolation._source_uses_browser("regard")
    assert not isolation._source_uses_browser("compday")

    # Hybrid adapters may fall back to CDP; their ordinary HTTP/GraphQL tier
    # remains inside its adapter and does not itself call open_page().
    assert BY_NAME["ozon"].access == "http_or_cdp"
    assert BY_NAME["lamoda"].access == "graphql_or_cdp"
    assert BY_NAME["yandex_eda"].access == "http_or_cdp"
    assert not isolation._source_uses_browser("yandex_eda", operation="search")
    assert isolation._source_uses_browser("yandex_eda", operation="card")
    assert not isolation._source_uses_browser("wildberries", operation="review")

    monkeypatch.setenv("WB_DOM_FALLBACK", "0")
    assert not isolation._source_uses_browser("wildberries")


def test_browser_admission_capacity_tracks_navigation_budget_and_reserves_http_slot(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(isolation, "navigation_budget", lambda: SimpleNamespace(max_concurrent=3))
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "4")
    assert isolation._browser_source_capacity() == 3
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "2")
    assert isolation._browser_source_capacity() == 1
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "1")
    assert isolation._browser_source_capacity() == 1
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "8")
    assert isolation._browser_source_capacity() == 3


@pytest.mark.asyncio
async def test_browser_waiters_do_not_reserve_global_slots_or_starve_http_sources(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "4")
    monkeypatch.setattr(isolation, "navigation_budget", lambda: SimpleNamespace(max_concurrent=3))
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    browser_entered = [asyncio.Event() for _ in range(3)]
    browser_releases = [asyncio.Event() for _ in range(3)]
    waiter_entered = asyncio.Event()
    http_entered = asyncio.Event()
    waiter_release = asyncio.Event()
    release_http = asyncio.Event()

    async def browser_operation(name: str, entered: asyncio.Event, release: asyncio.Event) -> None:
        async with isolation.source_slot(name):
            entered.set()
            await release.wait()

    async def http_operation() -> None:
        async with isolation.source_slot("yandex_market"):
            http_entered.set()
            await release_http.wait()

    active = [
        asyncio.create_task(browser_operation(name, browser_entered[i], browser_releases[i]))
        for i, name in enumerate(("avito", "dns", "citilink"))
    ]
    await asyncio.wait_for(asyncio.gather(*(event.wait() for event in browser_entered)), timeout=1.0)

    waiter = asyncio.create_task(browser_operation("lamoda", waiter_entered, waiter_release))
    await asyncio.sleep(0.03)
    assert not waiter_entered.is_set(), "the fourth browser source must wait for CDP admission"

    http = asyncio.create_task(http_operation())
    await asyncio.wait_for(http_entered.wait(), timeout=1.0)
    assert not waiter_entered.is_set(), "a waiting browser source must not take the global slot needed by HTTP"

    # One admitted browser operation leaves. The queued browser source may now
    # proceed while two browser sources and the HTTP-only source remain active.
    browser_releases[0].set()
    await asyncio.wait_for(waiter_entered.wait(), timeout=1.0)
    for release in browser_releases[1:]:
        release.set()
    waiter_release.set()
    release_http.set()
    await asyncio.gather(*active, waiter, http)
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)


@pytest.mark.asyncio
async def test_cancelled_browser_waiter_releases_browser_gate_while_waiting_for_global_slot(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BUYWISE_MAX_CONCURRENT_SOURCES", "4")
    monkeypatch.setattr(isolation, "navigation_budget", lambda: SimpleNamespace(max_concurrent=3))
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)

    browser_entered = [asyncio.Event() for _ in range(3)]
    browser_releases = [asyncio.Event() for _ in range(3)]
    waiter_entered = asyncio.Event()
    http_entered = asyncio.Event()
    http_release = asyncio.Event()
    recovery_entered = asyncio.Event()
    recovery_release = asyncio.Event()

    async def hold_browser(name: str, entered: asyncio.Event, release: asyncio.Event) -> None:
        async with isolation.source_slot(name):
            entered.set()
            await release.wait()

    async def hold_http() -> None:
        async with isolation.source_slot("regard"):
            http_entered.set()
            await http_release.wait()

    active = [
        asyncio.create_task(hold_browser(name, browser_entered[i], browser_releases[i]))
        for i, name in enumerate(("avito", "dns", "citilink"))
    ]
    http = asyncio.create_task(hold_http())
    waiter = None
    try:
        await asyncio.wait_for(asyncio.gather(*(event.wait() for event in browser_entered), http_entered.wait()), timeout=1.0)
        waiter = asyncio.create_task(hold_browser("lamoda", waiter_entered, asyncio.Event()))
        await asyncio.sleep(0.03)
        assert not waiter_entered.is_set()

        waiter.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiter

        for release in browser_releases:
            release.set()
        http_release.set()
        await asyncio.gather(*active, http)

        recovery = asyncio.create_task(hold_browser("dns", recovery_entered, recovery_release))
        await asyncio.wait_for(recovery_entered.wait(), timeout=1.0)
        recovery_release.set()
        await recovery
    finally:
        http_release.set()
        for release in browser_releases:
            release.set()
        for task in [*active, http, *([waiter] if waiter is not None else [])]:
            if not task.done():
                task.cancel()
        await asyncio.gather(*active, http, *([waiter] if waiter is not None else []), return_exceptions=True)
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
    real_import = server.SOURCE_IMPORTER

    def record_import(module_path: str, package: str | None = None):
        if module_path in source_modules:
            imported.append(module_path)
        return real_import(module_path, package)

    monkeypatch.setattr(server, "SOURCE_IMPORTER", record_import)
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

    monkeypatch.setattr(source_registry, "_DEFAULT_IMPORTER", fake_import)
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
    marker = object()
    assert registry.get("not-registered", marker) is marker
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

    monkeypatch.setattr(source_registry, "_DEFAULT_IMPORTER", fake_import)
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

    monkeypatch.setattr(source_registry, "_DEFAULT_IMPORTER", fake_import)
    registry = source_registry.LazySourceRegistry(
        {
            broken_name: broken_path,
            healthy_name: healthy_path,
        }
    )

    with pytest.raises(ModuleNotFoundError) as first:
        registry.get(broken_name)
    assert first.value.source_name == broken_name
    assert first.value.module_path == broken_path
    with pytest.raises(source_registry.CachedSourceImportError) as repeat:
        registry.get(broken_name)
    assert repeat.value.original_exception_type == "ModuleNotFoundError"
    assert "optional dependency is absent" in str(repeat.value)

    assert registry[healthy_name] is healthy
    assert calls.count(broken_path) == 1
    assert calls.count(healthy_path) == 1
    assert set(registry) == {broken_name, healthy_name}
    assert len(registry) == 2
    assert broken_name in registry
    assert registry.source_state(broken_name)["status"] == "failed"
    assert registry.source_state(healthy_name)["status"] == "loaded"


def test_registry_caches_exception_raised_by_module_body(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    import sys

    module_name = "_buywise_source_init_failure"
    module_file = tmp_path / f"{module_name}.py"
    module_file.write_text("raise RuntimeError('module body initialization exploded')\\n", encoding="utf-8")
    monkeypatch.syspath_prepend(str(tmp_path))
    metadata = dict(source_registry.BY_NAME)
    metadata["ozon"] = SimpleNamespace(module=module_name)
    monkeypatch.setattr(source_registry, "BY_NAME", metadata)

    real_import = server.SOURCE_IMPORTER
    calls: list[str] = []
    def tracked_import(module_path: str, package: str | None = None):
        calls.append(module_path)
        return real_import(module_path, package)

    monkeypatch.setattr(source_registry, "_DEFAULT_IMPORTER", tracked_import)
    registry = source_registry.LazySourceRegistry({"ozon": module_name})
    with pytest.raises(RuntimeError, match="module body initialization exploded") as first:
        registry["ozon"]
    assert first.value.source_name == "ozon"
    assert first.value.module_path == module_name
    assert module_name not in sys.modules

    with pytest.raises(source_registry.CachedSourceImportError) as second:
        registry["ozon"]
    assert second.value.original_exception_type == "RuntimeError"
    assert "module body initialization exploded" in second.value.original_message
    assert registry.source_state("ozon")["status"] == "failed"
    assert calls == [module_name]


def test_registry_state_transitions_and_failed_source_does_not_hide_sibling(monkeypatch: pytest.MonkeyPatch) -> None:
    good_name, bad_name = "yandex_market", "wildberries"
    good_module = object()
    paths = {name: BY_NAME[name].module for name in (good_name, bad_name)}
    calls: list[str] = []

    def selective_import(module_path: str, package: str | None = None):
        calls.append(module_path)
        if module_path == paths[bad_name]:
            raise ImportError("synthetic adapter dependency missing")
        return good_module

    monkeypatch.setattr(source_registry, "_DEFAULT_IMPORTER", selective_import)
    registry = source_registry.LazySourceRegistry(paths)
    assert registry.source_state(good_name)["status"] == "not_loaded"
    assert registry.source_state(bad_name)["status"] == "not_loaded"
    assert registry.loaded_names == frozenset()
    assert registry.not_loaded_names == frozenset(paths)
    assert registry[good_name] is good_module
    assert registry.source_state(good_name)["status"] == "loaded"
    with pytest.raises(ImportError):
        registry[bad_name]
    assert registry.source_state(bad_name)["status"] == "failed"
    assert registry.loaded_names == frozenset({good_name})
    assert registry.failed_names == frozenset({bad_name})
    assert calls == [paths[good_name], paths[bad_name]]


@pytest.mark.asyncio
async def test_compare_sources_treats_materialized_mapping_modules_as_loaded(monkeypatch: pytest.MonkeyPatch) -> None:
    name = "yandex_market"
    module = SimpleNamespace(__name__="fixture_yandex_market")
    monkeypatch.setattr(server, "SOURCES", {name: module})
    monkeypatch.setenv(ENV_VAR, name)

    async with Client(server.mcp) as client:
        report = (await client.call_tool("compare_sources", {})).data

    assert report["installed"] == [name]
    assert report["registered"] == [name]
    assert report["loaded"] == [name]
    assert report["not_loaded"] == []
    assert report["failed"] == []
    assert report["source_status"] == [{
        "source": name,
        "registered": True,
        "status": "loaded",
        "module": "fixture_yandex_market",
        "error_type": None,
        "error": None,
    }]


@pytest.mark.asyncio
async def test_compare_sources_reports_lazy_and_failed_states_without_importing(monkeypatch: pytest.MonkeyPatch) -> None:
    good_name, bad_name = "yandex_market", "wildberries"
    paths = {name: BY_NAME[name].module for name in (good_name, bad_name)}
    calls: list[str] = []

    def selective_import(module_path: str, package: str | None = None):
        calls.append(module_path)
        if module_path == paths[bad_name]:
            raise ModuleNotFoundError("test-only dependency missing")
        return object()

    # Isolate the registry importer: FastMCP Client retains the real import system.
    monkeypatch.setattr(source_registry, "_DEFAULT_IMPORTER", selective_import)
    registry = source_registry.LazySourceRegistry(paths)
    monkeypatch.setattr(server, "SOURCES", registry)
    async with Client(server.mcp) as client:
        before = (await client.call_tool("compare_sources", {})).data
    assert set(before["registered"]) == set(paths)
    assert set(before["not_loaded"]) == set(paths)
    assert before["installed"] == []
    assert before["failed"] == []
    assert calls == []
    with pytest.raises(ModuleNotFoundError):
        registry[bad_name]
    # The failed adapter is attempted exactly once; a sibling is still importable.
    assert calls == [paths[bad_name]]
    assert registry[good_name] is not None
    assert calls == [paths[bad_name], paths[good_name]]
    async with Client(server.mcp) as client:
        after = (await client.call_tool("compare_sources", {})).data
    assert after["not_loaded"] == []
    assert set(after["failed"]) == {bad_name}
    assert after["installed"] == [good_name]
    assert after["source_errors"][bad_name]["error_type"] == "ModuleNotFoundError"
    assert paths[bad_name] == after["source_errors"][bad_name]["module"]
    # Repeated access must return cached diagnostics and must not retry import.
    with pytest.raises(source_registry.CachedSourceImportError) as repeated:
        registry[bad_name]
    assert repeated.value.original_exception_type == "ModuleNotFoundError"
    assert repeated.value.original_message == "test-only dependency missing"
    assert calls == [paths[bad_name], paths[good_name]]


def test_resolve_compare_sources_keeps_registered_lazy_and_failed_sources_active(monkeypatch: pytest.MonkeyPatch) -> None:
    name = "wildberries"
    path = BY_NAME[name].module
    registry = source_registry.LazySourceRegistry({name: path})
    monkeypatch.setattr(server, "SOURCES", registry)
    active, missing = server._resolve_compare_sources([name], None)
    assert active == [name] and missing == []
    assert registry.source_state(name)["status"] == "not_loaded"

    def broken_import(module_path: str, package: str | None = None):
        raise ModuleNotFoundError("fixture dependency unavailable")
    monkeypatch.setattr(source_registry.importlib, "import_module", broken_import)
    with pytest.raises(ModuleNotFoundError):
        registry[name]
    active, missing = server._resolve_compare_sources([name], None)
    assert active == [name] and missing == []
    assert name in registry
    assert len(registry) == 1
    assert list(registry) == [name]


@pytest.mark.asyncio
async def test_card_dispatch_propagates_registered_source_import_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(ENV_VAR, raising=False)
    name = "wildberries"
    path = BY_NAME[name].module
    calls: list[str] = []
    def broken_import(module_path: str, package: str | None = None):
        calls.append(module_path)
        raise ModuleNotFoundError("card dependency is missing")
    monkeypatch.setattr(source_registry.importlib, "import_module", broken_import)
    monkeypatch.setattr(server, "SOURCES", source_registry.LazySourceRegistry({name: path}))
    monkeypatch.setattr(server, "_CARD_TOOL_NAMES", {name: "wb_card"})
    with pytest.raises(ModuleNotFoundError, match="card dependency is missing") as error:
        await server._call_card_tool(name, "123")
    assert error.value.source_name == name
    assert error.value.module_path == path
    assert calls == [path]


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
        {"wildberries": SimpleNamespace(wb_card=card_tool)},
    )
    monkeypatch.setattr(server, "_CARD_TOOL_NAMES", {"wildberries": "wb_card"})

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
        {"wildberries": SimpleNamespace(wb_card=immediate_card)},
    )
    monkeypatch.setattr(server, "_CARD_TOOL_NAMES", {"wildberries": "wb_card"})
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
    assert not waiter_entered.is_set(), "the fourth browser task must wait for browser admission"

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
    loop = asyncio.get_running_loop()
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)
    calls: list[str] = []

    async def search_runner(name: str):
        calls.append("search")
        return isolation._format_success_outcome(name, [], "2026-12-28T00:00:00Z", 1)

    async def card_tool(**kwargs):
        calls.append("card")
        return {"items": [{"sku": kwargs["sku_or_path"]}]}

    async def reviews(*, sku_or_path: str, limit: int):
        calls.append("reviews")
        return SimpleNamespace(
            model_dump=lambda **_kwargs: {"reviews": [], "requested_item_id": 123}
        )

    # Ozon has a registered card tool and both search/card/review can fall back
    # to CDP. Wildberries also has wb_card, but its review endpoint is HTTP-only;
    # using WB here would not prove review-path browser-gate admission.
    assert source_route("ozon") == "http_then_cdp"
    assert server._CARD_TOOL_NAMES["ozon"] == "ozon_card"
    assert all(
        isolation._source_uses_browser("ozon", operation=operation)
        for operation in ("search", "card", "review")
    )

    # Patch the globals used by the actual function objects, not a package
    # re-export that may be a different module facade in the test import graph.
    card_globals = server._call_card_tool_unlimited.__globals__
    review_globals = decision_server._review_sample.__globals__
    review_server = review_globals["compare"]
    source_module = SimpleNamespace(ozon_card=card_tool, ozon_reviews=reviews)
    fake_sources = {"ozon": source_module}
    monkeypatch.setitem(card_globals, "SOURCES", fake_sources)
    monkeypatch.setitem(review_server.__dict__, "SOURCES", fake_sources)

    await asyncio.wait_for(isolation.gather_sources(["ozon"], search_runner), timeout=1.0)
    card, _requested_id = await asyncio.wait_for(server._call_card_tool("ozon", "123"), timeout=1.0)
    review = await asyncio.wait_for(decision_server._review_sample("ozon", "123", "123"), timeout=1.0)

    assert card["items"][0]["sku"] == "123"
    assert review["status"] == "ok"
    assert calls == ["search", "card", "reviews"]
    isolation._SOURCE_LIMITERS.pop(loop, None)
    isolation._BROWSER_SOURCE_LIMITERS.pop(loop, None)
''',
    encoding="utf-8",
)

print("BUYWISE browser-worker lazy source registry and unified source limiter patch applied.")
