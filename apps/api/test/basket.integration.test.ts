import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer, type Server as HttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type JsonObject = Record<string, unknown>;
type Call = { name: string; args: JsonObject };

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const token = 'stage13-1-test-token';
const tenant = 'stage13-1-test-tenant';
const calls: Call[] = [];
let responseMode: 'ok' | 'error' = 'ok';
let responsePayload: JsonObject = {};
let api: { base: string; child: ChildProcess; stop: () => Promise<void> };
let bridge: { server: HttpServer; url: string; close: () => Promise<void> };

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createTcpServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((error) => error ? reject(error) : resolvePort(port));
    });
  });
}

async function startMcpBoundary() {
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  app.use((request, response, next) => {
    if (request.header('authorization') !== `Bearer ${token}` || request.header('x-mcp-tenant') !== tenant) {
      response.status(401).end();
      return;
    }
    next();
  });
  app.post('/mcp', async (request, response) => {
    const server = new Server({ name: 'buywise-stage13-1-test-boundary', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
      name: 'compare_basket',
      description: 'Controlled test-only Basket MCP response; no marketplace adapter or network calls.',
      inputSchema: {
        type: 'object',
        properties: {
          items: { type: 'array', items: { type: 'string' } },
          per_source_limit: { type: 'integer' },
          sources: { type: 'array', items: { type: 'string' } },
          in_stock_only: { type: 'boolean' },
          sort_by: { type: 'string' },
        },
        required: ['items'],
      },
    }] }));
    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      calls.push({ name: call.params.name, args: (call.params.arguments ?? {}) as JsonObject });
      if (responseMode === 'error') return { isError: true, content: [{ type: 'text', text: 'controlled test upstream error' }] };
      return {
        content: [{ type: 'text', text: 'controlled synthetic Basket response' }],
        structuredContent: structuredClone(responsePayload),
      };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      if (!response.headersSent) response.status(500).json({ error: String(error) });
    } finally {
      response.once('close', () => { void transport.close(); void server.close(); });
    }
  });
  app.get('/mcp', (_request, response) => response.status(405).end());
  app.delete('/mcp', (_request, response) => response.status(405).end());
  const server = createServer(app);
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('MCP test boundary did not bind');
  return {
    server,
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () => new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose())),
  };
}

async function startApi(mcpUrl: string) {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: apiDir,
    env: { ...process.env, API_PORT: String(port), LOG_LEVEL: 'silent', MCP_URL: mcpUrl, MCP_HTTP_AUTH_TOKEN: token, MCP_HTTP_TENANT_ID: tenant, DATABASE_URL: '', REDIS_URL: '', BUYWISE_TEST_DISABLE_GUEST_DAILY_QUOTA: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => { output = (output + chunk.toString()).slice(-5000); });
  child.stderr?.on('data', (chunk: Buffer) => { output = (output + chunk.toString()).slice(-5000); });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      if ((await fetch(`${base}/healthz`)).ok) return {
        base,
        child,
        stop: async () => {
          child.kill('SIGTERM');
          await new Promise<void>((done) => {
            if (child.exitCode !== null) return done();
            child.once('exit', () => done());
            setTimeout(() => { child.kill('SIGKILL'); done(); }, 3_000).unref();
          });
        },
      };
    } catch { /* wait for listener */ }
    await new Promise((done) => setTimeout(done, 100));
  }
  child.kill('SIGKILL');
  throw new Error(`BUYWISE API failed to start: ${output}`);
}

async function post(items?: unknown, extras: JsonObject = {}) {
  return fetch(`${api.base}/api/basket/compare`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...(items === undefined ? {} : { items }), ...extras }),
  });
}

before(async () => { bridge = await startMcpBoundary(); });
beforeEach(async () => { api = await startApi(bridge.url); });
afterEach(async () => { await api?.stop(); });
after(async () => { await bridge?.close(); });

