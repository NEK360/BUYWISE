#!/usr/bin/env python3
"""Patch the pinned ru-marketplace-mcp tree with BUYWISE scoped browser handoff.

The upstream helper keeps its public HTTP scope disabled by default because
FastMCP 2026 HTTP requests do not have a stable session id. BUYWISE owns the
authenticated MCP caller and supplies one random, short-lived search-job id.
This patch accepts that id only on compare_prices, carries it through the
async source fan-out, and enables the upstream retained-page helper for WB and
Ozon. No CAPTCHA solver, token replay, fingerprint alteration or auto-clicking
is added: the user must complete the original page manually.
"""
from __future__ import annotations

import json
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


# 1) Give only the authenticated compare_prices call a stable per-search scope.
runtime = "packages/mcp-core/src/mcp_core/runtime.py"
replace_once(
    runtime,
    "from contextlib import asynccontextmanager",
    "from contextlib import asynccontextmanager, contextmanager",
)
replace_once(
    runtime,
    "import os\nimport secrets",
    "import os\nimport re\nimport secrets",
)
replace_once(
    runtime,
    "from dataclasses import dataclass, field\n",
    "from dataclasses import dataclass, field\nfrom contextvars import ContextVar\n",
)
replace_once(
    runtime,
    'STDIO_CLIENT_SCOPE = "stdio-process"\n\n\ndef current_client_scope',
    '''STDIO_CLIENT_SCOPE = "stdio-process"
_EXPLICIT_BROWSER_HANDOFF_SCOPE: ContextVar[str | None] = ContextVar(
    "buywise_browser_handoff_scope", default=None
)
_HANDOFF_SCOPE_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")


@contextmanager
def browser_handoff_scope(scope: str | None):
    """Temporarily bind one authenticated BUYWISE search job to browser leases.

    ContextVars flow into asyncio tasks created by gather_sources, so each
    marketplace gets the same job-owned scope without adding the scope to every
    connector's public tool schema. The caller must be an authenticated
    first-party BUYWISE API process; invalid or caller-sized handles are refused.
    """
    if scope is None:
        yield
        return
    if not isinstance(scope, str) or not _HANDOFF_SCOPE_RE.fullmatch(scope):
        raise ValueError("invalid browser handoff scope")
    token = _EXPLICIT_BROWSER_HANDOFF_SCOPE.set(scope)
    try:
        yield
    finally:
        _EXPLICIT_BROWSER_HANDOFF_SCOPE.reset(token)


def current_client_scope''',
)
replace_once(
    runtime,
    '''    try:
        context = ctx or get_context()
        request = context.request_context''',
    '''    # BUYWISE's authenticated compare tool binds a random per-job scope for
    # the complete async fan-out. It deliberately takes precedence over
    # FastMCP's request-local HTTP session id, which changes on every call.
    explicit_scope = _EXPLICIT_BROWSER_HANDOFF_SCOPE.get()
    if explicit_scope is not None:
        return explicit_scope
    try:
        context = ctx or get_context()
        request = context.request_context''',
)

compare = "packages/compare-connector/src/compare_connector/server.py"
replace_once(
    compare,
    "from mcp_core.runtime import browser_handoff_lifespan, current_client_scope",
    "from mcp_core.runtime import browser_handoff_lifespan, browser_handoff_scope, current_client_scope",
)
replace_once(
    compare,
    '''    ] = None,
    ctx: Context | None = None,
) -> CompareResponse:''',
    '''    ] = None,
    handoff_scope_id: Annotated[
        str | None,
        Field(
            default=None,
            min_length=16,
            max_length=128,
            pattern=r"^[A-Za-z0-9_-]+$",
            description="Internal opaque scope for resuming a user-owned browser challenge; supplied only by BUYWISE.",
        ),
    ] = None,
    ctx: Context | None = None,
) -> CompareResponse:''',
)
replace_once(
    compare,
    '''    return await _compare_prices_core(
        query,
        per_source_limit=per_source_limit,
        sources=sources,
        in_stock_only=in_stock_only,
        sort_by=sort_by,
        eur_rub_rate=eur_rub_rate,
        fit_answer=True,
    )''',
    '''    # HTTP MCP requests are not a stable browser owner across calls. BUYWISE
    # authenticates this internal call and supplies the same random job id when
    # the user resumes after a human challenge. The ContextVar is inherited by
    # gather_sources tasks and never appears in connector arguments or logs.
    with browser_handoff_scope(handoff_scope_id):
        return await _compare_prices_core(
            query,
            per_source_limit=per_source_limit,
            sources=sources,
            in_stock_only=in_stock_only,
            sort_by=sort_by,
            eur_rub_rate=eur_rub_rate,
            fit_answer=True,
        )''',
)

# The upstream WB DOM regression fake must accept the same positional
# wait_ms argument as chrome_cdp.open_page. Without it, the first request raises
# before signalling first_entered and the cache-lock test waits forever.
replace_once(
    "packages/wb-connector/tests/test_dom_decoy_and_selector.py",
    "async def fake_open_page(url: str, **_kwargs: Any):",
    "async def fake_open_page(url: str, *_args: Any, **_kwargs: Any):",
)

