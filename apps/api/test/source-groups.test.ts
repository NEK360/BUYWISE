import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInSourceGroups, mergeGroupedOffers, SOURCE_GROUP_SIZE } from '../src/search/source-groups.ts';
import type { MarketplaceCaller } from '../src/search/pipeline.ts';
import { SearchPipelineError } from '../src/search/types.ts';

const payload = (sources: string[], offers: unknown[] = [], fields: Record<string, unknown> = {}) => ({
  offers,
  source_outcomes: sources.map((source) => ({ source, status: 'ok', offers_returned: offers.filter((offer) => (offer as { source?: string })?.source === source).length })),
  sources_queried: sources,
  sources_ok: sources,
  complete: true,
  total_offers: offers.length,
  warnings: [],
  ...fields,
});

function fixtureCaller(options: {
  searchable?: string[];
  notInstalled?: string[];
  presets?: Record<string, string[]>;
  inventoryFails?: boolean;
  respond?: (sources: string[], index: number) => unknown | Promise<unknown>;
} = {}): MarketplaceCaller & { calls: Array<{ name: string; args: Record<string, unknown> }>; maxActive: () => number } {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let active = 0;
  let max = 0;
  let compareIndex = 0;
  return {
    configured: true,
    calls,
    maxActive: () => max,
    async callTool(name, args, _timeoutMs, signal) {
      calls.push({ name, args });
      if (signal?.aborted) throw signal.reason;
      if (name === 'compare_sources') {
        if (options.inventoryFails) throw new Error('optional helper unavailable');
        const searchable = options.searchable ?? ['s1', 's2'];
        return { installed: searchable, searchable, not_installed: options.notInstalled ?? [], presets: options.presets ?? {} };
      }
      const sources = Array.isArray(args.sources) ? args.sources as string[] : [];
      const index = compareIndex++;
      active += 1;
      max = Math.max(max, active);
      try {
        return await (options.respond?.(sources, index) ?? payload(sources));
      } finally { active -= 1; }
    },
  };
}

const args = { query: 'synthetic item', per_source_limit: 5, in_stock_only: true, sort_by: 'price' };

// 1. Inventory is unique and every upstream call respects the documented batch limit.
test('1: inventories unique source IDs and batches the requested inventory at nine sources maximum', async () => {
  const searchable = [...Array.from({ length: 24 }, (_, index) => `shop${index}`), 'shop0', 'shop1'];
  const caller = fixtureCaller({ searchable });
  const result = await compareInSourceGroups(caller, args);
  const calls = caller.calls.filter((call) => call.name === 'compare_prices');
  assert.deepEqual(calls.map((call) => (call.args.sources as string[]).length), [9, 9, 6]);
  assert.ok(calls.every((call) => (call.args.sources as string[]).length <= SOURCE_GROUP_SIZE));
  assert.equal(result.payload.sources_queried?.length, 24);
});

// 2. Duplicate explicit IDs and presets expand to one canonical searchable source each.
test('2: expands source presets and deduplicates repeated explicit source selections', async () => {
  const caller = fixtureCaller({ searchable: ['a', 'b', 'c'], presets: { '@hardware': ['a', 'b', 'a'] } });
  const result = await compareInSourceGroups(caller, args, ['@hardware', 'a', 'c', 'a']);
  assert.deepEqual(caller.calls.find((call) => call.name === 'compare_prices')?.args.sources, ['a', 'b', 'c']);
  assert.equal((result.payload.source_outcomes as unknown[]).length, 3, 'a repeated source token produces one source outcome');
});

// 3. Parallel tool calls originating from one search never exceed two.
test('3: runs at most two compare_prices requests concurrently', async () => {
  const searchable = Array.from({ length: 36 }, (_, index) => `shop${index}`);
  const caller = fixtureCaller({ searchable, respond: async (sources) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return payload(sources);
  } });
  await compareInSourceGroups(caller, args);
  assert.equal(caller.maxActive(), 2);
});

