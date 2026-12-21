# BUYWISE starter

Cloud-first prototype: React/Vite PWA UI → Fastify API → upstream `compare-mcp` over MCP Streamable HTTP.

## Start locally

Requirements: Docker Engine + Docker Compose plugin. The first build may take a while because it installs the complete upstream Python workspace.

1. Copy `.env.example` to `.env`.
2. Generate `MCP_HTTP_AUTH_TOKEN`: `python -c "import secrets; print(secrets.token_urlsafe(32))"` and put it in `.env`.
3. Keep `MCP_HTTP_TENANT_ID=buywise-internal` or set your own internal tenant ID.
4. Run `docker compose up --build`.
5. Open `http://localhost:5173`; API health is `http://localhost:3001/healthz`.
6. Search for `iphone 16 128gb`.

## Current milestone / limitations

- API invokes upstream `compare_prices` and returns raw MCP tool output.
- Browser/CDP workers are not yet configured; sources requiring Chrome may not answer. This is not yet full 51-source coverage.
- Upstream basket totals do not include delivery. Unknown delivery must never be treated as free.
- PostgreSQL and Redis are provisioned but persistence, BullMQ, accounts, AI parsing and basket optimization are not implemented yet.
- MCP credentials stay server-side. Do not expose the MCP service publicly.
- Upstream source and MIT notice are preserved in `vendor/ru-marketplace-mcp/LICENSE`.

Next: verify handshake and live search; normalize results; add source health; async queues; category-aware fan-out; CDP worker pools; delivery-aware basket optimizer.
