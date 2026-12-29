import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInSourceGroups, mergeGroupedOffers } from '../src/search/source-groups.ts';
import { SearchPipeline, type MarketplaceCaller } from '../src/search/pipeline.ts';
import { SearchPipelineError } from '../src/search/types.ts';
import { McpCallError } from '../src/mcp.js';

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


test('one transport interruption recovers without discarding offers from successful sibling groups', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const retryCounts = new Map<string, number>();
  const events: Array<{ event: string; fields: Record<string, unknown> }> = [];
  const caller = fakeCaller(sources, (group) => {
    const key = group.join(',');
    const attempts = (retryCounts.get(key) ?? 0) + 1;
    retryCounts.set(key, attempts);
    if (group.length === 1 && group[0] === 'shop-9' && attempts < 3) {
      throw new SearchPipelineError(503, 'mcp_transport_down', 'synthetic worker restart');
    }
    return makePayload(group, group.map((source) => offer(source, `${source}-offer`)));
  });
  const result = await compareInSourceGroups(caller, commonArgs, undefined, undefined, {
    requestId: 'req-recovery',
    jobId: 'job-recovery',
    transportRetryDelaysMs: [0, 0],
    onEvent: (event, fields) => events.push({ event, fields }),
  });
  assert.equal(retryCounts.get('shop-9'), 3);
  assert.equal(result.payload.offers.length, 10);
  assert.equal(result.payload.complete, true);
  assert.ok(events.some((entry) => entry.event === 'search.group.completed'
    && entry.fields.requestId === 'req-recovery'
    && entry.fields.transportRetries === 2));
  assert.equal(caller.active, 0);
});

test('one MCP timeout does not retry and preserves real offers from the other group', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  let timeoutGroupCalls = 0;
  const caller = fakeCaller(sources, (group) => {
    if (group.length === 1 && group[0] === 'shop-9') {
      timeoutGroupCalls += 1;
      throw new SearchPipelineError(504, 'mcp_call_timeout', 'synthetic MCP timeout');
    }
    return makePayload(group, [offer(group[0]!, `${group[0]}-offer`)]);
  });
  const result = await compareInSourceGroups(caller, commonArgs, undefined, undefined, {
    requestId: 'req-timeout',
    jobId: 'job-timeout',
    transportRetryDelaysMs: [0, 0, 0],
    onEvent: () => {},
  });
  assert.equal(timeoutGroupCalls, 1, 'MCP timeout is not retried as a transport restart');
  assert.equal(result.payload.offers.length, 1);
  assert.equal(result.payload.complete, false);
  assert.equal(
    (result.payload.source_outcomes as Array<Record<string, unknown>>).find((row) => row.source === 'shop-9')?.status,
    'timeout',
  );
  const timeoutRow = (result.payload.source_outcomes as Array<Record<string, unknown>>).find((row) => row.source === 'shop-9');
  assert.equal(timeoutRow?.error_code, 'marketplace_unavailable', 'public code stays stable');
  assert.equal(timeoutRow?.reason_code, 'mcp_call_timeout', 'detailed cause travels as reason_code');
});

test('all source groups failing with MCP timeouts returns a typed top-level timeout', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const caller = fakeCaller(sources, () => {
    throw new SearchPipelineError(504, 'mcp_call_timeout', 'synthetic MCP timeout');
  });
  await assert.rejects(
    compareInSourceGroups(caller, commonArgs, undefined, undefined, {
      requestId: 'req-all-timeout', jobId: 'job-all-timeout',
      transportRetryDelaysMs: [], onEvent: () => {},
    }),
    (error: unknown) => error instanceof SearchPipelineError && error.code === 'mcp_call_timeout' && error.status === 504,
  );
  assert.equal(caller.active, 0);
});


test('the first group may fail while the delayed second group still returns its real offers', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const caller = fakeCaller(sources, async (group) => {
    if (group.length > 1) {
      throw new SearchPipelineError(503, 'mcp_transport_down', 'first group transport lost');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    return makePayload(group, [offer(group[0]!, `${group[0]}-real`)]);
  });
  const result = await compareInSourceGroups(caller, commonArgs, undefined, undefined, {
    requestId: 'req-second-group',
    jobId: 'job-second-group',
    transportRetryDelaysMs: [],
    onEvent: () => {},
  });
  assert.equal(result.payload.offers.length, 1);
  assert.equal((result.payload.offers[0] as Record<string, unknown>).product_id, 'shop-9-real');
  assert.equal(result.payload.complete, false);
  assert.equal(caller.active, 0);
});