// 4. An omitted answer is replaced by smaller groups and resolved data is used once.
test('4: retries a truncated multi-source answer as smaller source groups', async () => {
  const caller = fixtureCaller({ searchable: ['a', 'b', 'c', 'd'], respond: (sources, index) => index === 0
    ? payload(sources, [], { total_offers: 4, warnings: ['info:offers_omitted: 4 of 4 offers left out'] })
    : payload(sources, sources.map((source) => ({ source, product_id: `${source}-1`, title: 'item', price_rub: 10, in_stock: true }))) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 3);
  assert.equal(result.coverage.truncationRetries, 1);
  assert.equal(result.payload.offers.length, 4);
  assert.equal(result.coverage.upstreamOmittedOffers, 0);
});

// 5. Deep truncation recursively splits until singleton source groups.
test('5: recursively bisects repeated truncation down to singleton source requests', async () => {
  const caller = fixtureCaller({ searchable: Array.from({ length: 8 }, (_, index) => `s${index}`), respond: (sources) => sources.length > 1
    ? payload(sources, [], { total_offers: sources.length, warnings: [`info:offers_omitted: ${sources.length} of ${sources.length} offers left out`] })
    : payload(sources, [{ source: sources[0], product_id: 'one', title: 'item', price_rub: 10, in_stock: true }]) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.truncationRetries, 7);
  assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 15);
  assert.ok(caller.calls.filter((call) => call.name === 'compare_prices').every((call) => (call.args.sources as string[]).length >= 1));
  assert.equal(result.coverage.truncated, false);
});

// 6. Truncation for a single source cannot be split further and remains partial.
test('6: marks an omitted singleton response terminally truncated', async () => {
  const caller = fixtureCaller({ searchable: ['only'], respond: (sources) => payload(sources, [{ source: 'only', title: 'one' }], {
    complete: true, total_offers: 3, warnings: ['info:offers_omitted: 2 of 3 offers left out'],
  }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.coverage.upstreamOmittedOffers, 2);
  assert.equal(result.payload.complete, false);
});

// 7. Full responses are never retried.
test('7: does not retry a full response with no omission marker or count gap', async () => {
  const caller = fixtureCaller({ searchable: ['a', 'b', 'c'], respond: (sources) => payload(sources, sources.map((source) => ({ source, title: source }))) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 1);
  assert.equal(result.coverage.truncationRetries, 0);
});

// 8. Stable product and variant identity deduplicates repeated group output.
test('8: merges duplicate offers only by source plus stable product and variant IDs', () => {
  const offer = { source: 'shop', product_id: 'p-1', variant_id: 'v-1', title: 'Same', price_rub: 10 };
  assert.deepEqual(mergeGroupedOffers([[offer], [{ ...offer }]]), [offer]);
});

// 9. Same product with different variants is not a duplicate.
test('9: keeps separately identified variants of one product', () => {
  const first = { source: 'shop', product_id: 'p-1', variant_id: 'red', title: 'Same', price_rub: 10 };
  const second = { ...first, variant_id: 'blue' };
  assert.equal(mergeGroupedOffers([[first], [second]]).length, 2);
});

// 10. Only exact credential-free HTTPS URL identity can deduplicate without IDs.
test('10: deduplicates same-source exact HTTPS URLs but rejects non-HTTPS or credentialed URL keys', () => {
  const safe = { source: 'shop', title: 'Same', url: 'https://shop.example/item?id=1' };
  assert.equal(mergeGroupedOffers([[safe], [{ ...safe }]]).length, 1);
  const http = { source: 'shop', title: 'Same', url: 'http://shop.example/item?id=1' };
  assert.equal(mergeGroupedOffers([[http], [{ ...http }]]).length, 2);
  const credentialed = { source: 'shop', title: 'Same', url: 'https://user:pass@shop.example/item?id=1' };
  assert.equal(mergeGroupedOffers([[credentialed], [{ ...credentialed }]]).length, 2);
});

// 11. Titles and prices alone never establish a duplicate identity.
test('11: preserves same-title same-price independent listings without reliable IDs or URLs', () => {
  const first = { source: 'shop', title: 'Same', price_rub: 10 };
  const second = { ...first };
  assert.equal(mergeGroupedOffers([[first], [second]]).length, 2);
});

// 12. Separate upstream, received, and omitted counts preserve truncation accounting.
test('12: reports upstream total, actually received cards, and terminal omitted cards independently', async () => {
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources, [{ source: 'one', title: 'A' }, { source: 'one', title: 'B' }], {
    total_offers: 7, warnings: ['info:offers_omitted: 5 of 7 offers left out'],
  }) });
  const { coverage } = await compareInSourceGroups(caller, args);
  assert.deepEqual([coverage.upstreamTotalOffers, coverage.receivedOffers, coverage.upstreamOmittedOffers], [7, 2, 5]);
});

// 13. Source failures coexist with healthy offers and force incomplete coverage.
test('13: retains healthy offers and reports upstream source errors as partial coverage', async () => {
  const caller = fixtureCaller({ searchable: ['ok', 'blocked'], respond: (sources) => payload(sources,
    [{ source: 'ok', product_id: '1', title: 'good', price_rub: 10, in_stock: true }], {
      source_outcomes: [{ source: 'ok', status: 'ok' }, { source: 'blocked', status: 'blocked' }],
      complete: false, sources_ok: ['ok'],
    }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.payload.offers.length, 1);
  assert.equal(result.payload.source_outcomes.length, 2);
  assert.equal(result.payload.complete, false);
});

// 14. A terminal omission and source failure are both represented.
test('14: retains both truncation and failure evidence for a singleton response', async () => {
  const caller = fixtureCaller({ searchable: ['blocked'], respond: (sources) => payload(sources, [], {
    total_offers: 2, complete: false, source_outcomes: [{ source: 'blocked', status: 'blocked' }],
    warnings: ['info:offers_omitted: 2 of 2 offers left out'],
  }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.payload.complete, false);
  assert.equal((result.payload.warnings as string[]).some((warning) => warning.startsWith('info:offers_omitted:')), true);
});

// 15. An older server without compare_sources keeps the existing compare_prices call.
test('15: falls back to the legacy compare_prices tool when optional inventory lookup fails', async () => {
  const caller = fixtureCaller({ inventoryFails: true, searchable: [], respond: (sources) => payload(sources, [], { complete: true }) });
  const result = await compareInSourceGroups(caller, args, ['shop']);
  assert.equal(result.coverage.inventoryAvailable, false);
  assert.deepEqual(caller.calls.filter((call) => call.name === 'compare_prices')[0]?.args.sources, ['shop']);
});

// 16. cheapest_comparable resolves to the exact merged raw offer object.
test('16: attaches cheapest_comparable to the actual merged offer object', async () => {
  const offer = { source: 'one', product_id: 'p1', variant_id: 'v1', title: 'real', price_rub: 10, in_stock: true };
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources, [offer], { cheapest_comparable: { ...offer } }) });
  const result = await compareInSourceGroups(caller, args);
  assert.strictEqual(result.payload.cheapest_comparable, result.payload.offers[0]);
});

// 17. An unlisted cheap candidate is discarded rather than synthesized into output.
test('17: drops cheapest_comparable when no matching merged offer exists', async () => {
  const offer = { source: 'one', product_id: 'p1', title: 'real', price_rub: 10 };
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources, [offer], {
    cheapest_comparable: { source: 'one', product_id: 'p2', title: 'unlisted', price_rub: 1 },
  }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.payload.cheapest_comparable, null);
});

// 18. Cancellation is propagated without a retry or marketplace call.
test('18: propagates an aborted request before any upstream marketplace query', async () => {
  const caller = fixtureCaller();
  const controller = new AbortController();
  controller.abort(new Error('cancelled synthetic call'));
  await assert.rejects(compareInSourceGroups(caller, args, undefined, controller.signal), /cancelled synthetic call/);
  assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 0);
});

