/**
 * End-to-end text search: real App (jsdom) -> HTTP -> real API process -> MCP
 * protocol -> test-only Mock MCP. No marketplace or external host is contacted.
 */
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { headphones, startMockMcp, structured } from '../../api/test/support/mock-mcp';
import { startApi } from '../../api/test/support/api-server';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/' });
dom.window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as typeof dom.window.matchMedia;
dom.window.scrollTo = () => {};
// React detects the DOM when it is imported, so globals go in before the dynamic imports below.
for (const [key, value] of Object.entries({
  window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const document = dom.window.document;

let mcp: Awaited<ReturnType<typeof startMockMcp>>;
let api: Awaited<ReturnType<typeof startApi>>;
let unmount: () => void;
const searches: Array<{ url: string; method?: string; body: unknown }> = [];
const realFetch = globalThis.fetch;

before(async () => {
  mcp = await startMockMcp();
  api = await startApi(mcp.env);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('/')) return realFetch(input, init);
    if (url === '/api/search') searches.push({ url, method: init?.method, body: JSON.parse(String(init?.body)) });
    // The app's AbortSignal stays behind: Node's fetch is the only transport here.
    return realFetch(`${api.base}${url}`, { method: init?.method, headers: init?.headers, body: init?.body });
  }) as typeof fetch;
  const { createRoot } = await import('react-dom/client');
  const { default: App } = await import('../src/App');
  const root = createRoot(document.getElementById('root')!);
  await act(async () => { root.render(<App />); });
  unmount = () => root.unmount();
});
after(async () => {
  act(() => unmount?.());
  globalThis.fetch = realFetch;
  await api?.stop();
  await mcp?.stop();
  dom.window.close();
});
beforeEach(() => { mcp.reset(); searches.length = 0; });

async function waitFor(check: () => boolean, label: string) {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  }
  assert.fail(`timed out waiting for ${label}: ${document.body.textContent?.slice(0, 1500)}`);
}
const cards = () => [...document.querySelectorAll('.offer-card')];
const titles = () => cards().map((card) => card.querySelector('.offer-title')!.textContent);
const loading = () => document.querySelector('.loading-state') !== null;
const alertText = () => document.querySelector('.search-panel [role="alert"]')?.textContent ?? '';

async function submit(query: string) {
  const input = document.querySelector<HTMLInputElement>('#product-search')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, query);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await act(async () => { document.querySelector<HTMLButtonElement>('.search-submit')!.click(); });
}
async function search(query: string) {
  const requestCount = searches.length;
  await submit(query);
  await waitFor(() => searches.length > requestCount, 'search request to reach the API');
  await waitFor(() => !loading(), 'search to finish');
}

test('typed query reaches the API and offers render as cards', async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  mcp.state.handler = async () => { await gate; return structured(headphones()); };
  await submit('наушники');
  assert.ok(loading(), 'loading state is visible while the search is pending');
  assert.ok(document.querySelector<HTMLButtonElement>('.search-submit')!.disabled);
  release();
  await waitFor(() => cards().length === 3, 'three cards');

  assert.deepEqual(searches, [{ url: '/api/search', method: 'POST', body: { query: 'наушники', inStockOnly: true } }]);
  assert.equal(mcp.calls.length, 1);
  const card = cards()[0]!;
  assert.equal(card.querySelector('.offer-title')!.textContent, 'Наушники беспроводные Fixture One');
  assert.match(card.querySelector('.offer-source')!.textContent!, /fixture-shop-a/);
  assert.equal(card.querySelector('.offer-price-row strong')!.textContent!.replace(/\s/g, ' '), '1 999,50 ₽');
  assert.equal(card.querySelector<HTMLAnchorElement>('a.store-link')!.href, 'https://fixture-shop-a.invalid/item/a-100');
  assert.equal(loading(), false);
});

test('a repeated search replaces the previous results', async () => {
  const next = { source: 'fixture-shop-c', title: 'Наушники беспроводные Fixture Two', price_rub: 100, in_stock: true };
  mcp.state.inventory = { installed: ['fixture-shop-c'], searchable: ['fixture-shop-c'] };
  mcp.state.handler = () => structured({ ...headphones(), offers: [next], cheapest: next, cheapest_comparable: next,
    total_offers: 1, source_outcomes: [{ source: 'fixture-shop-c', status: 'ok', offers_returned: 1 }],
    sources_queried: ['fixture-shop-c'], sources_ok: ['fixture-shop-c'], complete: true });
  const requestCount = searches.length;
  await search('другие наушники');
  assert.equal(searches.length, requestCount + 1);
  assert.deepEqual((searches.at(-1)?.body as { query?: string })?.query, 'другие наушники');
  assert.deepEqual(titles(), ['Наушники беспроводные Fixture Two']);
});

