import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer, type Server as HttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

type JsonObject = Record<string, unknown>;
type CaptureProof = {
  source: string;
  tool: string;
  transport: string;
  call_tool_completed: boolean;
  is_error: boolean;
  structured_content_object: boolean;
  upstream_sha: string;
  fixture_sha256: string;
  python_version: string;
  uv_version: string;
  node_version: string;
  runner_label: string;
  runner_os: string;
  runner_image_version: string;
};

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixturePath = process.env.BUYWISE_MCP_CAPTURE_FIXTURE
  ?? resolve(apiDir, 'test/fixtures/mcp-currency-provenance-structured-content.json');
const proofPath = process.env.BUYWISE_MCP_CAPTURE_PROOF;
const expectedUpstreamSha = process.env.BUYWISE_MCP_EXPECTED_UPSTREAM_SHA ?? 'd6d7c78310790b7e2c0f47f7404213f7edca7f58';
const testToken = 'stage10-7-local-integration-token';
const testTenant = 'stage10-7-local-integration-tenant';

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createTcpServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

function makeFixtureMcpServer(getPayload: () => JsonObject, calls: Array<{ name: string; args: unknown }>): Server {
  const server = new Server({ name: 'buywise-captured-structured-content', version: '1.0.0' }, {
    capabilities: { tools: {} },
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{
      name: 'compare_prices',
      description: 'Test-only relay of a captured upstream structuredContent object.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          per_source_limit: { type: 'integer' },
          sources: { type: 'array', items: { type: 'string' } },
          in_stock_only: { type: 'boolean' },
          sort_by: { type: 'string' },
        },
        required: ['query'],
      },
    }],
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    calls.push({ name, args });
    if (name !== 'compare_prices') {
      return { isError: true, content: [{ type: 'text', text: `Unexpected tool: ${name}` }] };
    }
    return {
      content: [{ type: 'text', text: 'Captured upstream structuredContent replayed by the HTTP test adapter.' }],
      structuredContent: structuredClone(getPayload()),
    };
  });
  return server;
}

async function startFixtureMcpBridge(getPayload: () => JsonObject, calls: Array<{ name: string; args: unknown }>): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const app = createMcpExpressApp({ host: '127.0.0.1' });
  app.use((request, response, next) => {
    if (request.header('authorization') !== `Bearer ${testToken}`
      || request.header('x-mcp-tenant') !== testTenant) {
      response.status(401).end();
      return;
    }
    next();
  });
  app.post('/mcp', async (request, response) => {
    const server = makeFixtureMcpServer(getPayload, calls);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      if (!response.headersSent) response.status(500).json({ error: String(error) });
    } finally {
      response.once('close', () => {
        void transport.close();
        void server.close();
      });
    }
  });
  app.get('/mcp', (_request, response) => response.status(405).end());
  app.delete('/mcp', (_request, response) => response.status(405).end());

  const httpServer: HttpServer = createServer(app);
  await new Promise<void>((resolveListen, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolveListen);
  });
  const address = httpServer.address();
  if (!address || typeof address === 'string') throw new Error('Fixture MCP bridge failed to bind a TCP port');
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () => new Promise<void>((resolveClose, reject) => {
      httpServer.close((error) => error ? reject(error) : resolveClose());
    }),
  };
}

