import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify, { type FastifyInstance } from 'fastify';
import { McpCallError, type McpCallFailureKind } from '../src/mcp.js';
import { SearchPipeline, type MarketplaceCaller } from '../src/search/pipeline.js';
import { sendSearchPipelineError } from '../src/search/http-contract.js';
import { SearchPipelineError } from '../src/search/types.js';

const INTERNAL_SECRET_SENTINEL = 'BUYWISE_INTERNAL_SECRET_MUST_NOT_LEAK';
const inventory = { installed: ['dns'], searchable: ['dns'] };

type Failure = McpCallFailureKind | 'invalid_response';

interface ExpectedFailure {
  failure: Failure;
  status: number;
  code: string;
  reasonCode?: string;
}

const cases: ExpectedFailure[] = [
  { failure: 'transport_down', status: 503, code: 'marketplace_unavailable', reasonCode: 'mcp_transport_down' },
  { failure: 'timeout', status: 504, code: 'marketplace_unavailable', reasonCode: 'mcp_call_timeout' },
  { failure: 'dns_error', status: 502, code: 'marketplace_unavailable', reasonCode: 'mcp_dns_error' },
  { failure: 'remote_error', status: 502, code: 'marketplace_unavailable', reasonCode: 'mcp_remote_error' },
  { failure: 'invalid_response', status: 502, code: 'invalid_mcp_response' },
];

function controlledCaller(failure: Failure): MarketplaceCaller {
  return {
    configured: true,
    async callTool(name) {
      if (name === 'compare_sources') return inventory;
      if (failure === 'invalid_response') return { offers: [] };

      const error = new McpCallError(failure, 'compare_prices', 1_000);
      // The cause simulates transport diagnostics that must never cross the public HTTP boundary.
      Object.defineProperty(error, 'cause', {
        configurable: true,
        value: new Error(`Authorization: Bearer ${INTERNAL_SECRET_SENTINEL}; upstream socket metadata`),
      });
      throw error;
    },
  };
}

/**
 * This deliberately small Fastify harness exercises the same exported HTTP
 * error sender used by apps/api/src/index.ts. The MCP dependency is controlled
 * locally; this is not a request to the deployed Render API.
 */
async function createHarness(failure: Failure): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const pipeline = new SearchPipeline(controlledCaller(failure), null);

  app.post<{ Body: { query?: unknown } }>('/api/search', async (request, reply) => {
    const query = typeof request.body?.query === 'string' ? request.body.query : 'смартфоны';
    try {
      const result = await pipeline.executeText({ mode: 'text', query, sources: ['dns'] });
      return reply.send(result);
    } catch (error) {
      if (error instanceof SearchPipelineError) {
        return sendSearchPipelineError(reply, error);
      }
      return reply.code(502).send({
        error: 'Не удалось выполнить поиск. Попробуйте ещё раз позже.',
        code: 'search_failed',
      });
    }
  });

  await app.ready();
  return app;
}

for (const item of cases) {
  test(`Fastify POST /api/search returns the public HTTP contract for ${item.failure}`, async () => {
    const app = await createHarness(item.failure);
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/search',
        payload: { query: 'смартфоны' },
      });
      assert.equal(response.statusCode, item.status, item.failure);

      const body = response.json() as Record<string, unknown>;
      assert.equal(body.code, item.code, item.failure);
      assert.equal(typeof body.error, 'string', item.failure);
      if (item.reasonCode) {
        assert.equal(body.reasonCode, item.reasonCode, item.failure);
      } else {
        assert.equal(Object.hasOwn(body, 'reasonCode'), false, item.failure);
      }

      assert.deepEqual(
        Object.keys(body).sort(),
        ['code', 'error', ...(item.reasonCode ? ['reasonCode'] : [])].sort(),
        'public response contains only the documented error fields',
      );
      assert.equal(Object.hasOwn(body, 'offers'), false, 'failed lookup must not masquerade as an empty successful result');
      assert.doesNotMatch(response.body, /BUYWISE_INTERNAL_SECRET_MUST_NOT_LEAK|Authorization: Bearer|upstream socket metadata/);
    } finally {
      await app.close();
    }
  });
}
