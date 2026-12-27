import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInSourceGroups } from '../src/search/source-groups.ts';
import { SearchPipeline } from '../src/search/pipeline.ts';
import type { MarketplaceCaller } from '../src/search/pipeline.ts';

const payload = (sources: string[], offers: any[], extra: Record<string, unknown> = {}) => ({
  offers,
  source_outcomes: sources.map((source) => ({ source, status: 'ok', offers_returned: offers.filter((offer) => offer.source === source).length })),
  sources_queried: sources, sources_ok: sources, complete: true, total_offers: offers.length, warnings: [], ...extra,
});
function synthetic(searchable: string[], respond: (sources: string[], callIndex: number) => unknown | Promise<unknown>) {
  let callIndex = 0, active = 0, maxActive = 0;
  const caller: MarketplaceCaller & { maxActive: () => number } = {
    configured: true, maxActive: () => maxActive,
    async callTool(name, args) {
      if (name === 'compare_sources') return { installed: searchable, searchable, presets: {} };
      const sources = (args.sources as string[] | undefined) ?? [];
      const index = callIndex++; active += 1; maxActive = Math.max(maxActive, active);
      try { return await respond(sources, index); } finally { active -= 1; }
    },
  };
  return caller;
}
const args = { query: 'synthetic product', per_source_limit: 5, in_stock_only: true, sort_by: 'price' };

test('SEARCH-48: missing expected source outcome is synthesized as an error', async () => {
  const caller = synthetic(['alpha', 'beta'], (sources) => payload(sources, [], { source_outcomes: [{ source: 'alpha', status: 'ok', offers_returned: 0 }] }));
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.payload.complete, false);
  assert.equal(result.coverage.sourceErrors, true);
  assert.deepEqual((result.payload.source_outcomes as any[]).map(({ source, status }) => [source, status]).sort(), [['alpha', 'ok'], ['beta', 'error']]);
});

test('SEARCH-48: cheapest comparable is chosen from all final group winners and points into offers', async () => {
  const searchable = Array.from({ length: 10 }, (_, i) => `s${i}`);
  const caller = synthetic(searchable, (sources) => {
    const winner = { source: sources[0], product_id: `p-${sources[0]}`, title: sources[0], price_rub: sources[0] === 's9' ? 100 : 900, in_stock: true };
    return payload(sources, [winner], { cheapest_comparable: { ...winner }, ...(sources.length > 1 ? { total_offers: 2, warnings: ['info:offers_omitted: 1 of 1 offers left out'] } : {}) });
  });
  const result = await compareInSourceGroups(caller, args);
  assert.equal((result.payload.cheapest_comparable as any).source, 's9');
  assert.strictEqual(result.payload.cheapest_comparable, (result.payload.offers as any[]).find((offer) => offer.source === 's9'));
});

test('SEARCH-48: recursion sums terminal totals only, ignoring different parent totals', async () => {
  const caller = synthetic(['a', 'b', 'c', 'd'], (sources) => sources.length > 1
    ? payload(sources, [], { total_offers: sources.length === 4 ? 100 : 40, warnings: [`info:offers_omitted: ${sources.length === 4 ? 100 : 40} of ${sources.length === 4 ? 100 : 40} offers left out`] })
    : payload(sources, [{ source: sources[0], product_id: `p-${sources[0]}`, title: sources[0], price_rub: 10, in_stock: true }], { total_offers: 10, warnings: ['info:offers_omitted: 9 of 10 offers left out'] }));
  const result = await compareInSourceGroups(caller, args);
  assert.deepEqual([result.coverage.truncationRetries, result.coverage.upstreamTotalOffers, result.coverage.receivedOffers, result.coverage.upstreamOmittedOffers], [3, 40, 4, 36]);
});

test('SEARCH-48: singleton truncation across all groups and zero cards remains partial', async () => {
  const caller = synthetic(['a', 'b'], (sources) => sources.length > 1
    ? payload(sources, [], { total_offers: 6, warnings: ['info:offers_omitted: 6 of 6 offers left out'] })
    : payload(sources, [], { total_offers: 3, warnings: ['info:offers_omitted: 3 of 3 offers left out'] }));
  const result = await compareInSourceGroups(caller, args);
  assert.deepEqual([result.coverage.upstreamTotalOffers, result.coverage.receivedOffers, result.coverage.upstreamOmittedOffers], [6, 0, 6]);
  assert.equal(result.coverage.truncated, true); assert.equal(result.payload.complete, false);
});

test('SEARCH-48: a singleton with nonzero upstream total and zero cards is truncated', async () => {
  const result = await compareInSourceGroups(synthetic(['alpha'], (sources) => payload(sources, [], { total_offers: 4 })), args);
  assert.deepEqual([result.coverage.upstreamTotalOffers, result.coverage.receivedOffers, result.coverage.upstreamOmittedOffers], [4, 0, 4]);
  assert.equal(result.coverage.truncated, true); assert.equal(result.payload.complete, false);
});

test('SEARCH-48: shared global limiter caps concurrent searches at two calls', async () => {
  const caller = synthetic(Array.from({ length: 18 }, (_, i) => `s${i}`), async (sources) => { await new Promise((r) => setTimeout(r, 10)); return payload(sources, []); });
  await Promise.all(Array.from({ length: 3 }, () => compareInSourceGroups(caller, args)));
  assert.ok(caller.maxActive() <= 2, `observed ${caller.maxActive()}`);
});