# 2) Wildberries rendered DOM fallback: retain the exact page on a visible
# challenge, publish a same-job opaque handoff, and resume the same URL/page.
wb = "packages/wb-connector/src/wb_connector/dom_transport.py"
wb_replacement = '''async def render(url: str, extract_js: str, want: str) -> dict[str, Any]:
    """Open or resume one job-owned WB page, wait, extract, then close when clear.

    Positive CAPTCHA evidence is handed back to the caller only after the
    original page is retained by the bounded browser-handoff registry. The
    page itself is never solved or clicked by automation.
    """
    global _last_nav
    from mcp_core.runtime import current_client_scope
    from mcp_core.transport.browser_handoff import get_handoff_id, has_pending_handoff, read_with_handoff
    from mcp_core.transport.chrome_cdp import NavBlocked
    from playwright.async_api import Error as PlaywrightError

    scope = current_client_scope()
    operation = f"wb_{want}"
    pending = has_pending_handoff(scope=scope, operation=operation, url=url)
    cached = None if pending else _dom_cache.get(url)
    if cached is not None:
        return cached

    async with _dom_lock:
        pending = has_pending_handoff(scope=scope, operation=operation, url=url)
        cached = None if pending else _dom_cache.get(url)
        if cached is not None:
            return cached

        reopened = False
        navigation_attempt = 0
        note: dict[str, Any] = {}
        while True:
            await _gap()

            async def read(page) -> dict[str, Any]:
                if match := detect_challenge_url(getattr(page, "url", "")):
                    return {
                        "raw": "",
                        "probe": {"state": "blocked"},
                        "challenge_type": match.challenge_type,
                        "challenge_reason": match.reason,
                    }
                probe = await _wait_ready(page, want, url)
                raw = await asyncio.wait_for(page.evaluate(extract_js), timeout=30.0)
                challenge_type = None
                challenge_reason = None
                if isinstance(raw, str):
                    try:
                        extracted = json.loads(raw)
                    except json.JSONDecodeError:
                        extracted = None
                    if isinstance(extracted, dict):
                        if match := detect_challenge_page_payload(extracted):
                            challenge_type = match.challenge_type
                            challenge_reason = match.reason
                if probe.get("state") in {"blocked", "challenge"} and not challenge_type:
                    challenge_type = "captcha"
                    challenge_reason = "visible WB browser verification"
                return {
                    "raw": raw if isinstance(raw, str) else "",
                    "probe": probe,
                    "challenge_type": challenge_type,
                    "challenge_reason": challenge_reason,
                }

            try:
                payload, expires_at = await read_with_handoff(
                    url=url,
                    wait_ms=_settings.dom_settle_ms,
                    scope=scope,
                    operation=operation,
                    allowed_hosts=ALLOWED_HOSTS,
                    read=read,
                    challenge=lambda item: item.get("challenge_type"),
                    note_out=note,
                )
            except PlaywrightError as exc:
                # A navigation destroys the old execution context. Reopen the
                # same URL once so the new page is revalidated by open_page;
                # never retry challenges, HTTP blocks, timeouts, or other errors.
                if (
                    navigation_attempt
                    or "Execution context was destroyed, most likely because of a navigation" not in str(exc)
                ):
                    raise
                navigation_attempt += 1
                log_event("wb_dom.navigation_retry", attempt=navigation_attempt)
                continue
            except NavBlocked as exc:
                log_event("wb_dom.nav_blocked", status=exc.status)
                if err := classify_nav_blocked(
                    exc,
                    provider="wb",
                    user_action="Open the BUYWISE verification window, complete the visible WB check manually, then return to BUYWISE and continue this search.",
                ):
                    raise_tool_error(err)
                raise_tool_error(
                    TransportDownError(
                        f"WB refused the page (HTTP {exc.status}) in the scraping-profile Chrome",
                        provider="wb",
                        status_code=exc.status,
                    )
                )
            except TimeoutError:
                raise_tool_error(TransportDownError("WB page did not answer the extractor in time", provider="wb"))
            finally:
                _last_nav = time.monotonic()

            if payload.get("challenge_type"):
                match_type = str(payload["challenge_type"])
                handle = get_handoff_id(scope=scope, operation=operation, url=url) if expires_at else None
                raise_tool_error(
                    ChallengeRequiredError(
                        f"WB requires a person to complete the {match_type} check in the retained browser page. "
                        "Complete the check manually, then continue this same BUYWISE search.",
                        provider="wb",
                        challenge_type=match_type,
                        handoff_expires_at=expires_at,
                        handoff_id=handle,
                        user_action=(
                            "Open the BUYWISE verification window, complete the visible WB check yourself, "
                            "return to BUYWISE and press Continue."
                            if handle
                            else "Open the BUYWISE verification window, complete the visible WB check manually, then return to BUYWISE and continue this search."
                        ),
                    )
                )

            raw = payload.get("raw")
            probe = payload.get("probe") if isinstance(payload.get("probe"), dict) else {}
            if note.get("resumed"):
                payload["_resume"] = note
            if not reopened and want == "search" and _search_grid_is_empty(probe):
                reopened = True
                log_event("wb_dom.empty_reopen")
                continue
            break

    if not isinstance(raw, str) or len(raw.encode()) > MAX_PAYLOAD_BYTES:
        raise_tool_error(ParserDriftError("WB page extractor returned no payload or an oversized one", provider="wb"))
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise_tool_error(
            ParserDriftError(f"WB page extractor returned invalid JSON: {_redact(str(exc))}", provider="wb")
        )
    if not isinstance(data, dict):
        raise_tool_error(ParserDriftError("WB page extractor returned a non-object payload", provider="wb"))
    data["page_says_empty"] = bool(probe.get("empty"))
    if _usable(data, want):
        _dom_cache.set(url, data)
    return data
'''
replace_function(
    wb,
    "async def render(url: str, extract_js: str, want: str) -> dict[str, Any]:",
    "\n\ndef _usable(",
    wb_replacement,
)
# Each connector owns its retained-page registry lifecycle. The comparison
# server has one already; WB must register one as well before read_with_handoff
# can retain the page created by the user's current search.
wb_server = "packages/wb-connector/src/wb_connector/server.py"
replace_once(
    wb_server,
    "from mcp_core.resources import register_reference_resources",
    "from mcp_core.resources import register_reference_resources\nfrom mcp_core.runtime import browser_handoff_lifespan",
)
replace_once(
    wb_server,
    """mcp = FastMCP(
    name="wb-connector",
    version=SERVER_VERSION,
    instructions=(""",
    """mcp = FastMCP(
    name="wb-connector",
    version=SERVER_VERSION,
    lifespan=browser_handoff_lifespan,
    instructions=(""",
)