test('listings with the same title and no URL render as separate cards', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const bare = (price_rub: number) => ({ source: 'fixture-shop-c', title: 'Одинаковое название', price_rub, in_stock: true });
  mcp.state.inventory = { installed: ['fixture-shop-c'], searchable: ['fixture-shop-c'] };
  mcp.state.handler = () => structured({ ...headphones(), offers: [bare(100), bare(200)], cheapest: bare(100), cheapest_comparable: bare(100),
    total_offers: 2, source_outcomes: [{ source: 'fixture-shop-c', status: 'ok', offers_returned: 2 }],
    sources_queried: ['fixture-shop-c'], sources_ok: ['fixture-shop-c'], complete: true });
  await search('дубли');
  assert.equal(cards().length, 2);
  assert.equal(errors.mock.calls.length, 0);
});

test('an empty answer is shown as empty', async () => {
  mcp.state.inventory = { installed: ['fixture-shop-a'], searchable: ['fixture-shop-a'] };
  mcp.state.handler = () => structured({ ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0,
    source_outcomes: [{ source: 'fixture-shop-a', status: 'ok', offers_returned: 0 }],
    sources_queried: ['fixture-shop-a'], sources_ok: ['fixture-shop-a'], complete: true });
  await search('ничего');
  assert.equal(cards().length, 0);
  assert.match(document.querySelector('#results')!.textContent!, /Источники не вернули предложений/);
  assert.equal(alertText(), '');
});

test('a blocked source is explained instead of being presented as product absence', async () => {
  mcp.state.inventory = { installed: ['wildberries'], searchable: ['wildberries'] };
  mcp.state.handler = () => structured({
    ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0,
    sources_queried: ['wildberries'], sources_ok: [], complete: false,
    source_outcomes: [{ source: 'wildberries', status: 'blocked', error_code: 'transport_down', message: 'synthetic upstream refusal', offers_returned: 0 }],
    warnings: [],
  });
  await search('наушники');
  assert.equal(cards().length, 0);
  const outcomes = document.querySelector('.source-outcomes')?.textContent ?? '';
  assert.match(outcomes, /wildberries/);
  assert.match(outcomes, /transport_down/);
  assert.match(outcomes, /Заблокирован/);
  const warning = document.querySelector('.results-section .notice-warning')?.textContent ?? '';
  assert.match(warning, /Пустая выдача не означает, что товара нет в магазинах/);
});

test('does not display the minimum offer price as comparable when API returns null', async () => {
  const cheapOffer = { source: 'fixture-shop-z', title: 'Наушники без подтверждённого comparable', price_rub: 99, in_stock: true };
  mcp.state.inventory = { installed: ['fixture-shop-z'], searchable: ['fixture-shop-z'] };
  mcp.state.handler = () => structured({ ...headphones(), offers: [cheapOffer], cheapest: cheapOffer, cheapest_comparable: null,
    total_offers: 1, source_outcomes: [{ source: 'fixture-shop-z', status: 'ok', offers_returned: 1 }],
    sources_queried: ['fixture-shop-z'], sources_ok: ['fixture-shop-z'], complete: true });
  await search('наушники');
  assert.equal(cards().length, 1);
  assert.equal(document.querySelector('.result-price-card strong')?.textContent, '—');
  assert.match(document.querySelector('.result-price-card')?.textContent ?? '', /Сопоставимая цена не подтверждена/);
});

test('distinguishes no relevant matches from sources that returned no cards', async () => {
  const accessory = { source: 'fixture-shoes', title: 'Аксессуар для кроссовок', price_rub: 120, in_stock: true };
  mcp.state.inventory = { installed: ['fixture-shoes'], searchable: ['fixture-shoes'] };
  mcp.state.handler = () => structured({
    ...headphones(), offers: [accessory], cheapest: accessory, cheapest_comparable: accessory,
    total_offers: 1, source_outcomes: [{ source: 'fixture-shoes', status: 'ok', offers_returned: 1 }],
    sources_queried: ['fixture-shoes'], sources_ok: ['fixture-shoes'], complete: true,
  });
  await search('кроссовки');
  assert.equal(cards().length, 0);
  assert.match(document.querySelector('#results')?.textContent ?? '', /Карточки получены, но подходящих предложений нет/);
  assert.match(document.querySelector('#results')?.textContent ?? '', /не прошла фильтры доступности и релевантности/);
});

