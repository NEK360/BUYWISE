import test from 'node:test';
import assert from 'node:assert/strict';
import { JobStore, runSearchJob } from '../src/search/jobs.js';
import type { SearchResponse } from '../src/search/types.js';

function result(): SearchResponse {
  return {
    mode: 'text',
    query: 'смартфоны',
    offers: [],
    cheapest: null,
    cheapestComparable: null,
    priceSpreadRub: null,
    sourceOutcomes: [],
    sourcesQueried: [],
    sourcesOk: [],
    complete: false,
    totalOffers: 0,
    warnings: ['source_group_transport_down: one group failed'],
    serverVersion: null,
    checkedAt: new Date().toISOString(),
  };
}

test('async search job continues after requester disconnect and can be fetched by the same job id', async () => {
  const store = new JobStore({ ttlMs: 30_000 });
  const created = store.create('text', { mode: 'text', query: 'смартфоны' });
  let started = false;
  let observedSignal: AbortSignal | undefined;
  let finish!: (value: SearchResponse) => void;

  const background = runSearchJob(store, created.id, (signal, setStage) => {
    started = true;
    observedSignal = signal;
    setStage('comparing');
    return new Promise<SearchResponse>((resolve) => { finish = resolve; });
  });

  // Simulate the HTTP requester going away: no request AbortSignal is wired to
  // this process-owned job, so the server keeps running until explicit cancel.
  assert.equal(started, true);
  assert.equal(observedSignal?.aborted, false);
  assert.equal(store.get(created.id)?.status, 'running');

  finish(result());
  await background;

  const fetchedLater = store.get(created.id);
  assert.equal(fetchedLater?.id, created.id);
  assert.equal(fetchedLater?.status, 'succeeded');
  assert.equal(fetchedLater?.result?.query, 'смартфоны');
  assert.equal(fetchedLater?.result?.offers.length, 0);
});

test('explicit job cancellation aborts the server task and leaves no running job', async () => {
  const store = new JobStore();
  const created = store.create('text', { mode: 'text', query: 'смартфоны' });
  let observedSignal: AbortSignal | undefined;
  const background = runSearchJob(store, created.id, (signal) => {
    observedSignal = signal;
    return new Promise<SearchResponse>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled by user')), { once: true });
    });
  });
  assert.equal(store.cancel(created.id), true);
  await background;
  assert.equal(observedSignal?.aborted, true);
  assert.equal(store.get(created.id)?.status, 'cancelled');
});

test('finished and cancelled jobs expire at the configured TTL while active jobs are retained', () => {
  const store = new JobStore({ ttlMs: -1 });
  const active = store.create('text', { mode: 'text', query: 'смартфоны' });
  assert.ok(store.begin(active.id));
  assert.equal(store.get(active.id)?.status, 'running');

  const failed = store.create('text', { mode: 'text', query: 'смартфоны' });
  store.fail(failed.id, { code: 'test_failure', message: 'test failure' });
  assert.equal(store.get(failed.id), null);

  const succeeded = store.create('text', { mode: 'text', query: 'смартфоны' });
  store.succeed(succeeded.id, result());
  assert.equal(store.get(succeeded.id), null);

  assert.equal(store.cancel(active.id), true);
  assert.equal(store.get(active.id), null);
});
