import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProductCode, codeDigits, capUpstreamQuery, parseCommonOptions } from '../src/search/normalize.ts';
import { ConcurrencyGate, McpBusyError } from '../src/mcp.ts';
import { resolveMarketplaceUrl, unsupportedUrlError } from '../src/search/link.ts';
import { classifyOffers } from '../src/search/match.ts';
import { collectOffers } from '../src/offers.ts';
import {
  createVisionProviderFromEnv,
  parseVisionResponse,
  validateVisionImage,
  VisionUnavailableError,
  VisionValidationError,
} from '../src/search/vision.ts';
import { SearchPipeline, type MarketplaceCaller } from '../src/search/pipeline.ts';
import { JobStore, runSearchJob } from '../src/search/jobs.ts';
import { SearchPipelineError } from '../src/search/types.ts';

test('server policy always enables stock-only and rejects explicitly empty source selections', () => {
  assert.deepEqual(parseCommonOptions({ inStockOnly: false }), { inStockOnly: true });
  assert.deepEqual(parseCommonOptions({}), { inStockOnly: true });
  assert.throws(() => parseCommonOptions({ sources: [] }), /Выберите хотя бы один источник/);
});

const jpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]).toString('base64');

function fakeCaller(handler: (name: string, args: Record<string, unknown>) => unknown, configured = true): MarketplaceCaller & { calls: Array<{ name: string; args: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return {
    configured,
    calls,
    async callTool(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return handler(name, args);
    },
  };
}

const comparePayload = {
  query: 'iphone 15 128',
  complete: false,
  total_offers: 3,
  sources_queried: ['ozon', 'wildberries', 'dns'],
  sources_ok: ['ozon', 'wildberries'],
  price_spread_rub: 2_000,
  server_version: '3.1.1',
  offers: [
    { source: 'ozon', product_id: '123456789', title: 'iPhone 15 128GB черный', price_rub: 54_990, url: 'https://www.ozon.ru/product/iphone-15-123456789/', in_stock: true, currency: 'rub', image_url: 'https://cdn.example/a.jpg', rating: 4.8, rating_count: 120 },
    { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
    { source: 'dns', title: 'Чехол для iPhone 15', currency: 'rub', price_rub: 990, url: 'https://www.dns-shop.ru/product/1/', in_stock: true },
  ],
  cheapest: { source: 'dns', title: 'Чехол для iPhone 15', currency: 'rub', price_rub: 990, in_stock: true },
  cheapest_comparable: { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
  source_outcomes: [
    { source: 'ozon', status: 'ok', offers_returned: 1, elapsed_ms: 812, observed_at: '2026-12-22T10:00:00Z', warnings: [] },
    { source: 'wildberries', status: 'ok', offers_returned: 1, elapsed_ms: 934, observed_at: '2026-12-22T10:00:01Z', retryable: false, warnings: [] },
    { source: 'dns', status: 'blocked', offers_returned: 0, elapsed_ms: 120, error_code: 'challenge_required', observed_at: '', retryable: true, retryable_now: false, retry_when: 'after_user_confirmation', user_action: 'Pass the site challenge in a browser', requires_user_action: true, challenge_type: 'captcha', warnings: ['challenge required'] },
  ],
  warnings: [],
};

test('normalizes product codes without inventing identifiers', () => {
  assert.equal(normalizeProductCode(' 123456789 '), '123456789');
  assert.equal(normalizeProductCode('ABC-123'), 'ABC-123');
  assert.equal(normalizeProductCode('12'), null);
  assert.equal(normalizeProductCode('код с пробелами внутри'), null); // non-ASCII letters are not a code
  assert.equal(normalizeProductCode(''), null);
  assert.equal(normalizeProductCode(123 as unknown), null);
  assert.equal(codeDigits('1 234 567'), '1234567');
});

test('resolves only allowlisted marketplace hosts, without any network access', () => {
  assert.equal(resolveMarketplaceUrl('https://www.wildberries.ru/catalog/777/detail.aspx')?.source, 'wildberries');
  assert.equal(resolveMarketplaceUrl('https://www.ozon.ru/product/x-1/')?.source, 'ozon');
  assert.equal(resolveMarketplaceUrl('https://market.yandex.ru/card/1')?.source, 'yandex_market');
  assert.equal(resolveMarketplaceUrl('http://www.ozon.ru/product/1/'), null);
  assert.equal(resolveMarketplaceUrl('https://wb.ru.evil.example/catalog/1'), null);
  assert.equal(resolveMarketplaceUrl('https://user:pass@www.ozon.ru/product/1/'), null);
  assert.equal(resolveMarketplaceUrl('https://example.com/product/1'), null);
  assert.equal(resolveMarketplaceUrl('not a url'), null);
  const err = unsupportedUrlError();
  assert.equal(err.status, 422);
  assert.equal(err.code, 'unsupported_marketplace_url');
});

test('classifies exact matches only from a matching product code, not upstream comparable ranking', () => {
  const offers = collectOffers(comparePayload);
  const classified = classifyOffers(offers, { code: '123456789' });
  const bySource = Object.fromEntries(classified.map((o) => [o.source, o]));
  assert.equal(bySource.ozon?.matchKind, 'exact');
  assert.equal(bySource.ozon?.matchConfidence, 'high');
  assert.equal(bySource.wildberries?.matchKind, 'unknown');
  assert.equal(bySource.dns?.matchKind, 'unknown');
  const noCode = classifyOffers([{ ...offers[0]!, comparable: true }], {});
  assert.equal(noCode[0]?.matchKind, 'unknown');
  assert.equal(noCode[0]?.matchConfidence, 'unknown');
  assert.match(noCode[0]?.matchReason ?? '', /ценового ранжирования/);
});

test('surfaces upstream image/rating/product fields, null when not reported', () => {
  const offers = collectOffers(comparePayload);
  const ozon = offers.find((o) => o.source === 'ozon');
  assert.equal(ozon?.imageUrl, 'https://cdn.example/a.jpg');
  assert.equal(ozon?.rating, 4.8);
  assert.equal(ozon?.ratingCount, 120);
  assert.equal(ozon?.article, '123456789');
  const wb = offers.find((o) => o.source === 'wildberries');
  assert.equal(wb?.imageUrl, null);
  assert.equal(wb?.rating, null);
});

test('validates vision images by magic bytes and size cap', () => {
  const ok = validateVisionImage(jpegBase64, 'image/jpeg');
  assert.equal(ok.mimeType, 'image/jpeg');
  assert.throws(() => validateVisionImage(pngBase64, 'image/jpeg'), VisionValidationError);
  assert.throws(() => validateVisionImage('', 'image/jpeg'), VisionValidationError);
  assert.throws(() => validateVisionImage(jpegBase64, 'image/gif'), VisionValidationError);
  const huge = Buffer.alloc(1_600_000, 0xff).toString('base64');
  assert.throws(() => validateVisionImage(huge, 'image/jpeg'), (e: unknown) => e instanceof VisionValidationError && e.code === 'image_too_large');
});

test('vision provider is absent without a key and parses strict JSON when present', async () => {
  assert.equal(createVisionProviderFromEnv({} as NodeJS.ProcessEnv), null);
  const recognized = parseVisionResponse({
    choices: [{ message: { content: JSON.stringify({ title: 'Наушники Sony WH-1000XM5', brand: 'Sony', model: 'WH-1000XM5', category: 'наушники', visibleText: 'Sony', confidence: 'high' }) } }],
  });
  assert.equal(recognized.title, 'Наушники Sony WH-1000XM5');
  assert.equal(recognized.confidence, 'high');
  assert.throws(() => parseVisionResponse({ choices: [{ message: { content: 'not json' } }] }), VisionUnavailableError);

  const provider = createVisionProviderFromEnv({ VISION_API_KEY: 'test-key' } as NodeJS.ProcessEnv, (async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ title: 'Кроссовки', brand: null, model: null, category: 'обувь', visibleText: null, confidence: 'medium' }) } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch);
  assert.ok(provider);
  const described = await provider.describe({ base64: jpegBase64, mimeType: 'image/jpeg' });
  assert.equal(described.category, 'обувь');
});

test('text pipeline preserves legacy intent fields and adds mode', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'iPhone 15 128 до 60 000 рублей' });
  assert.equal(result.mode, 'text');
  assert.equal(result.intent?.maxPriceRub, 60_000);
  assert.equal(result.cheapestComparable?.source, 'wildberries');
  assert.equal(result.cheapestComparable?.comparable, true);
  assert.equal(result.cheapestComparable?.matchKind, 'unknown');
  assert.equal(result.complete, false);
  assert.equal(result.sourceOutcomes.length, 3);
  assert.equal(result.sourceOutcomes[2]?.requiresUserAction, true);
  assert.equal(result.sourceOutcomes[2]?.retryableNow, false);
  assert.equal(result.offers.find((offer) => offer.source === 'wildberries')?.observedAt, '2026-12-22T10:00:01Z');
  assert.equal(result.totalOffers, 3);
  assert.equal(result.sourcesQueried.length, 3);
  assert.equal(result.sourcesOk.length, 2);
  assert.equal(result.priceSpreadRub, 2_000);
  assert.equal(result.serverVersion, '3.1.1');
  assert.equal(caller.calls[0]?.name, 'compare_prices');
  assert.equal(caller.calls[0]?.args.in_stock_only, true);
});

