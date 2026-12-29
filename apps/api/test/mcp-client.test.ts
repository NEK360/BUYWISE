import test from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MarketplaceClient, McpCallError, classifyMcpCallFailure } from '../src/mcp.js';

function withMcpEnv<T>(run: () => Promise<T>): Promise<T> {
  const prior = {
    url: process.env.MCP_URL,
    token: process.env.MCP_HTTP_AUTH_TOKEN,
    tenant: process.env.MCP_HTTP_TENANT_ID,
  };
  process.env.MCP_URL = 'https://mcp.invalid/mcp';
  process.env.MCP_HTTP_AUTH_TOKEN = 'test-token-not-a-real-secret';
  process.env.MCP_HTTP_TENANT_ID = 'test-tenant';
  return run().finally(() => {
    if (prior.url === undefined) delete process.env.MCP_URL; else process.env.MCP_URL = prior.url;
    if (prior.token === undefined) delete process.env.MCP_HTTP_AUTH_TOKEN; else process.env.MCP_HTTP_AUTH_TOKEN = prior.token;
    if (prior.tenant === undefined) delete process.env.MCP_HTTP_TENANT_ID; else process.env.MCP_HTTP_TENANT_ID = prior.tenant;
  });
}

test('MCP failure classifier separates timeout from transport disconnect', () => {
  assert.equal(classifyMcpCallFailure(new DOMException('Request timed out', 'TimeoutError')), 'timeout');
  assert.equal(classifyMcpCallFailure(new Error('Request timed out waiting for response')), 'timeout');
  assert.equal(classifyMcpCallFailure(new TypeError('Failed to fetch')), 'transport_down');
  assert.equal(classifyMcpCallFailure(new Error('Fetch is aborted')), 'transport_down');
  assert.equal(classifyMcpCallFailure(new DOMException('Fetch is aborted', 'AbortError')), 'transport_down');
  assert.equal(classifyMcpCallFailure(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })), 'transport_down');
  assert.equal(classifyMcpCallFailure(new Error('upstream tool returned invalid arguments')), 'remote_error');
});

test('transport failure closes stale MCP session, releases its slot, and next call reconnects', async () => withMcpEnv(async () => {
  let clientCount = 0;
  let closedClients = 0;
  let closedTransports = 0;
  const clientFactory = () => {
    clientCount += 1;
    const instance = clientCount;
    return {
      connect: async () => {},
      close: async () => { closedClients += 1; },
      listTools: async () => ({ tools: [] }),
      callTool: async () => {
        if (instance === 1) throw new DOMException('Fetch is aborted', 'AbortError');
        return { isError: false, structuredContent: { sources: ['shop-a'] }, content: [] };
      },
    } as unknown as Client;
  };
  const transportFactory = () => ({
    close: async () => { closedTransports += 1; },
  } as unknown as StreamableHTTPClientTransport);
  const marketplace = new MarketplaceClient(clientFactory, transportFactory);

  await assert.rejects(
    marketplace.callTool('compare_sources', {}),
    (error: unknown) => error instanceof McpCallError && error.kind === 'transport_down' && error.code === 'mcp_transport_down',
  );
  assert.deepEqual(marketplace.concurrencyDiagnostics, { active: 0, waiting: 0 });

  const result = await marketplace.callTool('compare_sources', {});
  assert.deepEqual(result, { sources: ['shop-a'] });
  assert.equal(clientCount, 2);
  assert.equal(closedClients, 1);
  assert.equal(closedTransports, 1);
  assert.deepEqual(marketplace.concurrencyDiagnostics, { active: 0, waiting: 0 });
  await marketplace.close();
}));

test('remote MCP tool error is not misclassified as a network disconnect', async () => withMcpEnv(async () => {
  const clientFactory = () => ({
    connect: async () => {},
    close: async () => {},
    listTools: async () => ({ tools: [] }),
    callTool: async () => ({
      isError: true,
      structuredContent: undefined,
      content: [{ type: 'text', text: 'source tool returned an error' }],
    }),
  } as unknown as Client);
  const transportFactory = () => ({ close: async () => {} } as unknown as StreamableHTTPClientTransport);
  const marketplace = new MarketplaceClient(clientFactory, transportFactory);
  await assert.rejects(
    marketplace.callTool('compare_prices', {}),
    (error: unknown) => error instanceof McpCallError && error.kind === 'remote_error' && error.code === 'mcp_remote_error',
  );
  assert.deepEqual(marketplace.concurrencyDiagnostics, { active: 0, waiting: 0 });
  await marketplace.close();
}));


test('parallel waiters share one failed connection attempt and cannot reset the next session', async () => withMcpEnv(async () => {
  let clientCount = 0;
  let transportCount = 0;
  let failedClientClosed = 0;
  let failedTransportClosed = 0;
  let rejectConnect!: (error: Error) => void;
  const firstConnect = new Promise<void>((_resolve, reject) => { rejectConnect = reject; });

  const clientFactory = () => {
    clientCount += 1;
    const instance = clientCount;
    return {
      connect: async () => {
        if (instance === 1) await firstConnect;
      },
      close: async () => { if (instance === 1) failedClientClosed += 1; },
      listTools: async () => ({ tools: [] }),
      callTool: async () => ({ isError: false, structuredContent: { connectedWith: instance }, content: [] }),
    } as unknown as Client;
  };
  const transportFactory = () => {
    transportCount += 1;
    const instance = transportCount;
    return {
      close: async () => { if (instance === 1) failedTransportClosed += 1; },
    } as unknown as StreamableHTTPClientTransport;
  };

  const marketplace = new MarketplaceClient(clientFactory, transportFactory);
  const first = marketplace.callTool('compare_sources', {});
  const second = marketplace.callTool('compare_prices', {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clientCount, 1, 'parallel callers share the same connectPromise');
  assert.equal(transportCount, 1);
  rejectConnect(new TypeError('Failed to fetch'));
  const failed = await Promise.allSettled([first, second]);
  assert.ok(failed.every((item) => item.status === 'rejected'
    && item.reason instanceof McpCallError
    && item.reason.kind === 'transport_down'));
  assert.equal(failedClientClosed, 1);
  assert.equal(failedTransportClosed, 1);

  const recovered = await marketplace.callTool('compare_sources', {});
  assert.deepEqual(recovered, { connectedWith: 2 });
  assert.equal(clientCount, 2);
  assert.deepEqual(marketplace.concurrencyDiagnostics, { active: 0, waiting: 0 });
  await marketplace.close();
}));


test('MCP failure classifier keeps DNS resolution separate and does not treat arbitrary TypeError as transport', () => {
  assert.equal(classifyMcpCallFailure(Object.assign(new Error('getaddrinfo EAI_AGAIN mcp.example'), { code: 'EAI_AGAIN' })), 'dns_error');
  assert.equal(classifyMcpCallFailure(Object.assign(new Error('getaddrinfo ENOTFOUND mcp.example'), { code: 'ENOTFOUND' })), 'dns_error');
  assert.equal(classifyMcpCallFailure(new TypeError('Cannot read properties of undefined (reading status)')), 'remote_error');
  assert.equal(classifyMcpCallFailure(new TypeError('Failed to fetch')), 'transport_down');
});
