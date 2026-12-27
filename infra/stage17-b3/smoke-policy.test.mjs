import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'node:http';
import {
  ALLOWED_API_PATHS,
  ALLOWED_MCP_METHODS,
  assertAllowedApiPath,
  assertAllowedMcpMethod,
  assertInternalHttpUrl,
  assertToolInvocationDisabled,
  hasIpv4DefaultRoute,
  hasIpv6DefaultRoute,
} from './smoke-policy.mjs';

const server = createServer((request, response) => {
  if (request.url === '/unavailable') {
    response.writeHead(503, { connection: 'close' }).end();
    return;
  }
  if (request.url === '/timeout') return;
  response.writeHead(404, { connection: 'close' }).end();
});
let origin;
const listening = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    origin = `http://127.0.0.1:${address.port}`;
    resolve();
  });
});
after(async () => {
  if (server.listening) await new Promise((resolve) => server.close(resolve));
});

test('protocol and API policy are exact allowlists', () => {
  assert.deepEqual(ALLOWED_MCP_METHODS, ['initialize', 'notifications/initialized', 'tools/list']);
  assert.deepEqual(ALLOWED_API_PATHS, ['/healthz', '/api/status', '/api/marketplaces']);
  for (const method of ALLOWED_MCP_METHODS) assert.doesNotThrow(() => assertAllowedMcpMethod(method));
  for (const method of ['tools/call', 'prompts/list', 'resources/list', 'unknown/method']) {
    assert.throws(() => assertAllowedMcpMethod(method));
  }
  for (const pathname of ALLOWED_API_PATHS) assert.doesNotThrow(() => assertAllowedApiPath(pathname));
  for (const pathname of [
    '/api/search', '/api/search/jobs', '/api/basket/compare', '/api/offers/verify',
    '/api/marketplaces/', '/api/marketplaces/compare_sources', '/api/marketplaces?source=wildberries',
    '/api/marketplaces%2fsearch', '//evil.example/api/marketplaces', '/compare_sources', '/',
  ]) {
    assert.throws(() => assertAllowedApiPath(pathname));
  }
  assert.throws(() => assertAllowedMcpMethod('tools/call'));
  assert.throws(() => assertToolInvocationDisabled(), /disabled/);
});

test('service URLs reject redirects-by-url, credentials, query and external hosts', () => {
  assert.equal(assertInternalHttpUrl('http://mcp:8000/mcp', {
    hostname: 'mcp', port: 8000, pathname: '/mcp',
  }).href, 'http://mcp:8000/mcp');
  for (const candidate of [
    'https://mcp:8000/mcp', 'http://mcp:8000/mcp?x=1', 'http://user@mcp:8000/mcp',
    'http://127.0.0.1:8000/mcp', 'http://mcp:8001/mcp', 'http://mcp:8000/other',
    'http://mcp:8000/mcp#fragment',
  ]) {
    assert.throws(() => assertInternalHttpUrl(candidate, { hostname: 'mcp', port: 8000, pathname: '/mcp' }));
  }
});

test('route-table parsers identify default routes', () => {
  assert.equal(hasIpv4DefaultRoute('Iface Destination Gateway Flags RefCnt Use Metric Mask\neth0 00000000 0100000A 0003 0 0 0 00000000'), true);
  assert.equal(hasIpv4DefaultRoute('Iface Destination Gateway Flags RefCnt Use Metric Mask\neth0 0000000A 00000000 0001 0 0 0 00FFFFFF'), false);
  assert.equal(hasIpv6DefaultRoute(`${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00000001 00000000 00000000 00000001 eth0`), true);
  assert.equal(hasIpv6DefaultRoute(`${'1'.repeat(32)} 40 ${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00000001 00000000 00000000 00000001 eth0`), false);
});

test('local mock exercises unavailable and bounded-timeout behavior only', async () => {
  await listening;
  const unavailable = await fetch(`${origin}/unavailable`, { redirect: 'error' });
  assert.equal(unavailable.status, 503);
  await assert.rejects(
    fetch(`${origin}/timeout`, { signal: AbortSignal.timeout(50), redirect: 'error' }),
    { name: 'TimeoutError' },
  );
});
