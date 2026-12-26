/**
 * Test-only MCP server on 127.0.0.1 standing in for upstream compare-mcp.
 * It answers from fixtures generated with the pinned upstream response models
 * and checks arguments against the pinned compare_prices input schema.
 * It never contacts a marketplace. Production code must not import this.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const compareSchema = fixture('mock-mcp-compare-prices-schema.json') as {
  type: 'object'; required: string[]; properties: Record<string, unknown>;
};

export const MOCK_TOKEN = 'mock-token-not-a-secret';
export const MOCK_TENANT = 'mock-tenant';

export const headphones = () => fixture('mock-mcp-compare-headphones.json') as Record<string, any>;

export const structured = (payload: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(payload) }],
  structuredContent: payload as Record<string, unknown>,
});

type Handler = (args: Record<string, unknown>) => CallToolResult | Promise<CallToolResult>;

export async function startMockMcp() {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let requestCount = 0;
  const defaultInventory = { installed: ['fixture-shop-a', 'fixture-shop-b'], searchable: ['fixture-shop-a', 'fixture-shop-b'] };
  const state: { handler: Handler; inventory: { installed: string[]; searchable: string[] } } = {
    handler: () => structured(headphones()), inventory: defaultInventory,
  };

  const http = createServer(async (req, res) => {
    requestCount += 1;
    if (req.headers.authorization !== `Bearer ${MOCK_TOKEN}` || req.headers['x-mcp-tenant'] !== MOCK_TENANT) {
      res.writeHead(401).end();
      return;
    }
    const server = new Server({ name: 'mock-compare-mcp', version: '0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: ['compare_prices', 'compare_from_url', 'compare_basket', 'compare_sources'].map((name) => ({
        name, inputSchema: name === 'compare_prices' ? compareSchema : { type: 'object' as const },
      })),
    }));
    server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const args = params.arguments ?? {};
      toolCalls.push({ name: params.name, args });
      // The web app asks for the source inventory on load; it is not a search.
      if (params.name === 'compare_sources') return structured(state.inventory);
      calls.push({ name: params.name, args });
      const unknown = Object.keys(args).filter((key) => !(key in compareSchema.properties));
      const missing = compareSchema.required.filter((key) => !(key in args));
      if (params.name !== 'compare_prices' || unknown.length || missing.length) {
        return { isError: true, content: [{ type: 'text', text: `mock rejected ${params.name}: ${[...unknown, ...missing]}` }] };
      }
      return state.handler(args);
    });
    // Stateless mode: one transport per HTTP request.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  const { port } = http.address() as { port: number };

  return {
    calls,
    toolCalls,
    get requestCount() { return requestCount; },
    state,
    env: { MCP_URL: `http://127.0.0.1:${port}/mcp`, MCP_HTTP_AUTH_TOKEN: MOCK_TOKEN, MCP_HTTP_TENANT_ID: MOCK_TENANT },
    reset() { calls.length = 0; toolCalls.length = 0; requestCount = 0; state.handler = () => structured(headphones()); state.inventory = defaultInventory; },
    async stop() {
      http.closeAllConnections();
      await new Promise<void>((done) => http.close(() => done()));
    },
  };
}