test('search pipeline excludes false and unknown stock from returned offers and winner fields', async () => {
  const payload = { ...comparePayload,
    offers: [
      { source: 'unknown-store', title: 'No stock field', currency: 'rub', price_rub: 100 },
      { source: 'out-store', title: 'Unavailable', currency: 'rub', price_rub: 90, in_stock: false },
    ],
    cheapest: { source: 'unknown-store', title: 'No stock field', currency: 'rub', price_rub: 100 },
    cheapest_comparable: { source: 'unknown-store', title: 'No stock field', currency: 'rub', price_rub: 100 },
  };
  const pipeline = new SearchPipeline(fakeCaller(() => payload), null);
  const result = await pipeline.executeText({ mode: 'text', query: 'товар' });
  assert.deepEqual(result.offers, []);
  assert.equal(result.cheapest, null);
  assert.equal(result.cheapestComparable, null);
});

test('typed query understanding corrects only a high-confidence contextual typo and preserves the text API shape', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'Найди Samsung гелекси S25 до 60 тыс' });
  assert.equal(caller.calls[0]?.name, 'compare_prices');
  assert.equal(caller.calls[0]?.args.query, 'Samsung Galaxy S25');
  assert.deepEqual(result.intent, { maxPriceRub: 60_000, preferredBrands: ['Samsung'] });
  assert.equal(result.query, 'Найди Samsung гелекси S25 до 60 тыс');
});

