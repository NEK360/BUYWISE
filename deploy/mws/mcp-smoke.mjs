import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = process.env.MCP_HTTP_AUTH_TOKEN;
const tenant = process.env.MCP_HTTP_TENANT_ID;
if (!token || !tenant) {
  throw new Error('MCP smoke test requires the configured token and tenant environment');
}

const transport = new StreamableHTTPClientTransport(
  new URL(process.env.MCP_SMOKE_URL ?? 'http://127.0.0.1:10000/mcp'),
  {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-MCP-Tenant': tenant,
      },
    },
  },
);
const client = new Client(
  { name: 'buywise-mws-smoke', version: '1.0.0' },
  { capabilities: {} },
);

try {
  await client.connect(transport);
  const result = await client.listTools();
  if (!Array.isArray(result.tools) || result.tools.length === 0) {
    throw new Error('MCP tools/list returned no tools');
  }
  process.stdout.write(`MCP initialize + tools/list: PASS (${result.tools.length} tools; no marketplace search executed)\n`);
} finally {
  await client.close().catch(() => undefined);
  await transport.close().catch(() => undefined);
}
