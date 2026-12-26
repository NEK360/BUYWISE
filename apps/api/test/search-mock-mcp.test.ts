import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { headphones, startMockMcp, structured } from './support/mock-mcp.js';
import { startApi } from './support/api-server.js';

function syntheticMarker(...parts: string[]): string { return parts.join(''); }

let mcp: Awaited<ReturnType<typeof startMockMcp>>;
let api: Awaited<ReturnType<typeof startApi>>;

before(async () => { mcp = await startMockMcp(); api = await startApi(mcp.env); });
after(async () => { await api?.stop(); await mcp?.stop(); });
beforeEach(() => mcp.reset());

async function search(base: string, query = 'наушники', sources?: string[]) {
  const response = await fetch(`${base}/api/search`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, inStockOnly: true, ...(sources ? { sources } : {}) }),
  });
  return { status: response.status, body: await response.json() as Record<string, any> };
}

test('actual diagnostic log serialization allowlists every record source and never retains suspicious labels', async () => {
  const suspiciousSources = [
    syntheticMarker("ghp_abcd", "efghijkl", "mnopqrst", "uvwxyz01", "23456789"), syntheticMarker("api_secr", "et"), syntheticMarker("secret_t", "oken"), syntheticMarker("a").repeat(32),
    syntheticMarker("AKIAIOSF", "ODNN7EXA", "MPLE"),
    syntheticMarker("eyJhbGci", "OiJIUzI1", "NiJ9.eyJ", "zdWIiOiI", "xMjM0NTY", "3ODkwIn0", ".signatu", "retoken1", "2345"),
    syntheticMarker("unknown-", "store-la", "bel"), syntheticMarker("regard\n"),
  ];
  const labels = ['regard', ...suspiciousSources];
  const offers = labels.map((source, index) => ({
    source, title: `Quizzical QZXV fixture item ${index}`, currency: 'rub', price_rub: 100 + index,
    in_stock: true, url: `https://synthetic.invalid/item/${index}`,
  }));
  mcp.state.inventory = { installed: ['regard'], searchable: ['regard'] };
  mcp.state.handler = () => structured({
    ...headphones(), offers, cheapest: offers[0], cheapest_comparable: null, total_offers: offers.length,
    source_outcomes: [{ source: 'regard', status: 'ok', offers_returned: offers.length }],
    sources_queried: ['regard'], sources_ok: ['regard'], complete: true,
  });
  const secureApi = await startApi(mcp.env, { captureLogs: true });
  try {
    const result = await search(secureApi.base, 'quizzical qzxv fixture');
    assert.equal(result.status, 200);
    assert.equal(result.body.offers.length, offers.length, 'diagnostic allowlisting is not a routing or result filter');
    const logs = await secureApi.waitForLog('search_offer_diagnostics');
    const line = logs.split('\n').find((entry) => entry.includes('"event":"search_offer_diagnostics"'));
    assert.ok(line);
    const serialized = line;
    const event = JSON.parse(serialized) as { records: Array<{ source: string }> };
    assert.deepEqual(event.records.map((record) => record.source), ['regard', ...suspiciousSources.map(() => 'unknown_source')]);
    for (const secret of suspiciousSources) assert.equal(serialized.includes(secret), false, `serialized logs must omit ${secret}`);
    assert.equal(serialized.includes('synthetic.invalid'), false, 'diagnostic records must not expose URLs');
  } finally { await secureApi.stop(); }
});

test('error logging retains only fixed error classes and omits synthetic upstream details', async () => {
  const syntheticSecret = 'ghp_SYNTHETIC_ERROR_PATH_TOKEN_000000000000';
  mcp.state.handler = () => ({ isError: true, content: [{ type: 'text', text: `synthetic upstream refusal ${syntheticSecret}` }] });
  const errorApi = await startApi(mcp.env, { captureLogs: true });
  try {
    const response = await search(errorApi.base);
    assert.equal(response.status, 502);
    const logs = await errorApi.waitForLog('Marketplace search failed');
    assert.equal(logs.includes(syntheticSecret), false);
    assert.match(logs, /search_pipeline_error|errorType/);
  } finally { await errorApi.stop(); }
});