test('text search promotes explicit model and configuration evidence without claiming an exact identity', async () => {
  const payload = {
    query: 'Samsung Galaxy S24 256GB',
    offers: [
      { source: 'store', title: 'Samsung Galaxy S24 FE 256GB', currency: 'rub', price_rub: 10000, url: 'https://shop.example/wrong', in_stock: true },
      { source: 'store', title: 'Samsung Galaxy S24 256GB', currency: 'rub', price_rub: 20000, url: 'https://shop.example/right', in_stock: true },
    ],
    cheapest: { source: 'store', title: 'Samsung Galaxy S24 FE 256GB', currency: 'rub', price_rub: 10000, in_stock: true },
    cheapest_comparable: null,
    source_outcomes: [{ source: 'store', status: 'ok', offers_returned: 2 }],
    sources_queried: ['store'],
    sources_ok: ['store'],
    complete: true,
    total_offers: 2,
    warnings: [],
  };
  const caller = fakeCaller(() => payload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'Samsung Galaxy S24 256GB' });
  assert.equal(result.offers[0]?.title, 'Samsung Galaxy S24 256GB');
  assert.ok(result.offers.every((offer) => offer.matchKind === 'unknown'), 'lexical evidence must not be upgraded to exact identity');
  assert.equal(caller.calls[0]?.args.query, 'Samsung Galaxy S24 256GB');
});