# The handoff helper normalizes host policies to frozenset; assert the
# security-relevant set rather than the container type in offline fakes.
replace_once(
    "packages/wb-connector/tests/test_dom_search_ready.py",
    "assert allowed_hosts == D.ALLOWED_HOSTS",
    "assert frozenset(allowed_hosts or ()) == frozenset(D.ALLOWED_HOSTS)",
)
replace_once(
    "packages/wb-connector/tests/test_dom_transport.py",
    "        assert allowed_hosts == D.ALLOWED_HOSTS\n        yield page",
    "        assert frozenset(allowed_hosts or ()) == frozenset(D.ALLOWED_HOSTS)\n        yield page",
)
replace_once(
    "packages/wb-connector/tests/test_dom_transport.py",
    "        assert allowed_hosts == D.ALLOWED_HOSTS\n        page = pages[len(opened)]",
    "        assert frozenset(allowed_hosts or ()) == frozenset(D.ALLOWED_HOSTS)\n        page = pages[len(opened)]",
)

# The shared handoff runner is the actual CDP seam. Preserve keyword-only
# wait_ms compatibility and connector-specific browser options across resumes.
handoff = "packages/mcp-core/src/mcp_core/transport/browser_handoff.py"
replace_once(
    handoff,
    "    revealed: bool = False\n",
    "    revealed: bool = False\n    page_options: dict[str, Any] = field(default_factory=dict)\n",
)
replace_once(
    handoff,
    "async with chrome_cdp.open_page(url, wait_ms, allowed_hosts=current.hosts) as page:",
    "async with chrome_cdp.open_page(url, wait_ms=wait_ms, allowed_hosts=current.hosts, **lease.page_options) as page:",
)
replace_once(
    handoff,
    "    allowed_hosts: Collection[str] | None = None,\n    note_out: dict[str, Any] | None = None,",
    "    allowed_hosts: Collection[str] | None = None,\n    page_options: dict[str, Any] | None = None,\n    note_out: dict[str, Any] | None = None,",
)
replace_once(
    handoff,
    "    duration = _duration_s()\n    if not duration or not scope or chrome_cdp.HEADLESS:\n        async with chrome_cdp.open_page(url, wait_ms, allowed_hosts=hosts) as page:",
    "    options = dict(page_options or {})\n    duration = _duration_s()\n    if not duration or not scope or chrome_cdp.HEADLESS:\n        async with chrome_cdp.open_page(url, wait_ms=wait_ms, allowed_hosts=hosts, **options) as page:",
)
replace_once(
    handoff,
    "            hosts=hosts,\n            last_used=now,",
    "            hosts=hosts,\n            page_options=options,\n            last_used=now,",
)
replace_once(
    handoff,
    '    else:\n        resumed = True\n    lease.busy = True',
    '    else:\n        if lease.page_options != options:\n            raise ValueError("browser handoff page options cannot change while a page is retained")\n        resumed = True\n    lease.busy = True',
)

# Tests that were written for the old direct Ozon import now patch the central
# CDP module, which the retained-page helper uses after that import is removed.
replace_once(
    "packages/ozon-connector/tests/test_chrome_compat.py",
    "import pytest\nfrom ozon_connector import server",
    "import pytest\nfrom mcp_core.transport import chrome_cdp\nfrom ozon_connector import server",
)
replace_once(
    "packages/ozon-connector/tests/test_chrome_compat.py",
    'monkeypatch.setattr(server, "open_page", page)',
    'monkeypatch.setattr(chrome_cdp, "open_page", page)',
)
replace_once(
    "packages/ozon-connector/tests/test_chrome_compat.py",
    'monkeypatch.setattr(server, "open_page", blocked_page)',
    'monkeypatch.setattr(chrome_cdp, "open_page", blocked_page)',
)
replace_once(
    "packages/ozon-connector/tests/test_chrome_compat.py",
    '    expected = {"wait_ms": 4000, "allowed_hosts": server.ALLOWED_HOSTS}',
    '    expected = {"wait_ms": 4000, "allowed_hosts": frozenset(server.ALLOWED_HOSTS)}',
)
replace_once(
    "packages/ozon-connector/tests/test_server.py",
    'monkeypatch.setattr(server, "open_page", lambda *args, **kwargs: HangingOpenPage())',
    'monkeypatch.setattr(chrome_cdp, "open_page", lambda *args, **kwargs: HangingOpenPage())',
)
replace_once(
    "packages/marketplace-connector/tests/conformance/test_early_block_handoff.py",
    '    monkeypatch.setattr(server, "_run_sync_bounded", refused_tier1)\n    monkeypatch.setattr(server, "open_page", fake_open_page)\n    monkeypatch.setattr(server, "_min_gap", 0.0)',
    '    monkeypatch.setattr(server, "_run_sync_bounded", refused_tier1)\n    monkeypatch.setattr(chrome_cdp, "open_page", fake_open_page)\n    monkeypatch.setattr(server, "_min_gap", 0.0)',
)

