import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearActiveSearchJob,
  pollSearchJob,
  readActiveSearchJob,
  saveActiveSearchJob,
  SearchJobPollingError,
  type SearchJobStorage,
} from '../src/searchJobs';

function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function memoryStorage(): SearchJobStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

test('polling retries a temporary network failure and returns the original job result', async () => {
  const seen: string[] = [];
  const delays: number[] = [];
  let now = 0;
  let call = 0;
  const job = await pollSearchJob<{ offers: unknown[] }>('job-1', {
    fetcher: async (path) => {
      seen.push(path);
      call += 1;
      if (call === 1) throw new TypeError('Failed to fetch');
      if (call === 2) return json({ id: 'job-1', status: 'running', result: null, error: null });
      return json({ id: 'job-1', status: 'succeeded', result: { offers: [{ id: 'real-1' }] }, error: null });
    },
    sleep: async (ms) => { delays.push(ms); now += ms; },
    now: () => now,
    maxWaitMs: 20_000,
  });
  assert.equal(job.id, 'job-1');
  assert.equal(job.result?.offers.length, 1);
  assert.deepEqual(seen, [
    '/api/search/jobs/job-1',
    '/api/search/jobs/job-1',
    '/api/search/jobs/job-1',
  ]);
  assert.deepEqual(delays, [2_000, 1_000]);
});

test('polling retries 503 and honours a bounded Retry-After header', async () => {
  const delays: number[] = [];
  let now = 0;
  let call = 0;
  const job = await pollSearchJob('job-2', {
    fetcher: async () => {
      call += 1;
      if (call === 1) return json({ error: 'temporarily unavailable' }, 503, { 'Retry-After': '4' });
      return json({ id: 'job-2', status: 'succeeded', result: { offers: [] }, error: null });
    },
    sleep: async (ms) => { delays.push(ms); now += ms; },
    now: () => now,
    maxWaitMs: 10_000,
  });
  assert.equal(job.status, 'succeeded');
  assert.deepEqual(delays, [4_000]);
});

test('terminal job failure is returned immediately and is not retried', async () => {
  let calls = 0;
  await assert.rejects(
    pollSearchJob('job-3', {
      fetcher: async () => {
        calls += 1;
        return json({
          id: 'job-3', status: 'failed', result: null,
          error: { code: 'marketplace_unavailable', reasonCode: 'mcp_transport_down', message: 'Worker transport did not recover' },
        });
      },
      sleep: async () => {},
      now: () => 0,
      maxWaitMs: 10_000,
    }),
    (error: unknown) => error instanceof SearchJobPollingError
      && error.code === 'marketplace_unavailable' && error.reasonCode === 'mcp_transport_down' && !error.retryable,
  );
  assert.equal(calls, 1);
});

test('job not found is terminal rather than silently starting a new search', async () => {
  await assert.rejects(
    pollSearchJob('job-missing', {
      fetcher: async () => json({ code: 'job_not_found', error: 'Job expired' }, 404),
      sleep: async () => {},
      now: () => 0,
      maxWaitMs: 10_000,
    }),
    (error: unknown) => error instanceof SearchJobPollingError && error.code === 'job_not_found',
  );
});

test('poll interruption preserves a resumable job id in session storage', async () => {
  const storage = memoryStorage();
  const active = { id: 'job-resume', mode: 'text' as const, query: 'смартфоны', createdAt: '2026-12-29T00:00:00.000Z' };
  saveActiveSearchJob(active, storage);
  assert.deepEqual(readActiveSearchJob(storage), active);

  let now = 0;
  await assert.rejects(
    pollSearchJob('job-resume', {
      fetcher: async () => json({ id: 'job-resume', status: 'running', result: null, error: null }),
      sleep: async (ms) => { now += ms; },
      now: () => now,
      intervalMs: 1_000,
      maxWaitMs: 2_500,
    }),
    (error: unknown) => error instanceof SearchJobPollingError
      && error.code === 'search_poll_interrupted' && error.retryable && error.jobId === 'job-resume',
  );
  assert.deepEqual(readActiveSearchJob(storage), active, 'the same job remains available after polling budget expires');
  clearActiveSearchJob(storage);
  assert.equal(readActiveSearchJob(storage), null);
});

test('caller cancellation is not treated as a transient polling network failure', async () => {
  const controller = new AbortController();
  controller.abort(new Error('user cancelled'));
  let calls = 0;
  await assert.rejects(
    pollSearchJob('job-cancel', {
      fetcher: async () => { calls += 1; return json({ id: 'job-cancel', status: 'running', result: null, error: null }); },
      sleep: async () => {},
      now: () => 0,
      signal: controller.signal,
    }),
    (error: unknown) => error instanceof SearchJobPollingError && error.code === 'search_poll_cancelled',
  );
  assert.equal(calls, 0);
});