test('rejects malformed MCP success payload instead of converting it to a successful empty search', async () => {
  const pipeline = new SearchPipeline(fakeCaller(() => ({ text: 'not json' })), null);
  await assert.rejects(
    pipeline.executeText({ mode: 'text', query: 'наушники' }),
    (error: unknown) => error instanceof SearchPipelineError && error.status === 502 && error.code === 'invalid_mcp_response',
  );
});

test('code pipeline classifies by code and routes storeHint to sources', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeCode({ mode: 'sku', code: '123456789', storeHint: 'ozon' });
  assert.equal(result.mode, 'sku');
  assert.deepEqual(caller.calls[0]?.args.sources, ['ozon']);
  assert.equal(result.offers.find((o) => o.source === 'ozon')?.matchKind, 'exact');
  assert.equal(result.offers.find((o) => o.source === 'dns')?.matchKind, 'unknown');
});

test('link pipeline maps source card, comparable set and savings', async () => {
  const urlPayload = {
    source_url: 'https://www.ozon.ru/product/iphone-15-123456789/',
    resolved_source: 'ozon',
    card_tool: 'ozon_card',
    canonical_query: 'iPhone 15 128GB',
    source_title: 'iPhone 15 128GB черный',
    source_price_rub: 54_990,
    source_currency: 'rub',
    source_price_native: 54_990,
    source_price_kind: 'regular',
    source_in_stock: true,
    best_alternative: { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
    cheaper_comparable_offers: [{ source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true }],
    savings_rub: 2000,
    savings_pct: 3.64,
    warnings: [],
    comparison: {
      complete: true,
      total_offers: 2,
      sources_queried: ['wildberries', 'dns'],
      sources_ok: ['wildberries', 'dns'],
      server_version: '3.1.1',
      offers: [
        { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
        { source: 'dns', title: 'Референсный iPhone 15', currency: 'rub', price_rub: 56_990, url: 'https://www.dns-shop.ru/product/2/', in_stock: true },
      ],
      source_outcomes: [{ source: 'wildberries', status: 'ok', offers_returned: 1, observed_at: '2026-12-22T10:00:00Z' }],
      warnings: [],
    },
  };
  const caller = fakeCaller(() => urlPayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeLink({ mode: 'link', url: 'https://www.ozon.ru/product/iphone-15-123456789/' });
  assert.equal(result.mode, 'link');
  assert.equal(caller.calls[0]?.name, 'compare_from_url');
  assert.equal(result.sourceCard?.source, 'ozon');
  assert.equal(result.sourceCard?.priceRub, 54_990);
  assert.equal(result.sourceCard?.priceNative, 54_990);
  assert.equal(result.sourceCard?.currency, 'rub');
  assert.equal(result.sourceCard?.observedAt, null);
  assert.equal(result.totalOffers, 2);
  assert.equal(result.savingsRub, 2000);
  assert.equal(result.cheapestComparable?.source, 'wildberries');
  assert.equal(result.offers.find((o) => o.source === 'wildberries')?.matchKind, 'unknown');
  assert.equal(result.offers.find((o) => o.source === 'wildberries')?.comparable, true);
  assert.equal(result.offers.find((o) => o.source === 'dns')?.matchKind, 'unknown');
  await assert.rejects(
    pipeline.executeLink({ mode: 'link', url: 'https://example.com/item/1' }),
    (e: unknown) => e instanceof SearchPipelineError && e.code === 'unsupported_marketplace_url',
  );
});

test('photo pipeline fails fast without a vision provider and succeeds with one', async () => {
  const caller = fakeCaller(() => comparePayload);
  const noVision = new SearchPipeline(caller, null);
  await assert.rejects(
    noVision.executePhoto({ mode: 'photo', imageBase64: jpegBase64, imageMimeType: 'image/jpeg' }),
    (e: unknown) => e instanceof SearchPipelineError && e.status === 503 && e.code === 'vision_not_configured',
  );

  const stages: string[] = [];
  const vision = {
    async describe() {
      return { title: 'iPhone 15 128GB', brand: 'Apple', model: 'iPhone 15', category: 'смартфоны', visibleText: null, confidence: 'high' as const };
    },
  };
  const pipeline = new SearchPipeline(caller, vision);
  const result = await pipeline.executePhoto(
    { mode: 'photo', imageBase64: jpegBase64, imageMimeType: 'image/jpeg' },
    undefined,
    (stage) => stages.push(stage),
  );
  assert.equal(result.mode, 'photo');
  assert.equal(result.recognizedProduct?.title, 'iPhone 15 128GB');
  assert.deepEqual(stages, ['identifying', 'comparing']);
  assert.match(String(caller.calls.at(-1)?.args.query), /Apple/);
});

test('passes strict currency provenance from MCP structuredContent through every offer response slot', async () => {
  // MCP CallToolResult.structuredContent-shaped payload with snake_case fields,
  // as emitted by the upstream CompareResponse model.
  const caller = fakeCaller(() => ({
    query: 'sample', complete: true, warnings: [], source_outcomes: [],
    offers: [
      { source: 'store-a', title: 'Explicit', currency: 'rub', currency_explicit: true, price_rub: 100, in_stock: true },
      { source: 'store-b', title: 'Defaulted', currency: 'rub', currency_explicit: false, price_rub: 200, in_stock: true },
      { source: 'store-c', title: 'Legacy', currency: 'rub', price_rub: 300, in_stock: true },
      { source: 'store-d', title: 'Malformed', currency: 'rub', currency_explicit: 'true', price_rub: 400, in_stock: true },
    ],
    cheapest: { source: 'store-a', title: 'Explicit', currency: 'rub', currency_explicit: true, price_rub: 100, in_stock: true },
    cheapest_comparable: { source: 'store-b', title: 'Defaulted', currency: 'rub', currency_explicit: false, price_rub: 200, in_stock: true },
  }));
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'sample' });
  assert.deepEqual(Object.fromEntries(result.offers.map((offer) => [offer.title, offer.currencyExplicit])), { Explicit: true, Defaulted: false, Legacy: null, Malformed: null });
  assert.equal(result.cheapest?.currencyExplicit, true);
  assert.equal(result.cheapestComparable?.currencyExplicit, false);
  const defaulted = result.offers.find((offer) => offer.title === 'Defaulted');
  assert.equal(defaulted?.currency, 'rub');
  assert.equal(defaulted?.priceRub, 200);
});

test('MCP client closes a failed session and reconnects on the next call', async () => {
  const names = ['MCP_URL', 'MCP_HTTP_AUTH_TOKEN', 'MCP_HTTP_TENANT_ID'] as const;
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  process.env.MCP_URL = 'http://127.0.0.1:8000/mcp';
  process.env.MCP_HTTP_AUTH_TOKEN = 'unit-test-token';
  process.env.MCP_HTTP_TENANT_ID = 'unit-test-tenant';
  let created = 0;
  let firstClosed = 0;
  let firstTransportClosed = 0;
  const clientFactory = () => {
    created += 1;
    if (created === 1) return {
      connect: async () => undefined,
      callTool: async () => { throw new Error('connection dropped'); },
      close: async () => { firstClosed += 1; },
      listTools: async () => ({ tools: [] }),
    } as never;
    return {
      connect: async () => undefined,
      callTool: async () => ({ structuredContent: { offers: [{ source: 'store-a', title: 'Fixture', currency: 'rub', currency_explicit: true }], source_outcomes: [], complete: true, warnings: [] } }),
      close: async () => undefined,
      listTools: async () => ({ tools: [{ name: 'compare_prices' }] }),
    } as never;
  };
  const transportFactory = () => ({ close: async () => { if (created === 1) firstTransportClosed += 1; } }) as never;
  try {
    const { MarketplaceClient } = await import('../src/mcp.ts');
    const client = new MarketplaceClient(clientFactory, transportFactory);
    await assert.rejects(client.callTool('compare_prices', {}), /connection dropped/);
    assert.equal(firstClosed, 1);
    assert.equal(firstTransportClosed, 1);
    const result = await client.callTool('compare_prices', {});
    assert.deepEqual(result, { offers: [{ source: 'store-a', title: 'Fixture', currency: 'rub', currency_explicit: true }], source_outcomes: [], complete: true, warnings: [] });
    assert.equal(created, 2);
    await client.close();
  } finally {
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('pipeline reports mcp_not_configured when the caller is not configured', async () => {
  const caller = fakeCaller(() => comparePayload, false);
  const pipeline = new SearchPipeline(caller, null);
  await assert.rejects(
    pipeline.executeText({ mode: 'text', query: 'наушники' }),
    (e: unknown) => e instanceof SearchPipelineError && e.status === 503 && e.code === 'mcp_not_configured',
  );
  assert.throws(() => pipeline.assertRunnable('text'), SearchPipelineError);
});

test('job store runs, completes, fails and cancels with honest views', async () => {
  const store = new JobStore({ ttlMs: 60_000, maxJobs: 10 });
  const job = store.create('photo');
  assert.equal(job.status, 'queued');
  runSearchJob(store, job.id, async (_signal, setStage) => {
    setStage('comparing');
    return { mode: 'photo', query: 'x', offers: [], cheapestComparable: null, sourceOutcomes: [], complete: true, totalOffers: 0, warnings: [], checkedAt: new Date().toISOString() };
  });
  await new Promise((r) => setTimeout(r, 20));
  const done = store.get(job.id);
  assert.equal(done?.status, 'succeeded');
  assert.equal(done?.stage, 'done');
  assert.equal(done?.result?.mode, 'photo');

  const failing = store.create('text');
  runSearchJob(store, failing.id, async () => { throw new SearchPipelineError(503, 'mcp_not_configured', 'не настроен'); });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(store.get(failing.id)?.status, 'failed');
  assert.equal(store.get(failing.id)?.error?.code, 'mcp_not_configured');

  const cancellable = store.create('link');
  runSearchJob(store, cancellable.id, (signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  assert.equal(store.cancel(cancellable.id), true);
  assert.equal(store.get(cancellable.id)?.status, 'cancelled');
  assert.equal(store.get('missing-id'), null);
});

// --- Stage 4 regressions (integration findings, live stub harness) ---

test('canonicalizes trailing-dot hosts in resolved marketplace URLs', () => {
  const resolved = resolveMarketplaceUrl('https://www.ozon.ru./product/x-1/');
  assert.equal(resolved?.source, 'ozon');
  assert.ok(resolved);
  assert.equal(new URL(resolved.url).hostname, 'www.ozon.ru');
  assert.ok(!resolved.url.includes('ozon.ru./'), `trailing dot leaked upstream: ${resolved.url}`);
});

test('code-mode reason does not claim a present article is missing', () => {
  const offers = collectOffers(comparePayload);
  const classified = classifyOffers(offers, { code: '999999999' });
  assert.ok(classified.length > 0);
  for (const offer of classified) {
    assert.equal(offer.matchKind, 'unknown');
    assert.ok(offer.matchReason && offer.matchReason.includes('не совпал'), `unexpected reason: ${offer.matchReason}`);
    assert.ok(!(offer.matchReason ?? '').includes('не указан'), `misleading reason: ${offer.matchReason}`);
  }
});

// --- Stage 5.1: Cyrillic integrity, outcomes normalization, complete semantics ---

test('passes Cyrillic queries to upstream intact (no encoding corruption)', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const q = 'беспроводные наушники';
  const result = await pipeline.executeText({ mode: 'text', query: q });
  assert.equal(caller.calls[0]?.args.query, q);
  assert.equal(result.query, q);
  assert.ok(!String(caller.calls[0]?.args.query).includes('?'));
});

test('truncates overlong Cyrillic queries without mojibake', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const long = 'наушники '.repeat(40).trim(); // 359 chars
  await pipeline.executeText({ mode: 'text', query: long });
  const sent = String(caller.calls[0]?.args.query ?? '');
  assert.ok(sent.length <= 200 && sent.length > 150, `unexpected sent length ${sent.length}`);
  assert.ok(sent.startsWith('наушники'));
  assert.ok(!sent.includes('?'));
});

test('normalizes source outcomes, preserves partial results, and downgrades inconsistent complete', async () => {
  const payload = {
    query: 'наушники',
    complete: true, // upstream claims finished coverage...
    offers: [
      { source: 'yandex_market', title: 'Наушники X', price_rub: 3990, url: 'https://market.yandex.ru/p/1', currency: 'rub', in_stock: true },
    ],
    cheapest_comparable: { source: 'yandex_market', title: 'Наушники X', price_rub: 3990, url: 'https://market.yandex.ru/p/1', currency: 'rub', in_stock: true },
    source_outcomes: [
      // ...but three of four sources actually failed (WB edge 403 like production):
      { source: 'wildberries', status: 'BLOCKED', error_code: 'http_403', message: 'HTTP 403 from edge', elapsed_ms: 812, offers_returned: 0 },
      { source: 'yandex_market', status: 'ok', offersReturned: 1, elapsedMs: 900 },
      { source: 'dns', status: 'unavailable', error: { code: 'cdp_unavailable', message: 'Chrome/CDP is not reachable' } },
      { source: 'ozon', status: 'timeout', retry_after_s: 30 },
      { no_source: true }, // sourceless junk must be dropped, not crash
    ],
    warnings: [],
  };
  const caller = fakeCaller(() => payload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'наушники' });
  assert.equal(result.offers.length, 1, 'partial results survive failed sources');
  assert.equal(result.complete, false, 'inconsistent upstream complete:true must be downgraded');
  assert.equal(result.sourceOutcomes.length, 4);
  const wb = result.sourceOutcomes.find((o) => o.source === 'wildberries');
  assert.equal(wb?.status, 'blocked'); // vocabulary preserved, lowercased
  assert.equal(wb?.elapsedMs, 812);
  assert.equal(wb?.offersReturned, 0);
  assert.equal(wb?.errorCode, 'http_403');
  const dns = result.sourceOutcomes.find((o) => o.source === 'dns');
  assert.equal(dns?.status, 'unavailable');
  assert.equal(dns?.errorCode, 'cdp_unavailable');
  assert.match(dns?.errorMessage ?? '', /Chrome/);
  const ozon = result.sourceOutcomes.find((o) => o.source === 'ozon');
  assert.equal(ozon?.status, 'timeout');
  assert.equal(ozon?.retryAfterS, 30);
  const yandex = result.sourceOutcomes.find((o) => o.source === 'yandex_market');
  assert.equal(yandex?.status, 'ok');
  assert.equal(yandex?.offersReturned, 1);
});

test('complete is true only when upstream flag and every outcome agree', async () => {
  const allOk = { query: 'наушники', complete: true, offers: [], source_outcomes: [{ source: 'wildberries', status: 'ok' }], warnings: [] };
  const p1 = new SearchPipeline(fakeCaller(() => allOk), null);
  const r1 = await p1.executeText({ mode: 'text', query: 'наушники' });
  assert.equal(r1.complete, true);
  assert.equal(r1.offers.length, 0, 'legit empty result stays empty, not an error');

  const upstreamFalse = { ...allOk, complete: false };
  const p2 = new SearchPipeline(fakeCaller(() => upstreamFalse), null);
  const r2 = await p2.executeText({ mode: 'text', query: 'наушники' });
  assert.equal(r2.complete, false, 'upstream false is respected even when outcomes are ok');
});

test('concurrency gate bounds parallel MCP calls and fails fast when saturated (Stage 6)', async () => {
  const gate = new ConcurrencyGate(2);
  const release1 = await gate.acquire(10);
  const release2 = await gate.acquire(10);
  assert.equal(gate.activeCount, 2);
  await assert.rejects(gate.acquire(30), (error: unknown) => error instanceof McpBusyError);
  assert.equal(gate.waitingCount, 0, 'timed-out waiter is removed from the queue');
  release1();
  assert.equal(gate.activeCount, 1);
  const release3 = await gate.acquire(10);
  assert.equal(gate.activeCount, 2);
  release2();
  release3();
  release3(); // idempotent
  assert.equal(gate.activeCount, 0);
});

test('concurrency gate caps queued callers instead of accumulating unbounded waiters (Stage 6)', async () => {
  const gate = new ConcurrencyGate(1, 1);
  const release = await gate.acquire(10);
  const queued = gate.acquire(5_000);
  await assert.rejects(gate.acquire(5_000), (error: unknown) => error instanceof McpBusyError);
  assert.equal(gate.waitingCount, 1);
  release();
  const releaseQueued = await queued;
  releaseQueued();
  assert.equal(gate.activeCount, 0);
});

test('concurrency gate rejects queued waiters on abort (Stage 6)', async () => {
  const gate = new ConcurrencyGate(1);
  const release = await gate.acquire(10);
  const controller = new AbortController();
  const waiting = gate.acquire(5_000, controller.signal);
  controller.abort();
  await assert.rejects(waiting, (error: unknown) => (error as Error).name === 'AbortError');
  assert.equal(gate.waitingCount, 0);
  release();
  assert.equal(gate.activeCount, 0);
});

test('pipeline forwards the job abort signal to the MCP caller (Stage 6)', async () => {
  const controller = new AbortController();
  let seenSignal: AbortSignal | undefined;
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(_name: string, _args: Record<string, unknown>, _timeoutMs?: number, signal?: AbortSignal) {
      seenSignal = signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      });
    },
  };
  const pipeline = new SearchPipeline(caller, null);
  const running = pipeline.executeText({ mode: 'text', query: 'наушники' }, controller.signal);
  controller.abort();
  await assert.rejects(running, (error: unknown) => {
    assert.ok(!(error instanceof SearchPipelineError), 'abort must propagate, not be masked as 502');
    return true;
  });
  assert.equal(seenSignal, controller.signal);
});