test('text search calls compare_prices once and returns normalized offers', async () => {
  const { status, body } = await search(api.base);
  assert.equal(status, 200);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, sources: ['fixture-shop-a', 'fixture-shop-b'], in_stock_only: true, sort_by: 'price' } }]);
  assert.equal(body.offers.length, 3);
  assert.equal(body.complete, true);
  assert.deepEqual(mcp.toolCalls.map(({ name }) => name), ['compare_sources', 'compare_prices'], 'inventory lookup precedes normalized offer retrieval');
  const [first] = body.offers;
  assert.deepEqual(
    [first.title, first.priceRub, first.currency, first.source, first.url, first.productId, first.seller],
    ['Наушники беспроводные Fixture One', 1999.5, 'rub', 'fixture-shop-a', 'https://fixture-shop-a.invalid/item/a-100', 'a-100', 'Тестовый продавец'],
  );
});

test('POST /api/search forwards only the selected source and omits the legacy source filter', async () => {
  mcp.state.inventory = { installed: ['wildberries'], searchable: ['wildberries'] };
  const selected = await search(api.base, 'наушники', ['wildberries']);
  assert.equal(selected.status, 200);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, sources: ['wildberries'], in_stock_only: true, sort_by: 'price' } }]);

  mcp.reset();
  const legacy = await search(api.base);
  assert.equal(legacy.status, 200);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, sources: ['fixture-shop-a', 'fixture-shop-b'], in_stock_only: true, sort_by: 'price' } }]);
});

test('normalization keeps distinct same-title same-source offers without URLs or native ids', async () => {
  mcp.state.inventory = { installed: ['fixture-shop-a'], searchable: ['fixture-shop-a'] };
  mcp.state.handler = () => structured({
    ...headphones(),
    total_offers: 2,
    complete: true,
    sources_queried: ['fixture-shop-a'],
    sources_ok: ['fixture-shop-a'],
    source_outcomes: [{ source: 'fixture-shop-a', status: 'ok', offers_returned: 2 }],
    offers: [
      { title: 'Наушники Fixture', source: 'fixture-shop-a', price_rub: 1999, currency: 'rub', in_stock: true, seller: 'Продавец А' },
      { title: 'Наушники Fixture', source: 'fixture-shop-a', price_rub: 2499, currency: 'rub', in_stock: true, seller: 'Продавец Б' },
    ],
    cheapest: null,
    cheapest_comparable: null,
  });
  const { status, body } = await search(api.base);
  assert.equal(status, 200);
  assert.equal(body.offers.length, 2, JSON.stringify(body.offers.map((offer: any) => [offer.source, offer.title, offer.seller, offer.priceRub, offer.url])));
  assert.equal(new Set(body.offers.map((offer: any) => offer.id)).size, 2);
  assert.deepEqual(body.offers.map((offer: any) => [offer.title, offer.seller, offer.priceRub]), [
    ['Наушники Fixture', 'Продавец А', 1999],
    ['Наушники Fixture', 'Продавец Б', 2499],
  ]);
});

test('a comparable offer without URL or identifiers is not listed twice', async () => {
  mcp.state.handler = () => {
    const payload = headphones();
    const bare = { ...payload.offers[0], url: '', product_id: '' };
    return structured({ ...payload, offers: [bare, ...payload.offers.slice(1)], cheapest: bare, cheapest_comparable: bare });
  };
  const { body } = await search(api.base);
  assert.equal(body.offers.length, 3);
  assert.equal(body.offers.filter((offer: any) => offer.title === 'Наушники беспроводные Fixture One').length, 1);
  assert.equal(body.offers[0].comparable, true);
  assert.equal(body.offers[0].url, null);
});

test('empty and partially filled answers stay safe', async () => {
  mcp.state.handler = () => structured({ ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0 });
  const empty = await search(api.base);
  assert.deepEqual([empty.status, empty.body.offers, empty.body.totalOffers], [200, [], 0]);

  mcp.state.handler = () => structured({
    ...headphones(), cheapest: null, cheapest_comparable: null, complete: false,
    offers: [null, 'junk', { source: 'x', price_rub: 5 }, { title: 'Только название', in_stock: true }],
    source_outcomes: [{ source: 'x', status: 'blocked' }],
  });
  const partial = await search(api.base, 'sample item');
  assert.equal(partial.status, 200);
  assert.equal(partial.body.complete, false);
  assert.equal(partial.body.offers.length, 1);
  assert.deepEqual([partial.body.offers[0].priceRub, partial.body.offers[0].url], [null, null]);
});

