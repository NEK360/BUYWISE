# BUYWISE ADR-001
- Cloud-first; browser communicates only with BUYWISE API.
- Node.js 22 + TypeScript + Fastify for product API.
- Python `compare-mcp` remains separate and is called via MCP Streamable HTTP.
- MCP bearer token and tenant ID are server-side secrets.
- Use `compare_prices` per item. For cross-category baskets, BUYWISE orchestrates per-item source sets because upstream `compare_basket` applies one shared source set to all items.
- PostgreSQL is source of truth; Redis is cache, locks and queue backend.
- Chrome CDP sources require isolated browser worker pools; not enabled in the first smoke-test stack.
- Unknown delivery fee is never assumed to be zero.
