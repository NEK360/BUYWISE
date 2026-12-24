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
  await submit(query);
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
  const history = JSON.parse(dom.window.localStorage.getItem('buywise-history-v1') ?? '[]') as Array<Record<string, unknown>>;
  assert.deepEqual(Object.keys(history[0] ?? {}).sort(), ['checkedAt', 'id', 'label', 'mode', 'stores', 'submitted'].sort(),
    'local search history stores only the explicit user-facing history fields');
  assert.equal(JSON.stringify(history).includes('diagnostic'), false);
});

test('a repeated search replaces the previous results', async () => {
  const next = { source: 'fixture-shop-c', title: 'Второй ответ', price_rub: 100, in_stock: true };
  mcp.state.handler = () => structured({ ...headphones(), offers: [next], cheapest: next, cheapest_comparable: next });
  await search('другие наушники');
  assert.deepEqual(titles(), ['Второй ответ']);
});

test('listings with the same title and no URL render as separate cards', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const bare = (price_rub: number) => ({ source: 'fixture-shop-c', title: 'Одинаковое название', price_rub, in_stock: true });
  mcp.state.handler = () => structured({ ...headphones(), offers: [bare(100), bare(200)], cheapest: bare(100), cheapest_comparable: bare(100) });
  await search('дубли');
  assert.equal(cards().length, 2);
  assert.equal(errors.mock.calls.length, 0);
});

test('an empty answer is shown as empty', async () => {
  mcp.state.handler = () => structured({ ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0 });
  await search('ничего');
  assert.equal(cards().length, 0);
  assert.match(document.querySelector('#results')!.textContent!, /Подходящих предложений не найдено/);
  assert.equal(alertText(), '');
});

test('a blocked Wildberries source is explained instead of being presented as product absence', async () => {
  mcp.state.handler = () => structured({ ...headphones(), offers: [], cheapest: null, cheapest_comparable: null, total_offers: 0, sources_queried: ['wildberries'], sources_ok: [], complete: false, source_outcomes: [{ source: 'wildberries', status: 'blocked', error_code: 'transport_down', message: 'Wildberries refused HTTP 403', offers_returned: 0 }] });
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
  mcp.state.handler = () => structured({ ...headphones(), offers: [cheapOffer], cheapest: cheapOffer, cheapest_comparable: null });
  await search('наушники');
  assert.equal(cards().length, 1);
  assert.equal(document.querySelector('.result-price-card strong')?.textContent, '—');
  assert.match(document.querySelector('.result-price-card')?.textContent ?? '', /Сопоставимая цена не подтверждена/);
});

test('distinguishes no relevant matches from sources that returned no cards', async () => {
  const accessory = { source: 'fixture-shoes', title: 'Аксессуар для кроссовок', price_rub: 120, in_stock: true };
  mcp.state.handler = () => structured({
    ...headphones(), offers: [accessory], cheapest: accessory, cheapest_comparable: accessory,
    total_offers: 1, source_outcomes: [{ source: 'fixture-shoes', status: 'ok', offers_returned: 1 }],
    sources_queried: ['fixture-shoes'], sources_ok: ['fixture-shoes'], complete: true,
  });
  await search('кроссовки');
  assert.equal(cards().length, 0);
  assert.match(document.querySelector('#results')?.textContent ?? '', /Подходящих предложений не найдено/);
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

// Keep last: it uses up the API's 12-per-minute search limit.
test('hitting the rate limit is explained in Russian', async () => {
  for (let i = 0; i < 13 && !/Слишком много|Too Many/.test(alertText()); i += 1) await search('наушники');
  assert.match(alertText(), /Слишком много запросов/);
});