async function startApi(mcpUrl: string): Promise<{ base: string; child: ChildProcess; stop: () => Promise<void> }> {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      API_PORT: String(port),
      LOG_LEVEL: 'silent',
      MCP_URL: mcpUrl,
      MCP_HTTP_AUTH_TOKEN: testToken,
      MCP_HTTP_TENANT_ID: testTenant,
      DATABASE_URL: '',
      REDIS_URL: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout?.on('data', (chunk: Buffer) => { logs = (logs + chunk.toString()).slice(-8_000); });
  child.stderr?.on('data', (chunk: Buffer) => { logs = (logs + chunk.toString()).slice(-8_000); });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/healthz`);
      if (response.ok) {
        return {
          base,
          child,
          stop: async () => {
            child.kill('SIGTERM');
            await new Promise<void>((resolveExit) => {
              if (child.exitCode !== null) return resolveExit();
              child.once('exit', () => resolveExit());
              setTimeout(() => { child.kill('SIGKILL'); resolveExit(); }, 3_000).unref();
            });
          },
        };
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  child.kill('SIGKILL');
  throw new Error(`BUYWISE API failed to start: ${String(lastError)}\n${logs}`);
}

function mutateAllProvenance(payload: JsonObject, value: unknown, mode: 'set' | 'delete'): JsonObject {
  const copy = structuredClone(payload);
  const mutate = (offer: unknown) => {
    if (!offer || typeof offer !== 'object' || Array.isArray(offer)) return;
    if (mode === 'delete') delete (offer as JsonObject).currency_explicit;
    else (offer as JsonObject).currency_explicit = value;
  };
  if (Array.isArray(copy.offers)) copy.offers.forEach(mutate);
  mutate(copy.cheapest);
  mutate(copy.cheapest_comparable);
  return copy;
}

function withConfirmedStock(payload: JsonObject): JsonObject {
  const copy = structuredClone(payload);
  const confirm = (offer: unknown) => {
    if (offer && typeof offer === 'object' && !Array.isArray(offer)) (offer as JsonObject).in_stock = true;
  };
  if (Array.isArray(copy.offers)) copy.offers.forEach(confirm);
  confirm(copy.cheapest);
  confirm(copy.cheapest_comparable);
  return copy;
}

function assertCurrencyProvenance(body: JsonObject): void {
  const offers = body.offers as JsonObject[];
  const bySource = new Map(offers.map((offer) => [offer.source, offer]));
  assert.deepEqual([...bySource.keys()].sort(), ['mvideo', 'nix', 'taobao']);
  assert.equal(bySource.get('mvideo')?.currencyExplicit, true);
  assert.equal(bySource.get('nix')?.currencyExplicit, false);
  assert.equal(bySource.get('taobao')?.currencyExplicit, true);
  assert.equal((body.cheapest as JsonObject).source, 'mvideo');
  assert.equal((body.cheapest as JsonObject).currencyExplicit, true);
  assert.equal((body.cheapestComparable as JsonObject).source, 'nix');
  assert.equal((body.cheapestComparable as JsonObject).currencyExplicit, false);
}

function assertAllSlotsUnknown(body: JsonObject): void {
  const offers = body.offers;
  assert.ok(Array.isArray(offers));
  for (const offer of offers) {
    assert.equal((offer as JsonObject).currencyExplicit, null);
  }
  const cheapest = body.cheapest as JsonObject | null;
  const cheapestComparable = body.cheapestComparable as JsonObject | null;
  assert.ok(cheapest && Object.hasOwn(cheapest, 'currencyExplicit'));
  assert.ok(cheapestComparable && Object.hasOwn(cheapestComparable, 'currencyExplicit'));
  assert.equal(cheapest.currencyExplicit, null);
  assert.equal(cheapestComparable.currencyExplicit, null);
}

async function postSearch(base: string, query: string): Promise<JsonObject> {
  const response = await fetch(`${base}/api/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, sources: ['mvideo', 'nix', 'taobao'] }),
  });
  const body = await response.json() as JsonObject;
  assert.equal(response.status, 200, JSON.stringify(body));
  return body;
}