# 3) Ozon CDP fallback: classify a challenge in the same authenticated tab,
# keep it under the compare job scope, and return a typed handoff on 403/HTML.
ozon = "packages/ozon-connector/src/ozon_connector/server.py"
replace_once(
    ozon,
    "from mcp_core.resources import register_reference_resources",
    "from mcp_core.resources import register_reference_resources\nfrom mcp_core.runtime import browser_handoff_lifespan, current_client_scope\nfrom mcp_core.transport.browser_handoff import get_handoff_id, read_with_handoff",
)
replace_once(
    ozon,
    "from mcp_core.transport.chrome_cdp import NavBlocked, cdp_setup_hint, open_page",
    "from mcp_core.transport.chrome_cdp import NavBlocked, cdp_setup_hint",
)
replace_once(
    ozon,
    """mcp = FastMCP(
    name="ozon-connector",
    version=SERVER_VERSION,
    instructions=(""",
    """mcp = FastMCP(
    name="ozon-connector",
    version=SERVER_VERSION,
    lifespan=browser_handoff_lifespan,
    instructions=(""",
)
ozon_browser_module = ROOT / "packages/ozon-connector/src/ozon_connector/browser_fetch.py"
ozon_browser_module.write_text(
    "from __future__ import annotations\n\nimport asyncio\nimport hashlib\nimport json\nfrom typing import Any\n\nasync def cdp_fetch_json(api_url: str, ctx: Any) -> tuple[int, str]:\n    \"\"\"Tier-2: fetch from an owned Ozon tab and retain only a confirmed challenge.\n\n    A retained tab belongs to the authenticated compare_prices search scope.\n    After the person clears the visible check, the same search repeats the same\n    in-page request on the same tab. No CAPTCHA-solving or scripted clicking.\n    \"\"\"\n    from ozon_connector import server as host\n\n    scope = host.current_client_scope(ctx)\n    homepage = \"https://www.ozon.ru/\"\n    # Keep one retained operation per exact composer endpoint within the search.\n    import hashlib\n    operation = \"ozon_composer_\" + hashlib.sha256(api_url.encode(\"utf-8\")).hexdigest()[:20]\n    page_options = {\"ozon_windows_compat\": True} if host._settings.chrome_compat == \"windows\" else {}\n\n    async def _read(page) -> dict[str, Any]:\n        if match := host.detect_challenge_url(getattr(page, \"url\", \"\")):\n            return {\n                \"status\": 403,\n                \"text\": \"\",\n                \"challenge_type\": match.challenge_type,\n                \"challenge_reason\": match.reason,\n            }\n        raw = await asyncio.wait_for(\n            page.evaluate(\n                \"\"\"async (args) => {\n                const url = args.url;\n                const cap = args.cap;\n                const res = await fetch(url, {\n                    credentials: 'include',\n                    redirect: url.includes('/entrypoint-api.bx/') ? 'error' : 'follow',\n                    headers: {\n                        'Accept': 'application/json',\n                        'x-o3-app-name': 'dweb_client',\n                        'x-o3-app-version': 'release_2-7-1',\n                        'x-o3-page-type': 'detail'\n                    }\n                });\n                const reader = res.body.getReader();\n                let total = 0;\n                let chunks = [];\n                while (true) {\n                    const {done, value} = await reader.read();\n                    if (done) break;\n                    total += value.length;\n                    if (total > cap) return JSON.stringify({status: 0, text: 'BODY_CAP_EXCEEDED'});\n                    chunks.push(value);\n                }\n                const buf = new Uint8Array(total);\n                let off = 0;\n                for (const c of chunks) { buf.set(c, off); off += c.length; }\n                return JSON.stringify({status: res.status, text: new TextDecoder().decode(buf)});\n            }\"\"\",\n                {\"url\": api_url, \"cap\": host.MAX_BODY_BYTES},\n            ),\n            timeout=30.0,\n        )\n        result = json.loads(raw) if isinstance(raw, str) else raw\n        status = int(result.get(\"status\", 0))\n        body = result.get(\"text\", \"\")\n        challenge_error = host._challenge.classify_http_challenge(\n            status, body if isinstance(body, str) else \"\", provider=\"ozon\", what=\"composer\", tier=\"cdp\"\n        )\n        return {\n            \"status\": status,\n            \"text\": body if isinstance(body, str) else \"\",\n            \"challenge_type\": challenge_error.challenge_type if challenge_error else None,\n            \"challenge_reason\": str(challenge_error)[:160] if challenge_error else None,\n        }\n\n    try:\n        note: dict[str, Any] = {}\n        async with host._cdp_lock:\n            payload, expires_at = await host.bounded_attempt(\n                host.read_with_handoff(\n                    url=homepage,\n                    wait_ms=4000,\n                    scope=scope,\n                    operation=operation,\n                    allowed_hosts=host.ALLOWED_HOSTS,\n                    page_options=page_options,\n                    read=_read,\n                    challenge=lambda item: item.get(\"challenge_type\"),\n                    note_out=note,\n                ),\n                timeout_s=max(0.01, float(host.TIMEOUT)),\n            )\n        status, body = int(payload.get(\"status\", 0)), str(payload.get(\"text\", \"\"))\n        if payload.get(\"challenge_type\"):\n            handle = host.get_handoff_id(scope=scope, operation=operation, url=homepage) if expires_at else None\n            host.raise_tool_error(\n                host.ChallengeRequiredError(\n                    \"Ozon requires a person to complete its visible browser verification. \"\n                    \"Complete the check manually, then continue this same BUYWISE search.\",\n                    provider=\"ozon\",\n                    challenge_type=str(payload.get(\"challenge_type\") or \"captcha\"),\n                    handoff_expires_at=expires_at,\n                    handoff_id=handle,\n                    user_action=(\n                        \"Open the BUYWISE verification window, complete the visible Ozon check yourself, \"\n                        \"return to BUYWISE and press Continue.\"\n                        if handle\n                        else None\n                    ),\n                )\n            )\n        return status, body\n    except TimeoutError:\n        return 0, f\"CDP timeout after {host.TIMEOUT}s\"\n\n",
    encoding="utf-8",
)