test('diagnostic records are capped while API offers and result counts remain complete', async () => {
  const offers = Array.from({ length: 260 }, (_, index) => ({
    source: 'regard', title: `Generic fixture product ${index}`, currency: 'rub', price_rub: 100 + index,
    in_stock: true, url: `https://bounded-fixture.invalid/item/${index}`,
  }));
  mcp.state.inventory = { installed: ['regard'], searchable: ['regard'] };
  mcp.state.handler = () => structured({
    ...headphones(), offers, cheapest: offers[0], cheapest_comparable: null, total_offers: offers.length,
    source_outcomes: [{ source: 'regard', status: 'ok', offers_returned: offers.length }],
    sources_queried: ['regard'], sources_ok: ['regard'], complete: true,
  });
  const boundedApi = await startApi(mcp.env, { captureLogs: true });
  try {
    const response = await search(boundedApi.base, 'generic fixture product');
    assert.equal(response.status, 200);
    assert.equal(response.body.offers.length, offers.length, 'diagnostic cap must not alter API results');
    assert.equal(response.body.totalOffers, offers.length);
    const logs = await boundedApi.waitForLog('search_offer_diagnostics');
    const line = logs.split('\n').find((entry) => entry.includes('"event":"search_offer_diagnostics"'));
    assert.ok(line);
    const record = JSON.parse(line) as { records: unknown[]; recordsTruncated: number; rawOfferCount: number };
    assert.equal(record.records.length, 250);
    assert.equal(record.recordsTruncated, 10);
    assert.equal(record.rawOfferCount, offers.length);
  } finally { await boundedApi.stop(); }
});

test('a Wildberries API refusal remains a blocked source outcome, not a successful no-match claim', async () => {
  mcp.state.inventory = { installed: ['wildberries'], searchable: ['wildberries'] };
  mcp.state.handler = () => structured({
    ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0,
    sources_queried: ['wildberries'], sources_ok: [], complete: false,
    source_outcomes: [{ source: 'wildberries', status: 'blocked', error_code: 'transport_down', message: 'synthetic HTTP 403 refusal', offers_returned: 0 }],
  });
  const wildberriesApi = await startApi(mcp.env);
  try {
    const result = await search(wildberriesApi.base, 'наушники', ['wildberries']);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.offers, []);
    assert.equal(result.body.complete, false);
    assert.deepEqual(result.body.sourcesQueried, ['wildberries']);
    assert.deepEqual(result.body.sourcesOk, []);
    assert.equal(result.body.sourceOutcomes[0]?.status, 'blocked');
    assert.equal(result.body.sourceOutcomes[0]?.errorCode, 'transport_down');
    assert.equal(result.body.sourceOutcomes[0]?.offersReturned, 0);
    assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, sources: ['wildberries'], in_stock_only: true, sort_by: 'price' } }]);
  } finally { await wildberriesApi.stop(); }
});

test('unknown explicit sources fail validation rather than appearing unavailable or partially searched', async () => {
  mcp.state.inventory = { installed: ['wildberries'], searchable: ['wildberries'] };
  const validationApi = await startApi(mcp.env);
  try {
    const { status, body } = await search(validationApi.base, 'наушники', ['wildberries', 'not-a-source']);
    assert.equal(status, 400);
    assert.equal(body.code, 'invalid_sources');
    assert.equal(body.offers, undefined);
    assert.deepEqual(mcp.calls, [], 'the comparison tool must not run for invalid explicit selections');
  } finally { await validationApi.stop(); }
});

test('MCP failures are errors, not empty results, and are not retried', async () => {
  const cases: Array<[string, Parameters<typeof Object.assign>[0]]> = [
    ['marketplace_unavailable', () => ({ isError: true, content: [{ type: 'text', text: 'internal detail' }] })],
    ['invalid_mcp_response', () => structured({ offers: [] })],
    ['invalid_mcp_response', () => ({ content: [{ type: 'text', text: 'plain diagnostic' }] })],
  ];
  for (const [code, handler] of cases) {
    mcp.reset();
    mcp.state.handler = handler as typeof mcp.state.handler;
    const { status, body } = await search(api.base);
    assert.deepEqual([status, body.code, body.offers], [502, code, undefined]);
    assert.doesNotMatch(body.error, /internal detail|plain diagnostic/);
    assert.equal(mcp.calls.length, 1);
  }
  mcp.reset();
  const recovered = await search(api.base);
  assert.equal(recovered.status, 200);
  assert.equal(mcp.calls.length, 1);
});