// SEARCH-54 / alias and source-selection validation regressions.
test('SEARCH-54: resolves upstream alias wb to the canonical wildberries source', async () => {
  const offer = { source: 'wildberries', product_id: 'wb-1', title: 'Synthetic', price_rub: 100 };
  const caller = fixtureCaller({ searchable: ['wildberries'], respond: (sources) => payload(sources, [offer]) });
  const result = await compareInSourceGroups(caller, args, ['wb']);
  assert.deepEqual(caller.calls.filter((call) => call.name === 'compare_prices')[0]?.args.sources, ['wildberries']);
  assert.equal(result.payload.complete, true);
  assert.deepEqual(result.payload.source_outcomes, [{ source: 'wildberries', status: 'ok', offers_returned: 1 }]);
});

test('SEARCH-54: alias plus canonical and repeated aliases create one group and count one source once', async () => {
  const caller = fixtureCaller({ searchable: ['wildberries'], respond: (sources) => payload(sources,
    [{ source: 'wildberries', product_id: 'wb-1', title: 'Synthetic', price_rub: 100 }]) });
  const result = await compareInSourceGroups(caller, args, ['wb', 'wildberries', 'WB']);
  const calls = caller.calls.filter((call) => call.name === 'compare_prices');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.args.sources, ['wildberries']);
  assert.equal((result.payload.source_outcomes as unknown[]).length, 1);
  assert.equal(result.coverage.upstreamTotalOffers, 1);
});