ozon_replacement = '''async def _cdp_fetch_json(api_url: str, ctx: Context | None) -> tuple[int, str]:
    from ozon_connector.browser_fetch import cdp_fetch_json

    return await cdp_fetch_json(api_url, ctx)
'''
replace_function(
    ozon,
    "async def _cdp_fetch_json(api_url: str, ctx: Context | None) -> tuple[int, str]:",
    "\n\n# START_BLOCK_VALIDATED_CACHE",
    ozon_replacement,
)

# 4) Avito's Tier-2 request runs inside Chrome but previously closed the tab
# on a challenge. Retain the same authenticated search page for a user-mediated
# check, then repeat the exact bounded request when BUYWISE resumes the job.
avito = "packages/avito-connector/src/avito_connector/server.py"
replace_once(
    avito,
    "from mcp_core.resources import register_reference_resources",
    "from mcp_core.resources import register_reference_resources\nfrom mcp_core.runtime import browser_handoff_lifespan, current_client_scope\nfrom mcp_core.transport.browser_handoff import get_handoff_id, read_with_handoff",
)
replace_once(
    avito,
    'mcp = FastMCP(\n    name="avito-connector",\n    version=SERVER_VERSION,',
    'mcp = FastMCP(\n    name="avito-connector",\n    version=SERVER_VERSION,\n    lifespan=browser_handoff_lifespan,',
)
avito_browser_module = ROOT / "packages/avito-connector/src/avito_connector/browser_fetch.py"
avito_browser_module.write_text(
    "from __future__ import annotations\n\nimport asyncio\nimport json\nfrom typing import Any\n\nasync def cdp_fetch(url: str, ctx: Any) -> tuple[int, str]:\n    \"\"\"Tier-2 fetch inside the logged-in Avito tab, retaining a human challenge.\n\n    A retained page is owned by the authenticated BUYWISE search-job scope.\n    No challenge solving, scripted clicking, token replay or fingerprint\n    alteration is performed; the user completes the real page manually.\n    \"\"\"\n    from avito_connector import server as host\n\n    scope = host.current_client_scope(ctx)\n    homepage = f\"{host.SITE_BASE}/\"\n    operation = \"avito_search\"\n\n    async def read(page) -> dict[str, Any]:\n        if match := host.detect_challenge_url(getattr(page, \"url\", \"\")):\n            return {\n                \"status\": 403,\n                \"text\": \"\",\n                \"challenge_type\": match.challenge_type,\n                \"challenge_reason\": match.reason,\n            }\n        raw = await asyncio.wait_for(\n            page.evaluate(\n                \"\"\"async (args) => {\n                    const res = await fetch(args.url, {\n                        credentials: 'include',\n                        headers: {'Accept': 'application/json, text/plain, */*'}\n                    });\n                    const reader = res.body.getReader();\n                    let total = 0;\n                    let chunks = [];\n                    while (true) {\n                        const {done, value} = await reader.read();\n                        if (done) break;\n                        total += value.length;\n                        if (total > args.cap) {\n                            return JSON.stringify({status: 0, text: 'BODY_CAP_EXCEEDED'});\n                        }\n                        chunks.push(value);\n                    }\n                    const buf = new Uint8Array(total);\n                    let off = 0;\n                    for (const chunk of chunks) { buf.set(chunk, off); off += chunk.length; }\n                    return JSON.stringify({status: res.status, text: new TextDecoder().decode(buf)});\n                }\"\"\",\n                {\"url\": url, \"cap\": host.MAX_BODY_BYTES},\n            ),\n            timeout=30.0,\n        )\n        result = json.loads(raw) if isinstance(raw, str) else raw\n        status = int(result.get(\"status\", 0))\n        body = result.get(\"text\", \"\")\n        match = host.detect_challenge_html(body) if isinstance(body, str) else None\n        return {\n            \"status\": status,\n            \"text\": body if isinstance(body, str) else \"\",\n            \"challenge_type\": match.challenge_type if match and status in (401, 403) else None,\n            \"challenge_reason\": match.reason if match and status in (401, 403) else None,\n        }\n\n    try:\n        if scope is None:\n            async with host._cdp_lock:\n                async with host.open_page(homepage, wait_ms=4000, allowed_hosts=host.ALLOWED_HOSTS) as page:\n                    payload = await read(page)\n            if payload.get(\"challenge_type\"):\n                host.raise_tool_error(\n                    host.ChallengeRequiredError(\n                        \"Avito requires a person to complete its visible browser verification.\",\n                        provider=\"avito\",\n                        challenge_type=str(payload[\"challenge_type\"]),\n                    )\n                )\n            return int(payload.get(\"status\", 0)), str(payload.get(\"text\", \"\"))\n\n        note: dict[str, Any] = {}\n        async with host._cdp_lock:\n            payload, expires_at = await host.bounded_attempt(\n                host.read_with_handoff(\n                    url=homepage,\n                    wait_ms=4000,\n                    scope=scope,\n                    operation=operation,\n                    allowed_hosts=host.ALLOWED_HOSTS,\n                    read=read,\n                    challenge=lambda item: item.get(\"challenge_type\"),\n                    note_out=note,\n                ),\n                timeout_s=max(0.01, float(host.TIMEOUT)),\n            )\n        if payload.get(\"challenge_type\"):\n            handle = host.get_handoff_id(scope=scope, operation=operation, url=homepage) if expires_at else None\n            host.raise_tool_error(\n                host.ChallengeRequiredError(\n                    \"Avito requires a person to complete its visible browser verification. \"\n                    \"Complete the check manually, then continue this same BUYWISE search.\",\n                    provider=\"avito\",\n                    challenge_type=str(payload.get(\"challenge_type\") or \"captcha\"),\n                    handoff_expires_at=expires_at,\n                    handoff_id=handle,\n                    user_action=(\n                        \"Open the BUYWISE verification window, complete the visible Avito check yourself, \"\n                        \"return to BUYWISE and press Continue.\"\n                        if handle\n                        else \"Open Avito in the BUYWISE browser, complete the check manually, then retry.\"\n                    ),\n                )\n            )\n        return int(payload.get(\"status\", 0)), str(payload.get(\"text\", \"\"))\n    except TimeoutError:\n        return 0, f\"CDP timeout after {host.TIMEOUT}s\"\n\n",
    encoding="utf-8",
)

