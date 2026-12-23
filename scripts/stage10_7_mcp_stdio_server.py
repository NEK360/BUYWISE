"""Launch the pinned upstream compare MCP server with offline source adapters.

This wrapper changes only the source-data boundary. Tool registration, compare
pipeline, response models, MCP stdio runtime, and transport are the upstream
implementations imported from the pinned checkout.
"""

from __future__ import annotations

from types import SimpleNamespace

from compare_connector import server
from compare_connector.__main__ import main
from compare_connector.models_output import MarketOffer


SOURCES = ("mvideo", "nix", "taobao")


def _offline_offers(source: str) -> list[MarketOffer]:
    """Return fixed test-source offers; currency provenance comes from model construction."""
    if source == "mvideo":
        return [
            MarketOffer(
                source="mvideo",
                product_id="stage10-7-case",
                title="Camera BUYWISE provenance sample case",
                currency="rub",
                price_rub=50,
                in_stock=True,
            )
        ]
    if source == "nix":
        # Deliberately omit currency: the upstream model default is RUB, but
        # currency_explicit must remain false under the Stage 10.4 field-set rule.
        return [
            MarketOffer(
                source="nix",
                product_id="stage10-7-default",
                title="Camera BUYWISE provenance sample",
                price_rub=100,
                in_stock=True,
            )
        ]
    if source == "taobao":
        return [
            MarketOffer(
                source="taobao",
                product_id="stage10-7-cny",
                title="Camera BUYWISE provenance sample",
                currency="cny",
                price_native=20,
                in_stock=True,
            )
        ]
    raise ValueError(f"Unexpected offline source: {source}")


async def _test_adapter(source: str, _query: str, _limit: int) -> list[MarketOffer]:
    return _offline_offers(source)


def _install_offline_source_boundary() -> None:
    """Replace only the three source adapters and their installed source handles."""
    server._SEARCH_IMPLS = dict(server._SEARCH_IMPLS)
    for source in SOURCES:
        server._SEARCH_IMPLS[source] = lambda query, limit, _source=source: _test_adapter(_source, query, limit)
    server.SOURCES = {source: SimpleNamespace() for source in SOURCES}


if __name__ == "__main__":
    _install_offline_source_boundary()
    raise SystemExit(main())