test('missing or wrong MCP configuration is reported', async () => {
  for (const [env, status, code] of [
    [{}, 503, 'mcp_not_configured'],
    [{ ...mcp.env, MCP_HTTP_AUTH_TOKEN: 'wrong' }, 502, 'marketplace_unavailable'],
    [{ ...mcp.env, MCP_HTTP_TENANT_ID: 'wrong' }, 502, 'marketplace_unavailable'],
    [{ ...mcp.env, MCP_URL: 'http://127.0.0.1:1/mcp' }, 502, 'marketplace_unavailable'],
  ] as const) {
    const other = await startApi(env);
    try {
      const result = await search(other.base);
      assert.deepEqual([result.status, result.body.code], [status, code]);
    } finally { await other.stop(); }
  }
  assert.equal(mcp.calls.length, 0);
});

test('the running /api/search route filters irrelevant sneaker mentions before totals and winner fields', async () => {
  const titles = [
    'Grow a Chicken Fighter Speedy Sneakers / Быстрые кроссовки',
    'Джо Фостер — Изобретатель кроссовок. История основателя Reebok',
    'Код активации Кроссовки Сахарная вата Steam',
    'WILD CAT КРОССОВКИ + ПОДАРОК',
    'Спрей для кроссовок водоотталкивающий Salton Sport Ultra',
    'Усилитель яркости цвета для кроссовок Salton Sport Fresh Color',
    'Кроссовки Nike Air Max 90',
    'Мужские кроссовки Adidas Ultraboost',
    'Кроссовки повседневные текстильные',
    'Женские беговые кроссовки',
    'Кроссовки для бега Asics Gel-Nimbus 26',
    'Кроссовки',
  ];
  mcp.state.inventory = { installed: ['fixture-sneaker-shop'], searchable: ['fixture-sneaker-shop'] };
  const offers = titles.map((title, index) => ({
    source: 'fixture-sneaker-shop', title, price_rub: index < 6 ? index + 1 : 8000 + (index - 6) * 500,
    currency: 'rub', in_stock: true, url: `https://fixture-sneaker-shop.invalid/${index}`,
  }));
  mcp.state.handler = () => structured({
    ...headphones(), offers, cheapest: offers[0], cheapest_comparable: offers[1], total_offers: offers.length,
    source_outcomes: [{ source: 'fixture-sneaker-shop', status: 'ok', offers_returned: offers.length }],
    sources_queried: ['fixture-sneaker-shop'], sources_ok: ['fixture-sneaker-shop'], complete: true,
  });

  // Use isolated API rate-limit state so this route contract remains independent
  // of test ordering and unrelated source-outcome requests in this suite.
  const relevanceApi = await startApi(mcp.env);
  try {
    const { status, body } = await search(relevanceApi.base, 'кроссовки');
    assert.equal(status, 200);
    assert.equal('diagnostics' in body, false, 'internal exclusion codes stay out of the user API response');
    const expected = titles.slice(6);
    assert.deepEqual(body.offers.map((offer: any) => offer.title), expected);
    assert.equal(body.totalOffers, expected.length);
    assert.equal(body.cheapest?.title, expected[0], 'a cheaper book/game/care card cannot become cheapest');
    assert.equal(body.cheapestComparable, null, 'an irrelevant upstream comparable cannot bypass the filter');
    assert.equal(body.priceSpreadRub, null, 'different shoe models are not reported as exact price spread');
    assert.deepEqual(body.sourceOutcomes.map((outcome: any) => [outcome.status, outcome.offersReturned]), [['ok', offers.length]]);
  } finally { await relevanceApi.stop(); }

  const nonProducts = offers.slice(0, 6);
  mcp.state.handler = () => structured({
    ...headphones(), offers: nonProducts, cheapest: nonProducts[0], cheapest_comparable: nonProducts[1],
    total_offers: nonProducts.length,
    source_outcomes: [{ source: 'fixture-sneaker-shop', status: 'ok', offers_returned: nonProducts.length }],
  });
  const emptyApi = await startApi(mcp.env);
  try {
    const empty = await search(emptyApi.base, 'кроссовки');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.offers, []);
    assert.equal(empty.body.totalOffers, 0);
    assert.equal(empty.body.cheapest, null);
    assert.equal(empty.body.cheapestComparable, null);
    assert.deepEqual(empty.body.sourceOutcomes.map((outcome: any) => [outcome.status, outcome.offersReturned]), [['ok', nonProducts.length]]);
  } finally { await emptyApi.stop(); }
});