test('SEARCH-54: an unknown source alias is rejected before compare_prices and is not made valid by normalization', async () => {
  const caller = fixtureCaller({ searchable: ['wildberries'] });
  await assert.rejects(compareInSourceGroups(caller, args, ['wbb']), (error) =>
    error instanceof SearchPipelineError && error.status === 400 && error.code === 'invalid_sources');
  assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 0);
});

test('SEARCH-54: known preset is expanded from current inventory to its searchable canonical members', async () => {
  const caller = fixtureCaller({ searchable: ['wildberries', 'ozon'], presets: { '@general': ['wildberries', 'ozon'] } });
  const result = await compareInSourceGroups(caller, args, ['@GENERAL']);
  assert.deepEqual(caller.calls.find((call) => call.name === 'compare_prices')?.args.sources, ['wildberries', 'ozon']);
  assert.deepEqual(result.payload.sources_queried, ['wildberries', 'ozon']);
});

test('SEARCH-54: unknown source and unknown preset are 400 request errors before marketplace retrieval', async () => {
  for (const selection of [['not-a-source'], ['@not-a-preset']]) {
    const caller = fixtureCaller({ searchable: ['wildberries'], presets: { '@general': ['wildberries'] } });
    await assert.rejects(compareInSourceGroups(caller, args, selection), (error) =>
      error instanceof SearchPipelineError && error.status === 400 && error.code === 'invalid_sources');
    assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 0);
  }
});

test('SEARCH-54: empty or blank explicit selections are rejected as invalid requests', async () => {
  for (const selection of [[], ['  ']]) {
    const caller = fixtureCaller();
    await assert.rejects(compareInSourceGroups(caller, args, selection), (error) =>
      error instanceof SearchPipelineError && error.status === 400 && error.code === 'invalid_sources');
    assert.equal(caller.calls.filter((call) => call.name === 'compare_prices').length, 0);
  }
});

test('SEARCH-54: unavailable legacy inventory is explicit and does not claim identifiers were checked', async () => {
  const caller = fixtureCaller({ inventoryFails: true, searchable: [], respond: (sources) => payload(sources,
    [{ source: 'wildberries', product_id: 'wb-1', title: 'Synthetic', price_rub: 100 }]) });
  const result = await compareInSourceGroups(caller, args, ['wb']);
  assert.deepEqual(caller.calls.find((call) => call.name === 'compare_prices')?.args.sources, ['wildberries']);
  assert.ok((result.payload.warnings as string[]).some((warning) => warning.includes('identifier validation')));
  assert.equal(result.coverage.inventoryAvailable, false);
});

test('SEARCH-54: omitted source selection retains the inventory searchable-source default', async () => {
  const caller = fixtureCaller({ searchable: ['wildberries', 'ozon'] });
  const result = await compareInSourceGroups(caller, args);
  assert.deepEqual(caller.calls.find((call) => call.name === 'compare_prices')?.args.sources, ['wildberries', 'ozon']);
  assert.deepEqual(result.payload.sources_queried, ['wildberries', 'ozon']);
});