test('both delayed groups merge their real offers and report a complete response', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const caller = fakeCaller(sources, async (group) => {
    await new Promise((resolve) => setTimeout(resolve, group.length > 1 ? 20 : 5));
    return makePayload(group, group.map((source) => offer(source, `${source}-real`)));
  });
  const result = await compareInSourceGroups(caller, commonArgs, undefined, undefined, {
    requestId: 'req-delayed-groups',
    jobId: 'job-delayed-groups',
    onEvent: () => {},
  });
  assert.equal(result.payload.offers.length, 10);
  assert.equal(result.payload.complete, true);
  assert.equal(caller.active, 0);
});

test('pipeline reports MCP timeout separately and emits request/job-correlated timeout event', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(name) {
      if (name === 'compare_sources') return { installed: sources, searchable: sources, presets: {} };
      throw new McpCallError('timeout', name, 100_000);
    },
  };
  const events: Array<{ event: string; fields: Record<string, unknown> }> = [];
  await assert.rejects(
    new SearchPipeline(caller, null).executeText(
      { mode: 'text', query: 'смартфоны' },
      undefined,
      undefined,
      'job-pipeline-timeout',
      {
        requestId: 'req-pipeline-timeout',
        jobId: 'job-pipeline-timeout',
        onEvent: (event, fields) => events.push({ event, fields }),
        transportRetryDelaysMs: [],
      },
    ),
    (error: unknown) => error instanceof SearchPipelineError
      && error.status === 504 && error.code === 'mcp_call_timeout',
  );
  assert.ok(events.some((entry) => entry.event === 'mcp.call.timeout'
    && entry.fields.requestId === 'req-pipeline-timeout'
    && entry.fields.jobId === 'job-pipeline-timeout'
    && entry.fields.traceId === 'job-pipeline-timeout'
    && entry.fields.timeoutMs === 100_000));
});


test('MCP endpoint DNS failure is not retried as a Worker transport restart', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const retryCounts = new Map<string, number>();
  const caller = fakeCaller(sources, (group) => {
    const key = group.join(',');
    retryCounts.set(key, (retryCounts.get(key) ?? 0) + 1);
    if (group.length === 1 && group[0] === 'shop-9') {
      throw new SearchPipelineError(502, 'mcp_dns_error', 'synthetic DNS lookup failure');
    }
    return makePayload(group, [offer(group[0]!, `${group[0]}-offer`)]);
  });
  const result = await compareInSourceGroups(caller, commonArgs, undefined, undefined, {
    requestId: 'req-dns',
    jobId: 'job-dns',
    transportRetryDelaysMs: [0, 0, 0],
    onEvent: () => {},
  });
  assert.equal(retryCounts.get('shop-9'), 1);
  assert.equal(result.payload.complete, false);
  assert.equal(
    (result.payload.source_outcomes as Array<Record<string, unknown>>).find((row) => row.source === 'shop-9')?.status,
    'dns_error',
  );
  const dnsRow = (result.payload.source_outcomes as Array<Record<string, unknown>>).find((row) => row.source === 'shop-9');
  assert.equal(dnsRow?.error_code, 'marketplace_unavailable', 'public code stays stable');
  assert.equal(dnsRow?.reason_code, 'mcp_dns_error', 'detailed cause travels as reason_code');
});


test('a malformed response from one source group does not discard offers from its sibling', async () => {
  const sources = Array.from({ length: 10 }, (_, index) => `shop-${index}`);
  const caller = fakeCaller(sources, (group) => {
    if (group[0] === 'shop-0') return { offers: 'malformed' };
    return makePayload(group, group.map((source) => offer(source, `${source}-real`)));
  });
  const result = await compareInSourceGroups(caller, commonArgs, undefined, undefined, {
    requestId: 'req-invalid-sibling',
    jobId: 'job-invalid-sibling',
    onEvent: () => {},
  });
  assert.equal(result.payload.offers.length, 1);
  assert.equal(result.payload.complete, false);
  assert.equal(
    (result.payload.source_outcomes as Array<Record<string, unknown>>).find((row) => row.source === 'shop-0')?.error_code,
    'invalid_mcp_response',
  );
  assert.equal(caller.active, 0);
});