test('an MCP failure shows a clear error and removes old cards', async () => {
  await search('наушники');
  assert.equal(cards().length, 3);
  mcp.state.handler = () => ({ isError: true, content: [{ type: 'text', text: 'boom' }] });
  await search('наушники снова');
  assert.match(alertText(), /Не удалось получить ответ от сервиса сравнения/);
  assert.equal(cards().length, 0);
  assert.equal(document.querySelector('#results'), null);
});

test('partial grouped results keep healthy offers and visibly mark source errors', async () => {
  const previousApi = api;
  api = await startApi(mcp.env);
  await previousApi.stop();
  const sources = Array.from({ length: 18 }, (_, index) => `fixture-source-${String(index).padStart(2, '0')}`);
  mcp.state.inventory = { installed: sources, searchable: sources };
  mcp.state.handler = async (args) => {
    const group = args.sources as string[];
    if (group[0] === sources[9]) throw new Error('synthetic group transport failure');
    const offers = group.map((source, index) => ({
      source, product_id: `partial-${source}`, title: `Наушники беспроводные Fixture ${index}`,
      price_rub: 1_000 + index, currency: 'rub', in_stock: true,
      url: `https://${source}.invalid/item/partial-${index}`,
    }));
    return structured({
      ...headphones(), offers, cheapest: offers[0], cheapest_comparable: offers[0], total_offers: offers.length,
      source_outcomes: group.map((source) => ({ source, status: 'ok', offers_returned: 1 })),
      sources_queried: group, sources_ok: group, complete: true,
    });
  };

  await search('наушники');
  assert.equal(cards().length, 9, 'offers from the successful source group remain visible');
  const completeness = document.querySelector('.completeness');
  assert.equal(completeness?.getAttribute('data-coverage'), 'errors');
  assert.match(completeness?.textContent ?? '', /Ошибки источников/);
  assert.match(document.querySelector('.results-heading-row')?.textContent ?? '', /Выдача может быть неполной/);
  assert.match(document.querySelector('.results-section .notice-warning')?.textContent ?? '', /source_group_error/);
  assert.match(document.querySelector('.source-outcomes')?.textContent ?? '', /Ошибка/);
});

test('upstream-truncated cards are not presented as a complete UI result', async () => {
  const previousApi = api;
  api = await startApi(mcp.env);
  await previousApi.stop();
  mcp.state.inventory = { installed: ['fixture-shop-a'], searchable: ['fixture-shop-a'] };
  const offers = Array.from({ length: 10 }, (_, index) => ({
    source: 'fixture-shop-a', product_id: `truncated-${index}`, title: `Наушники Fixture ${index}`,
    price_rub: 2_000 + index, currency: 'rub', in_stock: true,
    url: `https://fixture-shop-a.invalid/item/truncated-${index}`,
  }));
  mcp.state.handler = () => structured({
    ...headphones(), offers, cheapest: offers[0], cheapest_comparable: offers[0], total_offers: 46,
    source_outcomes: [{ source: 'fixture-shop-a', status: 'ok', offers_returned: 46 }],
    sources_queried: ['fixture-shop-a'], sources_ok: ['fixture-shop-a'], complete: false,
    warnings: ['info:offers_omitted: 36 of 46 offers left out from the end of the ranked list'],
  });

  await search('наушники');
  assert.equal(cards().length, 10);
  const completeness = document.querySelector('.completeness');
  assert.equal(completeness?.getAttribute('data-coverage'), 'truncated');
  assert.match(completeness?.textContent ?? '', /Ответ усечён/);
  assert.match(document.querySelector('.results-heading-row')?.textContent ?? '', /Выдача может быть неполной/);
  assert.match(document.querySelector('.coverage-counts')?.textContent ?? '', /Всего у upstream: 46 · получено: 10 · опущено: 36/);
});

// Keep last: it uses up the API's 12-per-minute search limit.
test('hitting the rate limit is explained in Russian', async () => {
  for (let i = 0; i < 13 && !/Слишком много|Too Many/.test(alertText()); i += 1) await search('наушники');
  assert.match(alertText(), /Слишком много запросов/);
});