test('runtime text search emits per-offer diagnostics that match its filtered response', async () => {
  const positiveTitles = [
    'Nike Air Max 90',
    'New Balance 574',
    'ASICS Gel-Nimbus 26',
    'Puma RS-X',
    'Adidas Ultraboost',
    'Nike Pegasus 41',
    'Men’s Running Shoes',
    'Кроссовки мужские',
  ];
  const excludedTitles = [
    'Средство для ухода за обувью и кроссовками',
    'Стельки для кроссовок',
    'Шнурки для кроссовок',
    'Носки для кроссовок',
    'Обувной аксессуар для кроссовок',
    'Игровой предмет: Speedy Sneakers',
    'Цифровой товар: код активации Кроссовки',
    'Книга: история кроссовок',
  ];
  const positivePrices = [12_000, 10_000, 13_000, 9_000, 14_000, 8_500, 7_000, 6_500];
  const baseOffers = positiveTitles.map((title, index) => ({
    source: index === 1 ? 'api_secret' : 'regard', title: `Кроссовки ${title}`, currency: 'rub',
    price_rub: positivePrices[index], in_stock: true,
    url: `https://runtime-fixture.invalid/shoe-${index}`,
    ...(index === 0 ? { comparable: true, product_id: 'runtime-private-product-id' } : {}),
  }));
  baseOffers.push({
    source: 'regard', title: 'Кроссовки без указанной цены', currency: 'rub', in_stock: true,
    url: 'https://runtime-fixture.invalid/no-price',
  } as typeof baseOffers[number]);
  baseOffers.push({
    source: 'regard', title: 'Кроссовки с некорректной ценой', currency: 'rub',
    price_rub: '1.2K', in_stock: true, url: 'https://runtime-fixture.invalid/bad-price',
  } as typeof baseOffers[number]);
  const duplicate = { ...baseOffers[0] };
  const offers: unknown[] = [
    ...baseOffers,
    { source: 'regard', title: 'Кроссовки: неизвестный остаток', currency: 'rub', price_rub: 100, in_stock: null },
    { source: 'regard', title: 'Кроссовки: нет в наличии', currency: 'rub', price_rub: 200, in_stock: false },
    ...excludedTitles.map((title, index) => ({
      source: 'regard', title, currency: 'rub', price_rub: index + 1, in_stock: true,
    })),
    duplicate,
    null,
  ];
  mcp.state.handler = () => structured({
    ...headphones(), offers, cheapest: offers[17], cheapest_comparable: baseOffers[0],
    total_offers: offers.length,
    source_outcomes: [{ source: 'regard', status: 'ok', offers_returned: offers.length }],
    sources_queried: ['regard'], sources_ok: ['regard'], complete: true,
  });

  const runtimeApi = await startApi(mcp.env, { captureLogs: true });
  try {
    const privateQueryMarker = 'SEARCH33-PRIVATE-QUERY-MARKER';
    const response = await fetch(`${runtimeApi.base}/api/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer SEARCH33-PRIVATE-TEST-TOKEN',
      },
      body: JSON.stringify({ query: `кроссовки ${privateQueryMarker}`, inStockOnly: true }),
    });
    const body = await response.json() as Record<string, any>;
    assert.equal(response.status, 200);
    assert.equal('diagnostics' in body, false);
    assert.equal('offerDiagnostics' in body, false);
    assert.deepEqual(body.offers.map((offer: any) => offer.title), [
      ...baseOffers.map((offer) => offer.title),
    ]);
    assert.equal(body.totalOffers, baseOffers.length);
    assert.equal(body.cheapest?.title, baseOffers[7]?.title);
    assert.equal(body.cheapest?.priceRub, 6_500);
    assert.equal(body.cheapestComparable?.title, baseOffers[0]?.title);
    assert.equal(body.priceSpreadRub, null, 'text search offers are unknown matchKind; only exact matches can contribute spread');

    const logs = await runtimeApi.waitForLog('search_offer_diagnostics');
    const diagnosticLine = logs.split('\n').find((line) => line.includes('"event":"search_offer_diagnostics"'));
    assert.ok(diagnosticLine, 'completed POST /api/search must emit the internal diagnostics log event');
    const logRecord = JSON.parse(diagnosticLine) as Record<string, any>;
    assert.ok(logRecord.reqId !== undefined, 'request-scoped logs provide a request ID for correlation');
    const decisions = logRecord.records as Array<{ index: number; source: string; code: string; priceCode?: string }>;
    assert.equal(decisions.length, offers.length);
    assert.deepEqual(decisions.map((record) => [record.index, record.code, record.priceCode ?? null]), [
      ...positiveTitles.map((_, index) => [index, 'accepted', null]),
      [8, 'accepted', 'excluded_invalid_price'],
      [9, 'accepted', 'excluded_invalid_price'],
      [10, 'excluded_unknown_stock', null],
      [11, 'excluded_out_of_stock', null],
      ...excludedTitles.map((_, index) => [12 + index, 'excluded_category_negative', null]),
      [20, 'excluded_duplicate', null],
      [21, 'excluded_invalid_offer', null],
    ]);
    assert.equal(logRecord.rawOfferCount, offers.length);
    assert.equal(logRecord.normalizedOfferCount, offers.length - 2);
    assert.equal(decisions[0]?.source, 'regard', 'canonical source IDs remain intact in actual serialized logger output');
    assert.equal(decisions[1]?.source, 'unknown_source', 'suspicious labels become a fixed marker in actual logger output');
    assert.equal(decisions.at(-1)?.source, 'unknown_source', 'malformed offers cannot inject unsafe source labels');
    for (const sensitive of [privateQueryMarker, 'SEARCH33-PRIVATE-TEST-TOKEN', 'runtime-private-product-id', 'runtime-fixture.invalid', 'api_secret', ...positiveTitles, ...excludedTitles]) {
      assert.equal(logs.includes(sensitive), false, `diagnostic logs must not contain ${sensitive}`);
    }

    const otherCategoryCases = [
      ['смартфон', 'Смартфон Samsung Galaxy S24', 'Чехол для смартфона Samsung Galaxy S24'],
      ['ноутбук', 'Ноутбук Lenovo ThinkPad X1', 'Сумка для ноутбука Lenovo ThinkPad'],
      ['шины', 'Автомобильные шины Michelin Pilot Sport 4 225/45 R17', 'Наклейка на шину Michelin'],
      ['футболка', 'Футболка Nike Cotton', 'Принт на футболке'],
      ['стиральная машина', 'Стиральная машина Bosch WAN282', 'Средство для стиральной машины'],
    ];
    for (const [query, relevantTitle, irrelevantTitle] of otherCategoryCases) {
      assert.ok(query && relevantTitle && irrelevantTitle);
      const categoryOffers = [relevantTitle, irrelevantTitle].map((title, index) => ({
        source: 'category-regression-fixture', title, currency: 'rub', price_rub: 100 + index, in_stock: true,
        url: `https://category-fixture.invalid/${index}`,
      }));
      mcp.state.handler = () => structured({
        ...headphones(), offers: categoryOffers, cheapest: categoryOffers[0], cheapest_comparable: null,
        total_offers: categoryOffers.length,
        source_outcomes: [{ source: 'category-regression-fixture', status: 'ok', offers_returned: categoryOffers.length }],
      });
      const categoryResult = await search(runtimeApi.base, query);
      assert.equal(categoryResult.status, 200, `${query} route status`);
      assert.deepEqual(categoryResult.body.offers.map((offer: any) => offer.title), [relevantTitle], `${query} preserves product and filters accessory`);
    }
  } finally { await runtimeApi.stop(); }

  // Text search deliberately does not assert exact model identity. Exercise the
  // SKU route separately to verify exact-only spread with two exact listings.
  mcp.reset();
  const skuOffers = [
    { source: 'runtime-exact-a', title: 'Кроссовки Model One', product_id: '123456789', price_rub: 12_000, currency: 'rub', in_stock: true, url: 'https://runtime-exact.invalid/a' },
    { source: 'runtime-exact-b', title: 'Кроссовки Model One', product_id: '123456789', price_rub: 13_000, currency: 'rub', in_stock: true, url: 'https://runtime-exact.invalid/b' },
    { source: 'runtime-other-model', title: 'Кроссовки Model Two', product_id: '987654321', price_rub: 100, currency: 'rub', in_stock: true, url: 'https://runtime-exact.invalid/other' },
  ];
  mcp.state.handler = () => structured({ ...headphones(), offers: skuOffers, cheapest: skuOffers[2], cheapest_comparable: skuOffers[0] });
  const skuResponse = await fetch(`${api.base}/api/search/code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: '123456789' }),
  });
  const skuBody = await skuResponse.json() as Record<string, any>;
  assert.equal(skuResponse.status, 200);
  assert.equal(skuBody.priceSpreadRub, 1_000, 'the non-exact 100 ₽ model must not affect spread between exact matches');
  assert.deepEqual(skuBody.offers.filter((offer: any) => offer.matchKind === 'exact').map((offer: any) => offer.priceRub), [12_000, 13_000]);
});

test('upstream truncation is reported as truncated without a false source error', async () => {
  const truncatedApi = await startApi(mcp.env);
  try {
    mcp.reset();
    mcp.state.inventory = { installed: ['regard'], searchable: ['regard'] };
    const offers = Array.from({ length: 10 }, (_, index) => ({
      source: 'regard', product_id: `truncated-${index}`, title: `Quizzical QZXV fixture ${index}`,
      price_rub: 2_000 + index, currency: 'rub', in_stock: true,
      url: `https://regard.invalid/item/truncated-${index}`,
    }));
    mcp.state.handler = () => structured({
      ...headphones(), offers, cheapest: offers[0], cheapest_comparable: offers[0], total_offers: 46,
      source_outcomes: [{ source: 'regard', status: 'ok', offers_returned: 46 }],
      sources_queried: ['regard'], sources_ok: ['regard'], complete: false,
      warnings: ['info:offers_omitted: 36 of 46 offers left out from the end of the ranked list'],
    });

    const result = await search(truncatedApi.base, 'quizzical qzxv fixture');
    assert.equal(result.status, 200);
    assert.equal(result.body.complete, false);
    assert.equal(result.body.coverageStatus, 'truncated');
    assert.equal(result.body.upstreamTotalOffers, 46);
    assert.equal(result.body.receivedOffers, 10);
    assert.equal(result.body.upstreamOmittedOffers, 36);
    assert.equal(result.body.truncationRetries, 0, 'a single-source result cannot be split further');
    assert.equal(result.body.warnings.some((warning: string) => warning.startsWith('source_counter_mismatch:')), false);
    assert.equal(result.body.warnings.some((warning: string) => warning.startsWith('source_coverage_mismatch:')), false);
  } finally { await truncatedApi.stop(); }
});