test('pipeline maps MCP saturation to an honest 503 search_busy (Stage 6)', async () => {
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool() { throw new McpBusyError(); },
  };
  const pipeline = new SearchPipeline(caller, null);
  await assert.rejects(pipeline.executeText({ mode: 'text', query: 'наушники' }), (error: unknown) => {
    assert.ok(error instanceof SearchPipelineError);
    assert.equal((error as SearchPipelineError).status, 503);
    assert.equal((error as SearchPipelineError).code, 'search_busy');
    return true;
  });
});

test('non-https or credentialed offer URLs never leave the API (Stage 6)', () => {
  const offers = collectOffers({
    offers: [
      { source: 'a', title: 'http link', price_rub: 100, url: 'http://shop.example/item' },
      { source: 'b', title: 'script link', price_rub: 100, url: 'javascript:alert(1)' },
      { source: 'c', title: 'credentialed', price_rub: 100, url: 'https://user:pass@shop.example/item' },
      { source: 'd', title: 'good link', price_rub: 100, url: 'https://shop.example/item' },
    ],
  });
  assert.deepEqual(offers.map((o) => o.url), [null, null, null, 'https://shop.example/item']);
});

test('upstream query cap never splits a surrogate pair (Stage 6)', () => {
  const query = `${'а'.repeat(199)}😀б`;
  const capped = capUpstreamQuery(query);
  assert.equal([...capped].length, 200);
  assert.ok(capped.isWellFormed(), 'no lone surrogates in the capped query');
});

test('job store evicts finished jobs before running ones at capacity (Stage 6)', async () => {
  const store = new JobStore({ maxJobs: 2, ttlMs: 60_000 });
  const running = store.create('text');
  const finished = store.create('text');
  const signal = store.begin(running.id);
  assert.ok(signal);
  store.succeed(finished.id, { mode: 'text', query: 'x', offers: [], cheapestComparable: null, sourceOutcomes: [], complete: true, totalOffers: 0, warnings: [], checkedAt: new Date().toISOString() });
  const third = store.create('text'); // prune: size 2 >= maxJobs 2 -> evict finished, keep running
  assert.ok(store.get(running.id), 'running job survives eviction');
  assert.equal(store.get(finished.id), null, 'oldest finished job is evicted first');
  assert.ok(store.get(third.id));
});
