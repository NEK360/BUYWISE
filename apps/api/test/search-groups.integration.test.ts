import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInSourceGroups, mergeGroupedOffers } from '../src/search/source-groups.ts';
import { SearchPipeline, type MarketplaceCaller } from '../src/search/pipeline.ts';

interface FakeGroupCaller extends MarketplaceCaller {
  calls: Array<{ name: string; sources: string[] }>;
  active: number;
  maxActive: number;
}

function makePayload(sources: string[], offers: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  const outcomes = sources.map((source) => ({
    source,
    status: 'ok',
    offers_returned: offers.filter((offer) => offer.source === source).length,
  }));
  return {
    offers,
    cheapest: offers[0] ?? null,
    cheapest_comparable: offers[0] ?? null,
    source_outcomes: outcomes,
    sources_queried: sources,
    sources_ok: sources,
    complete: true,
    total_offers: offers.length,
    warnings: [],
    ...extra,
  };
}

function offer(source: string, id: string, title = 'Наушники беспроводные', price = 1000) {
  return {
    source, product_id: id, title, currency: 'rub', price_rub: price,
    in_stock: true, url: `https://${source}.example/item/${id}`,
  };
}

function fakeCaller(
  searchable: string[],
  respond: (sources: string[], args: Record<string, unknown>, signal?: AbortSignal) => unknown | Promise<unknown>,
): FakeGroupCaller {
  const caller: FakeGroupCaller = {
    configured: true,
    calls: [],
    active: 0,
    maxActive: 0,
    async callTool(name, args, _timeoutMs, signal) {
      const sources = Array.isArray(args.sources) ? args.sources.filter((value): value is string => typeof value === 'string') : [];
      caller.calls.push({ name, sources });
      if (name === 'compare_sources') return { installed: searchable, searchable, presets: {} };
      caller.active += 1;
      caller.maxActive = Math.max(caller.maxActive, caller.active);
      try { return await respond(sources, args, signal); }
      finally { caller.active -= 1; }
    },
  };
  return caller;
}

const commonArgs = { query: 'наушники', per_source_limit: 5, in_stock_only: true, sort_by: 'price' };

test('46 upstream offers with 10 received keeps explicit omitted counters and incomplete status', async () => {
  const rows = Array.from({ length: 10 }, (_, index) => offer('shop-a', `p-${index}`, `Наушники модель ${index}`, 1000 + index));
  const caller = fakeCaller(['shop-a'], (sources) => makePayload(sources, rows, {
    total_offers: 46,
    warnings: ['info:offers_omitted: 36 of 46 offers left out from the end of the ranked list'],
  }));
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники' });
  assert.deepEqual([
    result.upstreamTotalOffers, result.receivedOffers, result.upstreamOmittedOffers,
    result.normalizedOffers, result.acceptedOffers, result.rejectedOffers, result.returnedOffers,
  ], [46, 10, 36, 10, 10, 0, 10]);
  assert.equal(result.coverageStatus, 'truncated');
  assert.equal(result.complete, false);
  assert.ok(result.warnings.some((warning) => warning.includes('offers_omitted: 36 of 46')));
});

test('recursive split can recover a matching card that was absent from the truncated parent response', async () => {
  const late = offer('shop-b', 'late-1', 'Наушники искомая модель', 750);
  const caller = fakeCaller(['shop-a', 'shop-b'], (sources) => {
    if (sources.length > 1) return makePayload(sources, [], {
      total_offers: 2,
      warnings: ['info:offers_omitted: 2 of 2 offers left out'],
    });
    const row = sources[0] === 'shop-b' ? late : offer('shop-a', 'early-1', 'Наушники другая модель', 1500);
    return makePayload(sources, [row], { cheapest_comparable: row });
  });
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники искомая модель' });
  assert.ok(caller.calls.filter((call) => call.name === 'compare_prices').some((call) => call.sources.length === 1));
  assert.ok(result.offers.some((row) => row.productId === 'late-1'));
  assert.equal(result.cheapestComparable?.productId, 'late-1');
  assert.ok(result.offers.includes(result.cheapestComparable!));
  assert.equal(result.complete, true);
});

test('group merge deduplicates reliable repeated listings but retains independent no-ID cards', () => {
  const stable = offer('shop-a', 'same', 'Наушники', 1000);
  const noId = { source: 'shop-a', title: 'Наушники без ID', price_rub: 1000 };
  const merged = mergeGroupedOffers([[stable, noId], [{ ...stable }, { ...noId }]]);
  assert.equal(merged.length, 3);
  assert.equal(merged.filter((row) => (row as Record<string, unknown>).product_id === 'same').length, 1);
});