test('marketplace product photos survive the real API normalization path for Ozon, Yandex Market and AliExpress', async () => {
  const sources = ['wildberries', 'ozon', 'aliexpress', 'yandex_market'];
  mcp.state.inventory = { installed: sources, searchable: sources };
  const offers = [
    { source: 'wildberries', title: 'Наушники Sony WH-1000XM5 WB', price_rub: 29990, currency: 'rub', in_stock: true, product_id: '12345' },
    { source: 'ozon', title: 'Наушники Sony WH-1000XM5 Ozon', price_rub: 28990, currency: 'rub', in_stock: true, image_url: 'https://cdn.ozon.ru/main.webp' },
    { source: 'aliexpress', title: 'Наушники Sony WH-1000XM5 AliExpress', price_rub: 27990, currency: 'rub', in_stock: true, image_url: 'https://ae01.alicdn.com/kf/main.webp' },
    { source: 'yandex_market', title: 'Наушники Sony WH-1000XM5 Яндекс Маркет', price_rub: 30990, currency: 'rub', in_stock: true, image: { url: 'http://avatars.mds.yandex.net/get-mpic/123/orig' } },
  ];
  mcp.state.handler = () => structured({
    ...headphones(), offers, cheapest: offers[2], cheapest_comparable: null, total_offers: offers.length,
    source_outcomes: sources.map((source) => ({ source, status: 'ok', offers_returned: 1 })),
    sources_queried: sources, sources_ok: sources, complete: true,
  });
  const result = await search(api.base);
  assert.equal(result.status, 200);
  const bySource = new Map(result.body.offers.map((offer: any) => [offer.source, offer]));
  assert.equal((bySource.get('ozon') as any)?.imageUrl, 'https://cdn.ozon.ru/main.webp');
  assert.equal((bySource.get('aliexpress') as any)?.imageUrl, 'https://ae01.alicdn.com/kf/main.webp');
  assert.equal((bySource.get('yandex_market') as any)?.imageUrl, 'https://avatars.mds.yandex.net/get-mpic/123/orig');
  assert.equal((bySource.get('wildberries') as any)?.imageUrl ?? null, null, 'the pinned WB connector does not include image URLs in its search offer schema');
});
