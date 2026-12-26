import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { Writable } from 'node:stream';
import { installSafeErrorHandler, SafeFastifyLogController, safeErrorSerializer, safeRequestSerializer } from '../src/safe-error-handler.js';
import { startApi } from './support/api-server.js';
import { startMockMcp } from './support/mock-mcp.js';

function syntheticMarker(...parts: string[]): string { return parts.join(''); }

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
  [syntheticMarker("message"), [syntheticMarker("S60-MESS", "AGE-7ca2"), syntheticMarker("stack-sa", "fe-1"), syntheticMarker("cause-sa", "fe-1"), syntheticMarker("nested-s", "afe-1"), syntheticMarker("property", "-safe-1"), syntheticMarker("nested-p", "roperty-", "safe-1")]],
  [syntheticMarker("stack"), [syntheticMarker("message-", "safe-2"), syntheticMarker("S60-STAC", "K-8bf3"), syntheticMarker("cause-sa", "fe-2"), syntheticMarker("nested-s", "afe-2"), syntheticMarker("property", "-safe-2"), syntheticMarker("nested-p", "roperty-", "safe-2")]],
  [syntheticMarker("cause"), [syntheticMarker("message-", "safe-3"), syntheticMarker("stack-sa", "fe-3"), syntheticMarker("S60-CAUS", "E-915e"), syntheticMarker("nested-s", "afe-3"), syntheticMarker("property", "-safe-3"), syntheticMarker("nested-p", "roperty-", "safe-3")]],
  [syntheticMarker("nested c", "ause"), [syntheticMarker("message-", "safe-4"), syntheticMarker("stack-sa", "fe-4"), syntheticMarker("cause-sa", "fe-4"), syntheticMarker("S60-NEST", "ED-CAUSE", "-36d1"), syntheticMarker("property", "-safe-4"), syntheticMarker("nested-p", "roperty-", "safe-4")]],
  [syntheticMarker("arbitrar", "y proper", "ties"), [syntheticMarker("message-", "safe-5"), syntheticMarker("stack-sa", "fe-5"), syntheticMarker("cause-sa", "fe-5"), syntheticMarker("nested-s", "afe-5"), syntheticMarker("S60-OWN-", "PROPERTY", "-91a0"), syntheticMarker("S60-NEST", "ED-PROPE", "RTY-23dc")]],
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
      for (const marker of [...markers, syntheticMarker("S60-QUER", "Y-SECRET", "-30c1"), syntheticMarker("S60-AUTH", "-SECRET-", "42a8"), syntheticMarker("S60-HEAD", "ER-SECRE", "T-4fe2"), syntheticMarker("S60-BODY", "-SECRET-", "55d7"), syntheticMarker("PRIVATE-", "PATH-ID")]) {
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
  const marker = syntheticMarker("S60-LIFE", "CYCLE-SE", "CRET-7d0", "1");
  try {
    harness.app.addHook('onRequest', async () => { throw new Error(marker); });
    harness.app.get('/lifecycle', async () => ({ ok: true }));
    const response = await harness.app.inject({
      method: 'GET', url: '/lifecycle?secret=S60-LIFECYCLE-QUERY-81e2',
      headers: { [syntheticMarker("x-privat", "e-token")] : syntheticMarker("S60-LIFE", "CYCLE-HE", "ADER-9aa", "4") },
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
  const markers = [syntheticMarker("S60-DIRE", "CT-MESSA", "GE-3c11"), syntheticMarker("S60-DIRE", "CT-STACK", "-49aa"), syntheticMarker("S60-DIRE", "CT-CAUSE", "-5187"), syntheticMarker("S60-DIRE", "CT-NESTE", "D-CAUSA-", "10b2"), syntheticMarker("S60-DIRE", "CT-PROP-", "c6b9"), syntheticMarker("S60-DIRE", "CT-NESTE", "D-PROP-b", "2f0")];
  try {
    const error = makeSyntheticError(markers);
    const unsafeRequest = {
      method: 'GET',
      url: '/internal?api_key=S60-REQ-URL-44d0',
      headers: { authorization: syntheticMarker("Bearer S", "60-REQ-A", "UTH-55a1"), [syntheticMarker("x-api-ke", "y")]: syntheticMarker("S60-REQ-", "HEADER-6", "5b2") },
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
    for (const marker of [...markers, syntheticMarker("S60-REQ-", "URL-44d0"), syntheticMarker("S60-REQ-", "AUTH-55a", "1"), syntheticMarker("S60-REQ-", "HEADER-6", "5b2")]) assert.equal(logs.includes(marker), false);
  } finally {
    await harness.close();
  }
});

test('handled MCP/upstream failure keeps safe route-level logging and response status', async () => {
  const mcp = await startMockMcp();
  const api = await startApi(mcp.env, { captureLogs: true });
  const markers = [syntheticMarker("S60-MCP-", "MESSAGE-", "0a92"), syntheticMarker("S60-MCP-", "STACK-7b", "c1"), syntheticMarker("S60-MCP-", "CAUSE-4a", "d7"), syntheticMarker("S60-MCP-", "PAYLOAD-", "772c")];
  try {
    mcp.state.handler = () => ({ isError: true, content: [{ type: 'text', text: markers.join(' ') }] });
    const response = await fetch(`${api.base}/api/search`, {
      method: 'POST',
      headers: { [syntheticMarker("Content-", "Type")] : syntheticMarker("applicat", "ion/json"), Authorization: syntheticMarker("Bearer S", "60-MCP-H", "EADER-SE", "CRET-902", "d") },
      body: JSON.stringify({ query: 'synthetic upstream failure' }),
    });
    assert.equal(response.status, 502);
    const logs = await api.waitForLog('Marketplace search failed');
    const errorLines = logs.split('\n').filter((line) => line.includes('Marketplace search failed'));
    assert.equal(errorLines.length, 1, 'handled MCP failure has one explicit safe route log');
    const log = JSON.parse(errorLines[0]!) as Record<string, unknown>;
    assert.equal(log.errorType, 'search_pipeline_error');
    for (const marker of [...markers, syntheticMarker("S60-MCP-", "HEADER-S", "ECRET-90", "2d")]) assert.equal(logs.includes(marker), false);
  } finally {
    await api.stop();
    await mcp.stop();
  }
});