avito_replacement = '''async def _cdp_fetch(url: str, ctx: Context | None) -> tuple[int, str]:
    from avito_connector.browser_fetch import cdp_fetch

    return await cdp_fetch(url, ctx)
'''
replace_function(
    avito,
    "async def _cdp_fetch(url: str, ctx: Context | None) -> tuple[int, str]:",
    "\n\ndef _looks_like_json(",
    avito_replacement,
)

# 4) A one-time offline test proves an explicit authenticated scope is inherited
# by an asyncio task and is always reset after the compare call.
test_path = ROOT / "packages/mcp-core/tests/test_buywise_handoff_scope.py"
test_path.write_text(
    '''from __future__ import annotations

import asyncio

import pytest

from mcp_core.runtime import browser_handoff_scope, current_client_scope


@pytest.mark.asyncio
async def test_explicit_browser_handoff_scope_flows_to_asyncio_child_tasks_and_resets() -> None:
    assert current_client_scope() is None
    with browser_handoff_scope("buywise-job-scope-1234567890"):
        assert current_client_scope() == "buywise-job-scope-1234567890"
        async def child_scope() -> str | None:
            await asyncio.sleep(0)
            return current_client_scope()

        child = asyncio.create_task(child_scope())
        assert await child == "buywise-job-scope-1234567890"
    assert current_client_scope() is None


@pytest.mark.parametrize("value", ["", "short", "../not-a-scope", "has spaces", "x" * 129])
def test_explicit_browser_handoff_scope_rejects_untrusted_handles(value: str) -> None:
    with pytest.raises(ValueError):
        with browser_handoff_scope(value):
            pass
''',
    encoding="utf-8",
)


