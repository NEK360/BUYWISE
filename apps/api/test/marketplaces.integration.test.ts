import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApi } from './support/api-server.js';
import { startMockMcp } from './support/mock-mcp.js';

let mcp: Awaited<ReturnType<typeof startMockMcp>>;

before(async () => { mcp = await startMockMcp(); });
after(async () => { await mcp?.stop(); });
beforeEach(() => mcp.reset());

test('GET /api/marketplaces returns capability metadata and invokes only compare_sources', async () => {
  const api = await startApi(mcp.env);
  try {
    const response = await fetch(`${api.base}/api/marketplaces`);
    assert.equal(response.status, 200);
    const body = await response.json() as Record<string, unknown>;
    assert.deepEqual(body.installed, ['fixture-shop-a', 'fixture-shop-b']);
    assert.deepEqual(body.searchable, ['fixture-shop-a', 'fixture-shop-b']);
    assert.equal(body.liveHealthChecked, false);
    assert.deepEqual(mcp.toolCalls, [{ name: 'compare_sources', args: {} }]);
  } finally { await api.stop(); }
});

test('API maps an upstream authorization rejection without falling through to another tool', async () => {
  const api = await startApi({ ...mcp.env, MCP_HTTP_TENANT_ID: `${mcp.env.MCP_HTTP_TENANT_ID}-wrong` });
  try {
    const response = await fetch(`${api.base}/api/marketplaces`);
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      error: 'Не удалось получить список возможностей источников.',
      code: 'marketplace_unavailable',
    });
    assert.ok(mcp.requestCount > 0, 'configured API attempted its local MCP handshake');
    assert.deepEqual(mcp.toolCalls, [], 'the wrong tenant must be rejected before tools/call');
  } finally { await api.stop(); }
});
