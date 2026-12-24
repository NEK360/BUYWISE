import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { headphones, startMockMcp, structured } from './support/mock-mcp.js';
import { startApi } from './support/api-server.js';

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

test('text search calls compare_prices once and returns normalized offers', async () => {
  const { status, body } = await search(api.base);
  assert.equal(status, 200);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, in_stock_only: true, sort_by: 'price' } }]);
  assert.equal(body.offers.length, 3);
  assert.equal(body.complete, true);
  const [first] = body.offers;
  assert.deepEqual(
    [first.title, first.priceRub, first.currency, first.source, first.url, first.productId, first.seller],
    ['Наушники беспроводные Fixture One', 1999.5, 'rub', 'fixture-shop-a', 'https://fixture-shop-a.invalid/item/a-100', 'a-100', 'Тестовый продавец'],
  );
});

test('POST /api/search forwards only the selected source and omits the legacy source filter', async () => {
  const selected = await search(api.base, 'наушники', ['wildberries']);
  assert.equal(selected.status, 200);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, sources: ['wildberries'], in_stock_only: true, sort_by: 'price' } }]);

  mcp.reset();
  const legacy = await search(api.base);
  assert.equal(legacy.status, 200);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, in_stock_only: true, sort_by: 'price' } }]);
});

test('normalization keeps distinct same-title same-source offers without URLs or native ids', async () => {
  mcp.state.handler = () => structured({
    ...headphones(),
    offers: [
      { title: 'Наушники Fixture', source: 'fixture-shop-a', price_rub: 1999, currency: 'rub', in_stock: true, seller: 'Продавец А' },
      { title: 'Наушники Fixture', source: 'fixture-shop-a', price_rub: 2499, currency: 'rub', in_stock: true, seller: 'Продавец Б' },
    ],
    cheapest: null,
    cheapest_comparable: null,
  });
  const { status, body } = await search(api.base);
  assert.equal(status, 200);
  assert.equal(body.offers.length, 2);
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
  const partial = await search(api.base);
  assert.equal(partial.status, 200);
  assert.equal(partial.body.complete, false);
  assert.equal(partial.body.offers.length, 1);
  assert.deepEqual([partial.body.offers[0].priceRub, partial.body.offers[0].url], [null, null]);
});

test('a Wildberries API refusal remains a blocked source outcome, not a successful no-match claim', async () => {
  mcp.state.handler = () => structured({ ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0, sources_queried: ['wildberries'], sources_ok: [], complete: false, source_outcomes: [{ source: 'wildberries', status: 'blocked', error_code: 'transport_down', message: 'Wildberries refused HTTP 403', offers_returned: 0 }] });
  const { status, body } = await search(api.base, 'наушники', ['wildberries']);
  assert.equal(status, 200);
  assert.deepEqual(body.offers, []);
  assert.equal(body.complete, false);
  assert.deepEqual(body.sourcesQueried, ['wildberries']);
  assert.deepEqual(body.sourcesOk, []);
  assert.equal(body.sourceOutcomes[0]?.status, 'blocked');
  assert.equal(body.sourceOutcomes[0]?.errorCode, 'transport_down');
  assert.equal(body.sourceOutcomes[0]?.offersReturned, 0);
  assert.deepEqual(mcp.calls, [{ name: 'compare_prices', args: { query: 'наушники', per_source_limit: 5, sources: ['wildberries'], in_stock_only: true, sort_by: 'price' } }]);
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
