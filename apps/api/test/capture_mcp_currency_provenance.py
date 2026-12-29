"""Capture real structuredContent from the pinned upstream server over MCP stdio."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from fastmcp import Client
from fastmcp.client.transports import StdioTransport


TOOL_NAME = "compare_prices"
SOURCES = ["mvideo", "nix", "taobao"]
QUERY = "camera buywise provenance sample"


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser()
    parser.add_argument("--upstream", required=True, type=Path)
    parser.add_argument("--server-wrapper", required=True, type=Path)
    parser.add_argument("--fixture", required=True, type=Path)
    parser.add_argument("--proof", required=True, type=Path)
    return parser


def _verify_payload(payload: dict[str, Any]) -> None:
    if payload.get("complete") is not True:
        raise AssertionError("The deterministic offline compare_prices run must expose complete=true")
    offers = payload.get("offers")
    if not isinstance(offers, list):
        raise AssertionError("MCP structuredContent.offers must be a list")
    by_source = {offer.get("source"): offer for offer in offers if isinstance(offer, dict)}
    if set(by_source) != set(SOURCES):
        raise AssertionError(f"Expected all three source offers in wire result; got {sorted(by_source)}")

    expected = {
        "mvideo": ("rub", True),
        "nix": ("rub", False),
        "taobao": ("cny", True),
    }
    for source, (currency, explicit) in expected.items():
        offer = by_source[source]
        if offer.get("currency") != currency or offer.get("currency_explicit") is not explicit:
            raise AssertionError(f"Unexpected captured provenance for {source}: {offer}")

    cheapest = payload.get("cheapest")
    comparable = payload.get("cheapest_comparable")
    if not isinstance(cheapest, dict) or not isinstance(comparable, dict):
        raise AssertionError("The upstream response must contain cheapest and cheapest_comparable")
    if cheapest.get("source") != "mvideo" or cheapest.get("currency_explicit") is not True:
        raise AssertionError(f"Unexpected captured cheapest offer: {cheapest}")
    if comparable.get("source") != "nix" or comparable.get("currency_explicit") is not False:
        raise AssertionError(f"Unexpected captured cheapest_comparable offer: {comparable}")

    outcomes = payload.get("source_outcomes")
    if not isinstance(outcomes, list) or {item.get("source") for item in outcomes if isinstance(item, dict)} != set(SOURCES):
        raise AssertionError("The captured MCP response has unexpected source_outcomes")
    if any(item.get("status") not in {"ok", "success", "no_offers"} for item in outcomes if isinstance(item, dict)):
        raise AssertionError(f"complete=true conflicts with non-success source_outcomes: {outcomes}")


async def _capture(args: argparse.Namespace) -> None:
    args.fixture.parent.mkdir(parents=True, exist_ok=True)
    args.proof.parent.mkdir(parents=True, exist_ok=True)
    args.fixture.unlink(missing_ok=True)
    args.proof.unlink(missing_ok=True)

    # Pass only the runtime essentials to the child; it has no live-source
    # adapter configured and no marketplace credentials are supplied.
    child_env = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": os.environ.get("HOME", ""),
        "PYTHONUNBUFFERED": "1",
        "MCP_TRANSPORT": "stdio",
        "MCP_PRICE_HISTORY": "0",
        "COMPARE_AUTO_CBR_FX": "0",
    }
    if os.environ.get("VIRTUAL_ENV"):
        child_env["VIRTUAL_ENV"] = os.environ["VIRTUAL_ENV"]

    upstream_sha = subprocess.check_output(
        ["git", "-C", str(args.upstream), "rev-parse", "HEAD"], text=True
    ).strip()
    transport = StdioTransport(
        command=sys.executable,
        args=[str(args.server_wrapper)],
        env=child_env,
        keep_alive=False,
    )
    client = Client(transport, mode="auto", timeout=45)

    async with client:
        tools = await client.list_tools()
        registered = {tool.name for tool in tools}
        if TOOL_NAME not in registered:
            raise AssertionError(f"Upstream MCP server did not register {TOOL_NAME}; tools={sorted(registered)}")
        result = await client.call_tool(
            TOOL_NAME,
            {"query": QUERY, "sources": SOURCES, "per_source_limit": 5},
            raise_on_error=False,
        )
        if result.is_error:
            raise AssertionError(f"MCP {TOOL_NAME} returned isError=true: {result.content}")
        payload = result.structured_content
        if not isinstance(payload, dict):
            raise AssertionError(f"MCP {TOOL_NAME} returned no object structuredContent: {payload!r}")
        _verify_payload(payload)

        # Persist exactly the object returned by Client.call_tool(). Do not
        # recompose the CompareResponse or add/repair fields before writing it.
        fixture_bytes = (json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
        args.fixture.write_bytes(fixture_bytes)

    digest = hashlib.sha256(args.fixture.read_bytes()).hexdigest()
    proof = {
        "source": "result.structured_content from FastMCP Client.call_tool",
        "tool": TOOL_NAME,
        "transport": "stdio / StdioTransport",
        "call_tool_completed": True,
        "is_error": False,
        "structured_content_object": True,
        "upstream_sha": upstream_sha,
        "fixture_sha256": digest,
        "python_version": sys.version.split()[0],
        "uv_version": subprocess.check_output(["uv", "--version"], text=True).strip(),
        "node_version": subprocess.check_output(["node", "--version"], text=True).strip(),
        "runner_label": os.environ.get("STAGE10_7_RUNNER_LABEL", "ubuntu-latest"),
        "runner_os": os.environ.get("ImageOS", "unreported"),
        "runner_image_version": os.environ.get("ImageVersion", "unreported"),
    }
    args.proof.write_text(json.dumps(proof, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(proof, ensure_ascii=False))


def main() -> None:
    asyncio.run(_capture(_parser().parse_args()))


if __name__ == "__main__":
    main()