test('SEARCH-48: full pipeline reports complete when all received cards fail existing stock filter', async () => {
  const offer = { source: 'regard', product_id: 'case', title: 'Чехол для наушников', currency: 'rub', price_rub: 100, in_stock: false };
  const caller: MarketplaceCaller = { configured: true, async callTool(name) { return name === 'compare_sources' ? { installed: ['regard'], searchable: ['regard'], presets: {} } : payload(['regard'], [offer]); } };
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники' });
  assert.deepEqual([result.complete, result.receivedOffers, result.normalizedOffers, result.acceptedOffers, result.returnedOffers], [true, 1, 1, 0, 0]);
  assert.ok(result.warnings.some((warning) => warning.startsWith('no_relevant_offers_after_filters:')));
});

test('SEARCH-48: duplicate requested sources are fetched/count once and distinct cards remain', async () => {
  const caller = synthetic(['alpha', 'beta'], (sources) => payload(sources, sources.map((source) => ({ source, product_id: source, title: source, price_rub: 50, in_stock: true }))));
  const result = await compareInSourceGroups(caller, args, ['alpha', 'alpha', 'beta', 'ALPHA']);
  assert.deepEqual([result.coverage.upstreamTotalOffers, result.coverage.receivedOffers, (result.payload.source_outcomes as any[]).length], [2, 2, 2]);
  assert.deepEqual(result.payload.sources_queried, ['alpha', 'beta']);
});

test('SEARCH-48: failed group does not drop successful cards or leak raw exception', async () => {
  const caller = synthetic(Array.from({ length: 10 }, (_, i) => `s${i}`), (sources) => sources.includes('s9') ? Promise.reject(new Error('private exception')) : payload(sources, [{ source: 's0', product_id: 'good', title: 'Good', price_rub: 30, in_stock: true }]));
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.payload.complete, false); assert.equal(result.coverage.sourceErrors, true);
  assert.ok((result.payload.offers as any[]).some((offer) => offer.product_id === 'good'));
  assert.equal(JSON.stringify(result.payload).includes('private exception'), false);
});

test('SEARCH-48: incompatible upstream counters mark coverage erroneous', async () => {
  const result = await compareInSourceGroups(synthetic(['alpha'], (sources) => payload(sources, [{ source: 'alpha', product_id: 'one' }], { total_offers: 0, source_outcomes: [{ source: 'alpha', status: 'ok', offers_returned: 3 }] })), args);
  assert.equal(result.payload.complete, false); assert.equal(result.coverage.sourceErrors, true);
  assert.ok((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')));
});

test('SEARCH-48: empty searchable inventory never launches an unscoped request', async () => {
  const caller = synthetic([], (sources) => payload(sources, []));
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.payload.complete, false); assert.equal(result.coverage.sourceErrors, true); assert.equal(caller.maxActive(), 0);
});

test('SEARCH-48: legacy fallback deduplicates source IDs and marks missing outcomes partial', async () => {
  const calls: string[][] = [];
  const caller: MarketplaceCaller = { configured: true, async callTool(name, args) {
    if (name === 'compare_sources') throw new Error('optional helper absent');
    calls.push(args.sources as string[]);
    return payload([], [], { source_outcomes: [], sources_queried: [], sources_ok: [], complete: true });
  } };
  const result = await compareInSourceGroups(caller, args, ['alpha', 'ALPHA', 'beta']);
  assert.deepEqual(calls, [['alpha', 'beta']]); assert.equal(result.payload.complete, false); assert.equal(result.coverage.sourceErrors, true);
  assert.deepEqual((result.payload.source_outcomes as any[]).map(({ source, status }) => [source, status]), [['alpha', 'error'], ['beta', 'error']]);
});

test('SEARCH-48: abort is propagated before calling compare_prices', async () => {
  const caller = synthetic(['alpha'], (sources) => payload(sources, []));
  const controller = new AbortController(); controller.abort(new Error('synthetic abort'));
  await assert.rejects(compareInSourceGroups(caller, args, undefined, controller.signal), /synthetic abort/);
  assert.equal(caller.maxActive(), 0);
});

test('SEARCH-48: offers attributed outside requested sources are preserved but coverage is partial', async () => {
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(name, args) {
      if (name === 'compare_sources') return { installed: ['alpha'], searchable: ['alpha'], presets: {} };
      return payload(['alpha'], [{ source: 'beta', product_id: 'foreign', title: 'Foreign', price_rub: 1, in_stock: true }], {
        source_outcomes: [{ source: 'alpha', status: 'ok', offers_returned: 0 }],
      });
    },
  };
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.receivedOffers, 1);
  assert.equal((result.payload.offers as any[])[0]?.source, 'beta');
  assert.equal(result.payload.complete, false);
  assert.equal(result.coverage.sourceErrors, true);
});

test('SEARCH-48: malformed or unsafe numeric counters cannot be treated as missing counters', async () => {
  const result = await compareInSourceGroups(synthetic(['alpha'], (sources) => payload(sources, [], {
    total_offers: '9007199254740995',
    source_outcomes: [{ source: 'alpha', status: 'ok', offers_returned: '0' }],
  })), args);
  assert.equal(result.payload.complete, false);
  assert.equal(result.coverage.sourceErrors, true);
  assert.ok((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')));
});
