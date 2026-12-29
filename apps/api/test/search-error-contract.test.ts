import assert from 'node:assert/strict';
import test from 'node:test';
import { McpCallError, type McpCallFailureKind } from '../src/mcp.js';
import { SearchPipeline } from '../src/search/pipeline.js';
import type { SearchTraceContext } from '../src/search/pipeline.js';
import { SearchPipelineError } from '../src/search/types.js';
import { JobStore, runSearchJob } from '../src/search/jobs.js';
import { serializeSearchPipelineError } from '../src/search/http-contract.js';

const inventory = { installed: ['dns'], searchable: ['dns'] };

function makeTrace(events: Array<{ event: string; fields: Record<string, unknown> }>): SearchTraceContext {
  return {
    requestId: 'request-contract-test',
    jobId: 'job-contract-test',
    traceId: 'job-contract-test',
    transportRetryDelaysMs: [],
    onEvent: (event, fields) => events.push({ event, fields }),
  };
}

function pipelineFor(failure: McpCallFailureKind | 'invalid_response'): SearchPipeline {
  return new SearchPipeline({
    configured: true,
    callTool: async (name) => {
      if (name === 'compare_sources') return inventory;
      if (failure === 'invalid_response') return { offers: [] };
      throw new McpCallError(failure, 'compare_prices', 1_000);
    },
  }, null);
}

const contractCases: Array<{ failure: McpCallFailureKind | 'invalid_response'; status: number; code: string }> = [
  { failure: 'transport_down', status: 503, code: 'mcp_transport_down' },
  { failure: 'timeout', status: 504, code: 'mcp_call_timeout' },
  { failure: 'dns_error', status: 502, code: 'mcp_dns_error' },
  { failure: 'remote_error', status: 502, code: 'mcp_remote_error' },
  { failure: 'invalid_response', status: 502, code: 'invalid_mcp_response' },
];

test('pipeline rejects all MCP contract failures with their documented HTTP status and distinct reason', async () => {
  for (const item of contractCases) {
    const events: Array<{ event: string; fields: Record<string, unknown> }> = [];
    const pipeline = pipelineFor(item.failure);
    await assert.rejects(
      () => pipeline.executeText(
        { mode: 'text', query: 'смартфоны', sources: ['dns'] },
        undefined,
        undefined,
        undefined,
        makeTrace(events),
      ),
      (error: unknown) => {
        assert.ok(error instanceof SearchPipelineError);
        assert.equal(error.status, item.status, item.failure);
        assert.equal(error.code, item.code, item.failure);
        const wire = serializeSearchPipelineError(error);
        const reasonCode = item.failure === 'invalid_response' ? undefined : item.code;
        assert.equal(wire.status, item.status, item.failure);
        assert.equal(wire.body.code, reasonCode ? 'marketplace_unavailable' : 'invalid_mcp_response');
        assert.equal(wire.body.reasonCode, reasonCode);
        assert.equal(typeof wire.body.error, 'string');
        return true;
      },
      item.failure,
    );
    if (item.failure === 'timeout') {
      const timeout = events.find((event) => event.event === 'mcp.call.timeout');
      assert.ok(timeout, 'timeout event must be emitted');
      assert.equal(timeout.fields.requestId, 'request-contract-test');
      assert.equal(timeout.fields.jobId, 'job-contract-test');
      assert.equal(timeout.fields.traceId, 'job-contract-test');
    }
  }
});

test('invalid MCP response is a 502 failure, never an empty successful result', async () => {
  await assert.rejects(
    () => pipelineFor('invalid_response').executeText(
      { mode: 'text', query: 'смартфоны', sources: ['dns'] },
      undefined,
      undefined,
      undefined,
      makeTrace([]),
    ),
    (error: unknown) => error instanceof SearchPipelineError
      && error.status === 502
      && error.code === 'invalid_mcp_response',
  );
});

test('failed async job keeps stable public code and detailed MCP reasonCode', async () => {
  const store = new JobStore();
  const created = store.create('text', { mode: 'text', query: 'смартфоны' });
  await runSearchJob(store, created.id, async () => {
    throw new SearchPipelineError(503, 'mcp_transport_down', 'MCP transport disconnected');
  });
  const failed = store.get(created.id);
  assert.equal(failed?.status, 'failed');
  assert.deepEqual(failed?.error, {
    code: 'marketplace_unavailable',
    reasonCode: 'mcp_transport_down',
    message: 'MCP transport disconnected',
  });
});