snapshot_path = ROOT / "packages/marketplace-connector/tests/fixtures/public_contract.json"
snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
snapshot["compare_prices"]["parameters"]["properties"]["handoff_scope_id"] = {
    "anyOf": [
        {
            "maxLength": 128,
            "minLength": 16,
            "pattern": "^[A-Za-z0-9_-]+$",
            "type": "string",
        },
        {"type": "null"},
    ],
    "default": None,
}
snapshot_path.write_text(
    json.dumps(snapshot, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
    encoding="utf-8",
)


# 5) The headed Preview exposes one physical VNC display. Do not mix browser
# sessions on it: every open_page gets an isolated, ephemeral BrowserContext,
# and the display lock is held for the complete page lifetime (including a
# retained human challenge). A resumed handoff remains inside the same
# open_page/context, while another job cannot replace the visible page.
cleanup_module = ROOT / "packages/mcp-core/src/mcp_core/transport/browser_context_cleanup.py"
cleanup_module.write_text(
    "from __future__ import annotations\n\nimport asyncio\nfrom typing import Any, Callable\n\n\nasync def close_browser_context(\n    context: Any,\n    *,\n    timeout_s: float,\n    log_event: Callable[..., Any],\n    redact_error_text: Callable[[str], str],\n) -> None:\n    \"\"\"Close one owned BrowserContext within a bounded cleanup window.\"\"\"\n    close_task = asyncio.create_task(context.close(), name=\"buywise:close-browser-context\")\n    loop = asyncio.get_running_loop()\n    deadline = loop.time() + timeout_s\n    cancellation_requested = False\n    timed_out = False\n\n    while not close_task.done():\n        remaining = deadline - loop.time()\n        if remaining <= 0:\n            timed_out = True\n            break\n        try:\n            await asyncio.wait({close_task}, timeout=remaining)\n        except asyncio.CancelledError:\n            cancellation_requested = True\n\n    if timed_out and not close_task.done():\n        close_task.cancel()\n        cancel_deadline = loop.time() + min(0.25, timeout_s)\n        while not close_task.done():\n            remaining = cancel_deadline - loop.time()\n            if remaining <= 0:\n                break\n            try:\n                await asyncio.wait({close_task}, timeout=remaining)\n            except asyncio.CancelledError:\n                cancellation_requested = True\n\n    if close_task.done():\n        try:\n            close_task.result()\n        except asyncio.CancelledError:\n            if not timed_out:\n                log_event(\"mcp.browser.context_close_cancelled\", timeout_s=timeout_s)\n        except Exception as exc:\n            log_event(\"mcp.browser.context_close_failed\", error=redact_error_text(str(exc))[:160])\n    else:\n        def consume_late_result(task: asyncio.Task[Any]) -> None:\n            try:\n                task.result()\n            except asyncio.CancelledError:\n                pass\n            except Exception as exc:\n                log_event(\"mcp.browser.context_close_failed\", error=redact_error_text(str(exc))[:160])\n\n        close_task.add_done_callback(consume_late_result)\n\n    if timed_out:\n        log_event(\n            \"mcp.browser.context_close_timeout\",\n            timeout_s=timeout_s,\n            cancellation_completed=close_task.done(),\n        )\n    if cancellation_requested:\n        raise asyncio.CancelledError\n",
    encoding="utf-8",
)

cdp = "packages/mcp-core/src/mcp_core/transport/chrome_cdp.py"
replace_once(
    cdp,
    """@asynccontextmanager
async def get_context() -> AsyncIterator[BrowserContext]:
    \"\"\"Yield the profile's default context, cookies and all.\"\"\"
    async with get_browser() as browser:
        contexts = browser.contexts
        if not contexts:
            raise RuntimeError(f\"No browser contexts on CDP {CDP_URL}. Is Chrome running with --remote-debugging-port?\")
        yield contexts[0]""",
    """@asynccontextmanager
async def get_context() -> AsyncIterator[BrowserContext]:
    \"\"\"Yield a fresh non-persistent context for one owned page/session.\"\"\"
    async with get_browser() as browser:
        isolate = os.environ.get(\"CHROME_ISOLATE_CONTEXTS\", \"\").strip().lower() in {\"1\", \"true\", \"yes\"}
        if isolate:
            context = await browser.new_context()
            try:
                yield context
            finally:
                await close_browser_context(
                    context,
                    timeout_s=_TAB_OP_TIMEOUT_S,
                    log_event=log_event,
                    redact_error_text=redact_error_text,
                )
            return
        contexts = browser.contexts
        if not contexts:
            raise RuntimeError(f\"No browser contexts on CDP {CDP_URL}. Is Chrome running with --remote-debugging-port?\")
        yield contexts[0]""",
)
replace_once(
    cdp,
    "# Main-document statuses that mean the navigation failed.",
    """# BUYWISE Preview has one shared headed display. Hold this lock until the
# owned page closes, including while a user completes a retained challenge.
# This deliberately serializes browser fallback on the Free single-instance plan.
_BUYWISE_BROWSER_PAGE_LOCK = asyncio.Lock()


# Main-document statuses that mean the navigation failed.""",
)

replace_once(
    cdp,
    """        except _CdpConnectTimeout as attach_exc:
            try:
                page = await stack.enter_async_context(_raw_cdp_page(url, wait_ms, **page_options))""",
    """        except _CdpConnectTimeout as attach_exc:
            if os.environ.get(\"CHROME_ISOLATE_CONTEXTS\", \"\").strip().lower() in {\"1\", \"true\", \"yes\"}:
                raise TransportDownError(
                    \"Playwright could not attach to the isolated browser context; refusing the shared-profile raw-CDP fallback.\"
                ) from attach_exc
            try:
                page = await stack.enter_async_context(_raw_cdp_page(url, wait_ms, **page_options))""",
)

replace_once(
    cdp,
    "from mcp_core.errors import ConnectorError, ErrorCode, TransportDownError, raise_tool_error\n",
    "from mcp_core.errors import ConnectorError, ErrorCode, TransportDownError, raise_tool_error\nfrom mcp_core.logging import log_event\nfrom mcp_core.transport.browser_context_cleanup import close_browser_context\n",
)

replace_once(
    cdp,
    "async def open_page(\n    url: str,",
    "async def _open_page_unlocked(\n    url: str,",
)

replace_once(
    cdp,
    "# END_BLOCK_OWNED_NAVIGATION",
    """@asynccontextmanager
async def open_page(
    url: str,
    wait_ms: int = 5000,
    *,
    allowed_hosts: Collection[str] | None,
    navigation_timeout_ms: float | None = None,
    ozon_windows_compat: bool = False,
    wait_for_dom_parsed: bool = False,
) -> AsyncIterator[PageLike]:
    \"\"\"Open one page in the exclusive Preview display and isolated context.\"\"\"
    args = {
        \"wait_ms\": wait_ms,
        \"allowed_hosts\": allowed_hosts,
        \"navigation_timeout_ms\": navigation_timeout_ms,
        \"ozon_windows_compat\": ozon_windows_compat,
        \"wait_for_dom_parsed\": wait_for_dom_parsed,
    }
    single_session = os.environ.get(\"CHROME_SINGLE_BROWSER_SESSION\", \"\").strip().lower() in {\"1\", \"true\", \"yes\"}
    if single_session:
        async with _BUYWISE_BROWSER_PAGE_LOCK:
            async with _open_page_unlocked(url, **args) as page:
                yield page
    else:
        async with _open_page_unlocked(url, **args) as page:
            yield page


# END_BLOCK_OWNED_NAVIGATION""",
)

# Focused offline regressions: contexts are fresh and the one visible VNC
# surface cannot be concurrently occupied by two unrelated browser requests.
isolation_test = ROOT / "packages/mcp-core/tests/test_buywise_preview_browser_isolation.py"
isolation_test.write_text(
    '''from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Any

import pytest

from mcp_core.transport import chrome_cdp


@pytest.mark.asyncio
async def test_preview_get_context_creates_and_closes_a_fresh_context(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeContext:
        def __init__(self) -> None:
            self.closed = False

        async def close(self) -> None:
            self.closed = True

    class FakeBrowser:
        def __init__(self) -> None:
            self.contexts = [object()]
            self.created: list[FakeContext] = []

        async def new_context(self) -> FakeContext:
            context = FakeContext()
            self.created.append(context)
            return context

    browser = FakeBrowser()

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    async with chrome_cdp.get_context() as first:
        assert first is browser.created[0]
        assert not first.closed
    assert first.closed

    async with chrome_cdp.get_context() as second:
        assert second is browser.created[1]
        assert second is not first
        assert not second.closed
    assert second.closed


@pytest.mark.asyncio
async def test_closing_one_request_context_does_not_close_another(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeContext:
        def __init__(self) -> None:
            self.closed = False

        async def close(self) -> None:
            self.closed = True

    class FakeBrowser:
        def __init__(self) -> None:
            self.contexts = [object()]
            self.created: list[FakeContext] = []

        async def new_context(self) -> FakeContext:
            context = FakeContext()
            self.created.append(context)
            return context

    browser = FakeBrowser()
    both_entered = asyncio.Event()
    release = [asyncio.Event(), asyncio.Event()]
    entered: list[FakeContext] = []

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    async def request(index: int) -> None:
        async with chrome_cdp.get_context() as context:
            entered.append(context)
            if len(entered) == 2:
                both_entered.set()
            await release[index].wait()

    first = asyncio.create_task(request(0))
    second = asyncio.create_task(request(1))
    await asyncio.wait_for(both_entered.wait(), timeout=1.0)
    assert entered[0] is not entered[1]

    release[0].set()
    await first
    assert entered[0].closed
    assert not entered[1].closed, "closing request 1 must not affect request 2"

    release[1].set()
    await second
    assert entered[1].closed


@pytest.mark.asyncio
async def test_preview_context_closes_after_source_exception(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeContext:
        closed = False

        async def close(self) -> None:
            self.closed = True

    class FakeBrowser:
        def __init__(self) -> None:
            self.contexts = [object()]
            self.created: list[FakeContext] = []

        async def new_context(self) -> FakeContext:
            context = FakeContext()
            self.created.append(context)
            return context

    browser = FakeBrowser()

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    with pytest.raises(RuntimeError, match="source failed"):
        async with chrome_cdp.get_context():
            raise RuntimeError("source failed")
    assert browser.created[0].closed


@pytest.mark.asyncio
async def test_preview_context_closes_after_cancellation(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeContext:
        closed = False

        async def close(self) -> None:
            self.closed = True

    class FakeBrowser:
        def __init__(self) -> None:
            self.contexts = [object()]
            self.created: list[FakeContext] = []

        async def new_context(self) -> FakeContext:
            context = FakeContext()
            self.created.append(context)
            return context

    browser = FakeBrowser()
    entered = asyncio.Event()
    never = asyncio.Event()

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    async def consume() -> None:
        async with chrome_cdp.get_context():
            entered.set()
            await never.wait()

    task = asyncio.create_task(consume())
    await asyncio.wait_for(entered.wait(), timeout=1.0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert browser.created[0].closed


@pytest.mark.asyncio
async def test_context_close_deadline_does_not_wait_for_a_cancellation_suppressing_close(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(chrome_cdp, "_TAB_OP_TIMEOUT_S", 0.02)

    class FakeContext:
        closed = False

        def __init__(self) -> None:
            self.release = asyncio.Event()
            self.started = asyncio.Event()
            self.finished = asyncio.Event()

        async def close(self) -> None:
            self.started.set()
            try:
                await self.release.wait()
            except asyncio.CancelledError:
                # Model a third-party close coroutine that suppresses cancellation.
                await self.release.wait()
            self.closed = True
            self.finished.set()

    class FakeBrowser:
        def __init__(self) -> None:
            self.contexts = [object()]
            self.created: list[FakeContext] = []

        async def new_context(self) -> FakeContext:
            context = FakeContext()
            self.created.append(context)
            return context

    browser = FakeBrowser()

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    async with chrome_cdp.get_context():
        pass

    context = browser.created[0]
    await asyncio.wait_for(context.started.wait(), timeout=0.1)
    assert not context.finished.is_set(), "the close task should still be stuck after its cancellation was suppressed"

    context.release.set()
    await asyncio.wait_for(context.finished.wait(), timeout=0.2)
    assert context.closed


@pytest.mark.asyncio
async def test_context_close_failure_does_not_mask_the_source_error(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeContext:
        async def close(self) -> None:
            raise OSError("browser context already disconnected")

    class FakeBrowser:
        contexts = [object()]

        async def new_context(self) -> FakeContext:
            return FakeContext()

    browser = FakeBrowser()

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    with pytest.raises(RuntimeError, match="source failed"):
        async with chrome_cdp.get_context():
            raise RuntimeError("source failed")


@pytest.mark.asyncio
async def test_preview_context_closes_after_navigation_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeContext:
        closed = False

        async def close(self) -> None:
            self.closed = True

    class FakeBrowser:
        def __init__(self) -> None:
            self.contexts = [object()]
            self.created: list[FakeContext] = []

        async def new_context(self) -> FakeContext:
            context = FakeContext()
            self.created.append(context)
            return context

    browser = FakeBrowser()

    @asynccontextmanager
    async def fake_get_browser():
        yield browser

    monkeypatch.setattr(chrome_cdp, "get_browser", fake_get_browser)
    monkeypatch.setenv("CHROME_ISOLATE_CONTEXTS", "true")

    async def consume() -> None:
        async with chrome_cdp.get_context():
            await asyncio.sleep(10)

    with pytest.raises(TimeoutError):
        await asyncio.wait_for(consume(), timeout=0.02)
    assert browser.created[0].closed


@pytest.mark.asyncio
async def test_preview_serializes_all_open_pages_on_the_shared_vnc_display(monkeypatch: pytest.MonkeyPatch) -> None:
    active = 0
    peak = 0

    @asynccontextmanager
    async def fake_open_page(url: str, **_kwargs: Any):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        try:
            yield object()
        finally:
            active -= 1

    monkeypatch.setattr(chrome_cdp, "_open_page_unlocked", fake_open_page)
    monkeypatch.setenv("CHROME_SINGLE_BROWSER_SESSION", "true")

    async def visit(path: str) -> None:
        async with chrome_cdp.open_page(
            f"https://shop.example/{path}",
            wait_ms=0,
            allowed_hosts={"shop.example"},
        ):
            await asyncio.sleep(0.02)

    await asyncio.gather(visit("first"), visit("second"))
    assert peak == 1
    assert active == 0
''',
    encoding="utf-8",
)


print("BUYWISE scoped browser handoff and single-session isolation patch applied.")