test('real upstream MCP capture traverses MarketplaceClient, search pipeline, and BUYWISE HTTP JSON', async () => {
  assert.ok(proofPath, 'Set BUYWISE_MCP_CAPTURE_PROOF to the proof produced by the Python Client.call_tool capture step');
  const [fixtureText, proofText] = await Promise.all([
    readFile(fixturePath, 'utf8'),
    readFile(proofPath!, 'utf8'),
  ]);
  const fixture = JSON.parse(fixtureText) as JsonObject;
  const proof = JSON.parse(proofText) as CaptureProof;
  assert.equal(proof.source, 'result.structured_content from FastMCP Client.call_tool');
  assert.equal(proof.tool, 'compare_prices');
  assert.equal(proof.transport, 'stdio / StdioTransport');
  assert.equal(proof.call_tool_completed, true);
  assert.equal(proof.is_error, false);
  assert.equal(proof.structured_content_object, true);
  assert.equal(proof.upstream_sha, expectedUpstreamSha);
  assert.ok(proof.python_version.startsWith('3.12.'), `unexpected Python version ${proof.python_version}`);
  assert.ok(proof.uv_version.startsWith('uv '), `unexpected uv version ${proof.uv_version}`);
  assert.ok(proof.node_version.startsWith('v22.'), `unexpected Node.js version ${proof.node_version}`);
  assert.equal(proof.runner_label, 'ubuntu-latest');
  assert.equal(proof.fixture_sha256, createHash('sha256').update(fixtureText).digest('hex'));
  assert.equal(fixture.complete, true, 'the deterministic offline MCP fixture must preserve complete=true');
  assert.ok(Array.isArray(fixture.offers));
  assert.ok(Array.isArray(fixture.source_outcomes));
  assert.deepEqual((fixture.source_outcomes as JsonObject[]).map((row) => [row.source, row.status]), [
    ['mvideo', 'ok'], ['nix', 'ok'], ['taobao', 'ok'],
  ]);
  const capturedOffer = (fixture.offers as unknown[]).find((offer) => offer && typeof offer === 'object' && !Array.isArray(offer)) as JsonObject | undefined;
  assert.equal(typeof capturedOffer?.title, 'string', 'captured MCP offers must retain a product title');
  const query = capturedOffer!.title as string;

  let activeFixture = fixture;
  const mcpCalls: Array<{ name: string; args: unknown }> = [];
  const bridge = await startFixtureMcpBridge(() => activeFixture, mcpCalls);
  let api: Awaited<ReturnType<typeof startApi>> | null = null;
  try {
    api = await startApi(bridge.url);

    // First response replays the byte-for-byte captured structuredContent object.
    const capturedBody = await postSearch(api.base, query);
    assert.equal(capturedBody.complete, fixture.complete, "BUYWISE must preserve upstream complete on byte-for-byte captured structuredContent replay");
    assert.equal(capturedBody.receivedOffers, (fixture.offers as unknown[]).length);
    assert.deepEqual(capturedBody.sourcesQueried, ['mvideo', 'nix', 'taobao']);
    assert.deepEqual((capturedBody.sourceOutcomes as JsonObject[]).map((row) => [row.source, row.status]), [
      ['mvideo', 'ok'], ['nix', 'ok'], ['taobao', 'ok'],
    ]);
    const capturedOffers = capturedBody.offers as JsonObject[];
    if (capturedOffers.length === 3) assertCurrencyProvenance(capturedBody);
    else {
      assert.equal(capturedOffers.length, 0, 'captured unknown-stock cards must not bypass BUYWISE availability filtering');
      assert.equal(capturedBody.acceptedOffers, 0);
    }

    // The persisted capture has unknown stock on this runner. Clone it only
    // after the exact replay so the currency provenance path can be observed
    // past the existing confirmed-in-stock filter; all captured product and
    // currency fields remain unchanged.
    const provenanceFixture = withConfirmedStock(fixture);
    activeFixture = provenanceFixture;
    const provenanceBody = await postSearch(api.base, query);
    assert.equal(provenanceBody.complete, fixture.complete, "stock confirmation must not change source completeness");
    assertCurrencyProvenance(provenanceBody);

    // Legacy/malformed currency-provenance variants are derived from the
    // captured fixture only after its exact-content replay above.
    for (const variant of [
      { name: 'missing', mode: 'delete' as const, value: undefined },
      { name: 'null', mode: 'set' as const, value: null },
      { name: 'string true', mode: 'set' as const, value: 'true' },
      { name: 'number one', mode: 'set' as const, value: 1 },
    ]) {
      activeFixture = mutateAllProvenance(provenanceFixture, variant.value, variant.mode);
      const body = await postSearch(api.base, query);
      assert.equal(body.complete, fixture.complete, `currency provenance variant ${variant.name} must not change completeness`);
      assertAllSlotsUnknown(body);
    }

    assert.equal(mcpCalls.length, 12, 'each of six HTTP searches probes inventory, then falls back to compare_prices');
    for (let index = 0; index < 6; index += 1) {
      const inventoryProbe = mcpCalls[index * 2];
      const comparison = mcpCalls[index * 2 + 1];
      assert.deepEqual(inventoryProbe, { name: 'compare_sources', args: {} }, `search ${index + 1} must probe the optional inventory tool first`);
      assert.deepEqual(comparison, {
        name: 'compare_prices',
        args: {
          query,
          per_source_limit: 5,
          sources: ['mvideo', 'nix', 'taobao'],
          // Default search keeps unknown-stock offers; stock-only filtering is opt-in.
          in_stock_only: false,
          sort_by: 'price',
        },
      }, `search ${index + 1} must preserve the scoped compare_prices arguments after fallback`);
    }
  } finally {
    if (api) await api.stop();
    await bridge.close();
  }
});
