# BUYWISE architecture

- React/Vite SPA served as static files by the Fastify API in production; browser uses same-origin `/api/*` routes only.
- Fastify API validates requests, rate-limits public search calls, parses explicit local search constraints (no LLM configured), and talks to the upstream `compare-mcp` profile through the MCP SDK's Streamable HTTP transport.
- `compare_prices` and `compare_basket` remain the source of real offer matching, rankings and partial-source outcomes. BUYWISE preserves upstream per-store outcomes and does not infer unavailable data.
- `vendor/ru-marketplace-mcp` is a pinned git submodule; do not fork, copy, strip tools, or modify upstream files as part of BUYWISE frontend work. The upstream MIT notice remains present.
- PostgreSQL and authenticated Redis are provisioned in Compose and checked by `/api/status`. They are not yet used for application persistence or queue processing; the user's comparison basket is local browser storage.
- The MCP service is only reachable on the private Compose network and requires bearer auth plus a tenant header. Never publish its HTTP port. The API is bound to host loopback for a separately configured TLS reverse proxy.
- CDP-backed sources are not enabled until an isolated, protected browser worker is deployed and its source health is verified. Presence in upstream is not a claim of live availability.
- Unknown delivery, additional fees, stock status and source observation times remain unknown. The basket UI compares source-reported item totals only and warns that fulfillment costs are excluded.