// SEARCH-54 / upstream offers_returned is pre-_fit_answer source contribution.
test('SEARCH-54: one visible card plus two explicitly omitted cards is partial, not a counter mismatch', async () => {
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources,
    [{ source: 'one', product_id: 'p1', title: 'Synthetic', price_rub: 10 }], {
      total_offers: 3,
      source_outcomes: [{ source: 'one', status: 'ok', offers_returned: 3 }],
      warnings: ['info:offers_omitted: 2 of 3 offers left out'],
    }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.payload.complete, false);
  assert.equal((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')), false);
  assert.deepEqual([result.coverage.upstreamTotalOffers, result.coverage.receivedOffers, result.coverage.upstreamOmittedOffers], [3, 1, 2]);
});

test('SEARCH-54: a source counter contradiction without truncation remains diagnostic', async () => {
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources,
    [{ source: 'one', product_id: 'p1', title: 'Synthetic', price_rub: 10 }], {
      total_offers: 1,
      source_outcomes: [{ source: 'one', status: 'ok', offers_returned: 2 }],
    }) });
  const result = await compareInSourceGroups(caller, args);
  assert.ok((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')));
});

test('SEARCH-54: partial truncation across multiple requested sources does not invent a counter mismatch', async () => {
  const caller = fixtureCaller({ searchable: ['a', 'b'], respond: (sources) => {
    if (sources.length > 1) return payload(sources, [{ source: 'a', title: 'discarded parent answer' }], {
      total_offers: 4, warnings: ['info:offers_omitted: 3 of 4 offers left out'],
    });
    const source = sources[0]!;
    const truncated = source === 'a';
    return payload(sources, [{ source, product_id: `${source}-1`, title: 'Synthetic', price_rub: 10 }], {
      total_offers: truncated ? 2 : 1,
      source_outcomes: [{ source, status: 'ok', offers_returned: truncated ? 2 : 1 }],
      warnings: truncated ? ['info:offers_omitted: 1 of 2 offers left out'] : [],
    });
  } });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.payload.offers.length, 2);
  assert.equal((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')), false);
});

test('SEARCH-54: absent offers_returned stays absent and is not interpreted as zero', async () => {
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources,
    [{ source: 'one', product_id: 'p1', title: 'Synthetic', price_rub: 10 }], {
      source_outcomes: [{ source: 'one', status: 'ok' }],
    }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal((result.payload.source_outcomes as Array<Record<string, unknown>>)[0]?.offers_returned, undefined);
  assert.equal((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')), false);
  assert.equal(result.payload.complete, true);
});

test('SEARCH-54: a total/card gap without an omission warning is still inferred as truncation', async () => {
  const caller = fixtureCaller({ searchable: ['one'], respond: (sources) => payload(sources,
    [{ source: 'one', product_id: 'p1', title: 'Synthetic', price_rub: 10 }], {
      total_offers: 3,
      source_outcomes: [{ source: 'one', status: 'ok', offers_returned: 3 }],
      warnings: [],
    }) });
  const result = await compareInSourceGroups(caller, args);
  assert.equal(result.coverage.truncated, true);
  assert.equal(result.coverage.upstreamOmittedOffers, 2);
  assert.equal(result.payload.complete, false);
  assert.equal((result.payload.warnings as string[]).some((warning) => warning.startsWith('source_counter_mismatch:')), false);
});

test('SEARCH-54: a known not-installed canonical source is not mistaken for an unknown identifier or live health result', async () => {
  const caller = fixtureCaller({ searchable: ['wildberries'], notInstalled: ['ozon'], respond: (sources) => payload(sources, [], {
    source_outcomes: [{ source: 'ozon', status: 'not_installed' }], complete: false,
  }) });
  const result = await compareInSourceGroups(caller, args, ['ozon']);
  assert.deepEqual(caller.calls.find((call) => call.name === 'compare_prices')?.args.sources, ['ozon']);
  assert.equal((result.payload.source_outcomes as Array<Record<string, unknown>>)[0]?.status, 'not_installed');
  assert.equal(result.payload.complete, false);
});