test('a repeated source token is queried and counted once', async () => {
  const caller = fakeCaller(['shop-a', 'shop-b'], (sources) => makePayload(sources, sources.map((source) => offer(source, source))));
  const grouped = await compareInSourceGroups(caller, commonArgs, ['shop-a', 'SHOP-A', 'shop-b', 'shop-a']);
  assert.deepEqual(grouped.payload.sources_queried, ['shop-a', 'shop-b']);
  assert.equal(grouped.coverage.upstreamTotalOffers, 2);
  assert.equal((grouped.payload.source_outcomes as unknown[]).length, 2);
});

test('a source error preserves healthy cards and cannot be reported as complete', async () => {
  const healthy = offer('shop-a', 'ok');
  const caller = fakeCaller(['shop-a', 'shop-b'], (sources) => makePayload(sources, [healthy], {
    source_outcomes: [
      { source: 'shop-a', status: 'ok', offers_returned: 1 },
      { source: 'shop-b', status: 'blocked', offers_returned: 0, error_code: 'challenge_required' },
    ],
    sources_ok: ['shop-a'],
    complete: false,
  }));
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники' });
  assert.equal(result.offers.length, 1);
  assert.equal(result.sourceOutcomes.find((row) => row.source === 'shop-b')?.status, 'blocked');
  assert.equal(result.coverageStatus, 'errors');
  assert.equal(result.complete, false);
});

test('an in-flight synthetic upstream call observes cancellation and releases its concurrency permit', async () => {
  const caller = fakeCaller(Array.from({ length: 18 }, (_, index) => `shop-${index}`), async (_sources, _args, signal) => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 250);
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason ?? new Error('aborted')); }, { once: true });
    });
    return makePayload([], []);
  });
  const controller = new AbortController();
  const running = compareInSourceGroups(caller, commonArgs, undefined, controller.signal);
  setTimeout(() => controller.abort(new Error('synthetic cancellation')), 10);
  await assert.rejects(running, /synthetic cancellation/);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(caller.active, 0);
  assert.ok(caller.maxActive <= 2);
});

test('zero received cards with upstream omission is still a truncated partial result', async () => {
  const caller = fakeCaller(['shop-a'], (sources) => makePayload(sources, [], {
    total_offers: 46,
    warnings: ['info:offers_omitted: 46 of 46 offers left out'],
  }));
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники' });
  assert.equal(result.offers.length, 0);
  assert.equal(result.receivedOffers, 0);
  assert.equal(result.upstreamOmittedOffers, 46);
  assert.equal(result.coverageStatus, 'truncated');
  assert.equal(result.complete, false);
  assert.ok(result.warnings.some((warning) => warning.startsWith('no_offers_received:')));
});

test('local diagnostic record cap is counted separately from upstream omissions', async () => {
  const rows = Array.from({ length: 300 }, (_, index) => offer('shop-a', `bulk-${index}`, `Наушники bulk ${index}`, index + 100));
  const caller = fakeCaller(['shop-a'], (sources) => makePayload(sources, rows, {
    total_offers: 320,
    warnings: ['info:offers_omitted: 20 of 320 offers left out'],
  }));
  let diagnostic: import('../src/search/diagnostics.ts').TextSearchDiagnostics | undefined;
  const result = await new SearchPipeline(caller, null).executeText(
    { mode: 'text', query: 'наушники' }, undefined, (value) => { diagnostic = value; },
  );
  assert.equal(result.receivedOffers, 300);
  assert.equal(result.upstreamOmittedOffers, 20);
  assert.equal(diagnostic?.records.length, 250);
  assert.equal(diagnostic?.recordsTruncated, 50);
  assert.equal(diagnostic?.upstreamOmittedOffers, 20);
  assert.equal(diagnostic?.records.some((record) => 'title' in record || 'url' in record), false);
});

test('legacy fallback warns when compare_sources is absent and cannot claim unscoped completeness', async () => {
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(name, args) {
      if (name === 'compare_sources') throw new Error('optional tool absent');
      const sources = Array.isArray(args.sources) ? args.sources as string[] : ['legacy-shop'];
      return makePayload(sources, [offer(sources[0] ?? 'legacy-shop', 'legacy')], { complete: true });
    },
  };
  const grouped = await compareInSourceGroups(caller, commonArgs);
  assert.equal(grouped.coverage.inventoryAvailable, false);
  assert.equal(grouped.payload.complete, false);
  assert.ok((grouped.payload.warnings as string[]).some((warning) => warning.startsWith('legacy_inventory_unavailable:')));
});

test('legacy fallback preserves scoped results but exposes unavailable inventory in warnings', async () => {
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(name, args) {
      if (name === 'compare_sources') throw new Error('optional tool absent');
      const sources = args.sources as string[];
      return makePayload(sources, [offer(sources[0]!, 'scoped')], { complete: true });
    },
  };
  const grouped = await compareInSourceGroups(caller, commonArgs, ['legacy-shop']);
  assert.equal(grouped.payload.complete, true);
  assert.ok((grouped.payload.warnings as string[]).some((warning) => warning.startsWith('legacy_inventory_unavailable:')));
});
