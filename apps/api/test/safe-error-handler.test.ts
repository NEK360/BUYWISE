import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { Writable } from 'node:stream';
import { installSafeErrorHandler, SafeFastifyLogController, safeErrorSerializer, safeRequestSerializer } from '../src/safe-error-handler.js';
import { startApi } from './support/api-server.js';
import { startMockMcp } from './support/mock-mcp.js';

interface Harness {
  app: ReturnType<typeof Fastify>;
  lines: string[];
  close: () => Promise<void>;
}

function makeHarness(): Harness {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  const app = Fastify({
    logger: {
      level: 'info',
      stream: destination,
      serializers: { err: safeErrorSerializer, req: safeRequestSerializer },
    },
    logController: new SafeFastifyLogController(),
  });
  installSafeErrorHandler(app);
  return { app, lines, close: () => app.close() };
}

function serializedLogs(harness: Harness): string {
  return harness.lines.join('');
}

function makeSyntheticError(markers: string[]): Error & Record<string, unknown> {
  const [message, stack, cause, nestedCause, property, nestedProperty] = markers;
  const err = new Error(message, { cause: new Error(cause, { cause: new Error(nestedCause) }) }) as Error & Record<string, unknown>;
  err.stack = `Error: ${stack}\n    at synthetic fixture`;
  err.statusCode = 418;
  err.api_secret = property;
  err.metadata = { nested: { secret_token: nestedProperty } };
  return err;
}

const errorCases = [
  ['message', ['S60-MESSAGE-7ca2', 'stack-safe-1', 'cause-safe-1', 'nested-safe-1', 'property-safe-1', 'nested-property-safe-1']],
  ['stack', ['message-safe-2', 'S60-STACK-8bf3', 'cause-safe-2', 'nested-safe-2', 'property-safe-2', 'nested-property-safe-2']],
  ['cause', ['message-safe-3', 'stack-safe-3', 'S60-CAUSE-915e', 'nested-safe-3', 'property-safe-3', 'nested-property-safe-3']],
  ['nested cause', ['message-safe-4', 'stack-safe-4', 'cause-safe-4', 'S60-NESTED-CAUSE-36d1', 'property-safe-4', 'nested-property-safe-4']],
  ['arbitrary properties', ['message-safe-5', 'stack-safe-5', 'cause-safe-5', 'nested-safe-5', 'S60-OWN-PROPERTY-91a0', 'S60-NESTED-PROPERTY-23dc']],
] as const;

for (const [field, markers] of errorCases) {
  test(`global fallback omits synthetic data in ${field} and keeps fixed diagnostics`, async () => {
    const harness = makeHarness();
    try {
      harness.app.post('/fallback/:recordId', async () => { throw makeSyntheticError([...markers]); });
      const response = await harness.app.inject({
        method: 'POST',
        url: '/fallback/PRIVATE-PATH-ID?api_key=S60-QUERY-SECRET-30c1',
        headers: {
          authorization: 'Bearer S60-AUTH-SECRET-42a8',
          'x-api-token': 'S60-HEADER-SECRET-4fe2',
        },
        payload: { note: 'S60-BODY-SECRET-55d7' },
      });
      const logs = serializedLogs(harness);
      const rows = logs.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
      const errors = rows.filter((row) => row.event === 'unhandled_http_error');
      assert.equal(response.statusCode, 418, 'safe fallback preserves a valid HTTP error status');
      assert.equal(errors.length, 1, 'the original exception is recorded once by the central handler');
      assert.equal(errors[0]?.errorType, 'error');
      assert.equal(errors[0]?.statusCode, 418);
      assert.equal(errors[0]?.method, 'POST');
      assert.equal(errors[0]?.route, '/fallback/:recordId');
      assert.equal(rows.some((row) => row.msg === 'request errored' || row.msg === 'Unhandled HTTP request error' && row.err), false,
        'Fastify must not emit a second raw-error log');
      const responseBody = response.json() as Record<string, unknown>;
      assert.equal(responseBody.code, 'unhandled_http_error');
      assert.equal(responseBody.message, 'Request could not be completed');
      for (const marker of [...markers, 'S60-QUERY-SECRET-30c1', 'S60-AUTH-SECRET-42a8', 'S60-HEADER-SECRET-4fe2', 'S60-BODY-SECRET-55d7', 'PRIVATE-PATH-ID']) {
        assert.equal(logs.includes(marker), false, `final serialized logger output leaked ${marker}`);
      }
      for (const row of rows) assert.equal('err' in row, false, 'no serialized log row may contain the original exception object');
    } finally {
      await harness.close();
    }
  });
}

