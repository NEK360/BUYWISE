import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MOCK_TOKEN, startMockMcp } from './support/mock-mcp.js';
import { startApi } from './support/api-server.js';

let mcp: Awaited<ReturnType<typeof startMockMcp>>;
let api: Awaited<ReturnType<typeof startApi>>;

before(async () => {
  mcp = await startMockMcp();
  // Missing tenant means MarketplaceClient is deliberately unconfigured; this
  // test must stop before any MCP HTTP request or tool invocation.
  api = await startApi({ ...mcp.env, MCP_HTTP_TENANT_ID: '' });
});
after(async () => { await api?.stop(); await mcp?.stop(); });

test('MCP initialize with a valid bearer token but no tenant is denied before tools/list or tools/call', async () => {
  const client = new Client({ name: 'buywise-missing-tenant-test', version: '1.0.0' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(mcp.env.MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${MOCK_TOKEN}` } },
  });
  let rejection: unknown;
  let requestsAfterInitialize = 0;
  try {
    await client.connect(transport);
  } catch (error) {
    rejection = error;
  } finally {
    requestsAfterInitialize = mcp.requestCount;
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
  assert.ok(rejection instanceof StreamableHTTPError);
  assert.ok([401, 403].includes(rejection.code));
  assert.equal(requestsAfterInitialize, 1, 'only the rejected initialize HTTP request should reach the mock MCP');
  assert.deepEqual(mcp.toolCalls, [], 'authorization rejection must happen before every tool invocation');
});

test('API rejects marketplace inventory access when MCP tenant is absent without contacting MCP', async () => {
  const requestsBefore = mcp.requestCount;
  const response = await fetch(`${api.base}/api/marketplaces`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: 'MCP-поиск не настроен.',
    code: 'mcp_not_configured',
  });
  assert.equal(mcp.requestCount, requestsBefore, 'missing tenant must fail before MCP HTTP');
  assert.deepEqual(mcp.calls, [], 'no MCP tools may be called when tenant is absent');
});