test('valid Basket API request crosses the actual MarketplaceClient MCP transport and preserves partial plus legacy response fields', async () => {
  calls.length = 0;
  responseMode = 'ok';
  responsePayload = {
    items: [
      { query: 'чай', best_offer: { source: 'shop-a', title: 'Чай', price_rub: 800, in_stock: true }, sources_failed: ['shop-b'] },
      { query: 'кофе', best_offer: null },
    ],
    single_store_totals: [{ source: 'shop-a', complete_coverage: false, total_rub: 800, matched_items: ['чай'], missing_items: ['кофе'] }],
    split_basket_total_rub: 800,
    split_complete: false,
    split_missing_items: ['кофе'],
    warnings: ['partial:test-source-timeout'],
    legacy_unknown_field: 'kept',
  };
  const response = await post(['  чай  ', 'кофе'], { sources: ['shop-a'] });
  assert.equal(response.status, 200);
  const body = await response.json() as { result?: JsonObject };
  assert.deepEqual(body.result, responsePayload);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.name, 'compare_basket');
  assert.deepEqual(calls[0]?.args, {
    items: ['чай', 'кофе'], per_source_limit: 5, sources: ['shop-a'], in_stock_only: false, sort_by: 'price',
  });
});

test('invalid, repeated, case-folded and over-limit queries never cross the MCP boundary', async () => {
  calls.length = 0;
  const badCases: Array<{ items?: unknown; extras?: JsonObject }> = [
    {}, { items: [] }, { items: ['one'] }, { items: ['чай', 3] },
    { items: ['чай', 'кофе', 'товар 3', 'товар 4', 'товар 5', 'товар 6', 'товар 7', 'товар 8', 'товар 9', 'товар 10', 'товар 11', 'товар 12', 'товар 13', 'товар 14', 'товар 15', 'товар 16'] },
    { items: ['чай', 'кофе'], extras: { sources: 'shop-a' } },
  ];
  for (const bad of badCases) {
    const response = await post(bad.items, bad.extras);
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0, 'invalid Basket inputs must not make any upstream tool calls');
});

test('trimmed case-insensitive duplicate Basket inputs return duplicate_items before any MCP call', async () => {
  calls.length = 0;
  const duplicate = await post(['Чай', ' чай ']);
  assert.equal(duplicate.status, 400);
  assert.equal((await duplicate.json() as { code: string }).code, 'duplicate_items');
  assert.equal(calls.length, 0, 'duplicate input must not make marketplace I/O');
});

test('item title length boundary rejects short and overlong values before MCP', async () => {
  calls.length = 0;
  const short = await post(['x', 'чай']);
  assert.equal(short.status, 400);
  const long = await post(['z'.repeat(201), 'чай']);
  assert.equal(long.status, 400);
  assert.equal(calls.length, 0);
});

test('legacy and empty object responses pass through, upstream tool errors become stable API errors, and a later retry still works', async () => {
  calls.length = 0;
  responseMode = 'ok';
  responsePayload = { items: [{ query: 'чай', best_offer: { title: 'legacy tea', price_rub: 10 } }], split_basket_total_rub: 10 };
  const legacy = await post(['чай', 'кофе']);
  assert.equal(legacy.status, 200);
  assert.deepEqual((await legacy.json() as { result: unknown }).result, responsePayload);

  responsePayload = {};
  const empty = await post(['чай', 'кофе']);
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json() as { result: unknown }).result, {});

  responseMode = 'error';
  const failed = await post(['чай', 'кофе']);
  assert.equal(failed.status, 502);
  const failedBody = await failed.json() as { code: string; reasonCode?: string };
  assert.equal(failedBody.code, 'marketplace_unavailable');
  assert.equal(failedBody.reasonCode, 'mcp_remote_error');

  responseMode = 'ok';
  responsePayload = { items: [], warnings: ['retry-after-error'] };
  const retry = await post(['чай', 'кофе']);
  assert.equal(retry.status, 200);
  assert.deepEqual((await retry.json() as { result: unknown }).result, responsePayload);
  assert.equal(calls.length, 4);
});