test('middleware/lifecycle failures use the same safe fallback before route execution', async () => {
  const harness = makeHarness();
  const marker = 'S60-LIFECYCLE-SECRET-7d01';
  try {
    harness.app.addHook('onRequest', async () => { throw new Error(marker); });
    harness.app.get('/lifecycle', async () => ({ ok: true }));
    const response = await harness.app.inject({
      method: 'GET', url: '/lifecycle?secret=S60-LIFECYCLE-QUERY-81e2',
      headers: { 'x-private-token': 'S60-LIFECYCLE-HEADER-9aa4' },
    });
    const logs = serializedLogs(harness);
    const rows = logs.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(response.statusCode, 500);
    assert.equal(rows.filter((row) => row.event === 'unhandled_http_error').length, 1);
    assert.equal(rows.find((row) => row.event === 'unhandled_http_error')?.errorType, 'error');
    for (const value of [marker, 'S60-LIFECYCLE-QUERY-81e2', 'S60-LIFECYCLE-HEADER-9aa4']) assert.equal(logs.includes(value), false);
  } finally {
    await harness.close();
  }
});

test('Pino/Fastify err serialization is safe even for direct internal logger calls', async () => {
  const harness = makeHarness();
  const markers = ['S60-DIRECT-MESSAGE-3c11', 'S60-DIRECT-STACK-49aa', 'S60-DIRECT-CAUSE-5187', 'S60-DIRECT-NESTED-CAUSA-10b2', 'S60-DIRECT-PROP-c6b9', 'S60-DIRECT-NESTED-PROP-b2f0'];
  try {
    const error = makeSyntheticError(markers);
    const unsafeRequest = {
      method: 'GET',
      url: '/internal?api_key=S60-REQ-URL-44d0',
      headers: { authorization: 'Bearer S60-REQ-AUTH-55a1', 'x-api-key': 'S60-REQ-HEADER-65b2' },
      routeOptions: { url: '/safe/:recordId' },
    };
    harness.app.log.error({ err: error, req: unsafeRequest }, 'synthetic internal error');
    harness.app.log.error(error, 'synthetic direct error');
    new SafeFastifyLogController().headersAlreadySent(error, unsafeRequest as never, {
      statusCode: 500,
      log: harness.app.log,
    } as never);
    const logs = serializedLogs(harness);
    const rows = logs.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, any>);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0]?.err, { type: 'error', message: '[redacted]', stack: '[redacted]' });
    assert.deepEqual(rows[1]?.err, { type: 'error', message: '[redacted]', stack: '[redacted]' });
    for (const marker of [...markers, 'S60-REQ-URL-44d0', 'S60-REQ-AUTH-55a1', 'S60-REQ-HEADER-65b2']) assert.equal(logs.includes(marker), false);
  } finally {
    await harness.close();
  }
});

test('handled MCP/upstream failure keeps safe route-level logging and response status', async () => {
  const mcp = await startMockMcp();
  const api = await startApi(mcp.env, { captureLogs: true });
  const markers = ['S60-MCP-MESSAGE-0a92', 'S60-MCP-STACK-7bc1', 'S60-MCP-CAUSE-4ad7', 'S60-MCP-PAYLOAD-772c'];
  try {
    mcp.state.handler = () => ({ isError: true, content: [{ type: 'text', text: markers.join(' ') }] });
    const response = await fetch(`${api.base}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer S60-MCP-HEADER-SECRET-902d' },
      body: JSON.stringify({ query: 'synthetic upstream failure' }),
    });
    assert.equal(response.status, 502);
    const logs = await api.waitForLog('Marketplace search failed');
    const errorLines = logs.split('\n').filter((line) => line.includes('Marketplace search failed'));
    assert.equal(errorLines.length, 1, 'handled MCP failure has one explicit safe route log');
    const log = JSON.parse(errorLines[0]!) as Record<string, unknown>;
    assert.equal(log.errorType, 'search_pipeline_error');
    for (const marker of [...markers, 'S60-MCP-HEADER-SECRET-902d']) assert.equal(logs.includes(marker), false);
  } finally {
    await api.stop();
    await mcp.stop();
  }
});
