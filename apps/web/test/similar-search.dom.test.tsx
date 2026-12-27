import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import App from '../src/App';
import type { Offer } from '../src/types';

const sourceOffer: Offer = {
  id: 'source', source: 'ozon', title: 'Adidas Samba', priceRub: 1_000, url: 'https://www.ozon.ru/product/adidas-samba-42/',
  seller: 'Adidas Store', inStock: true, observedAt: null, comparable: false, imageUrl: null, currency: 'rub', currencyExplicit: true,
  brand: 'Adidas', article: 'SAMB-42', identity: { brand: 'Adidas', model: 'Samba OG', mpn: '', gtin: '', variantAttributes: {}, nativeProductId: 'p1', source: 'ozon' },
};
const foundOffer: Offer = { ...sourceOffer, id: 'found', title: 'Samba style shoes', brand: null, article: null, identity: null, productId: null, variantId: null, matchKind: null };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function setup() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/#favorites' });
  const names = ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Node', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT'];
  const previous = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator }, localStorage: { configurable: true, value: dom.window.localStorage },
    HTMLElement: { configurable: true, value: dom.window.HTMLElement }, Node: { configurable: true, value: dom.window.Node },
    MutationObserver: { configurable: true, value: dom.window.MutationObserver }, IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true, writable: true },
  });
  dom.window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as typeof dom.window.matchMedia;
  dom.window.scrollTo = () => {};
  return { dom, restore: () => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  } };
}
const wait = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount(dom: JSDOM): Promise<Root> {
  const root = createRoot(dom.window.document.getElementById('root')!);
  await act(async () => { root.render(<App />); await wait(); });
  return root;
}

test('one favorite can launch a real text search with explicit source context; client does not manufacture similar classification', async () => {
  const { dom, restore } = setup();
  const originalFetch = globalThis.fetch;
  const searchRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/status')) return json({ status: 'ok', services: { api: 'ready', compare: 'ready' } });
    if (url.endsWith('/api/features')) return json({ features: { photo_search: { available: false } } });
    if (url.endsWith('/api/marketplaces')) return json({ searchable: [] });
    if (url.endsWith('/api/search/jobs')) return new Response(JSON.stringify({ error: 'Job API not available in this fixture' }), { status: 404, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/api/search')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      searchRequests.push({ url, body });
      return json({ mode: 'text', query: body.query, offers: [foundOffer], sourceOutcomes: [{ source: 'ozon', status: 'ok', offersReturned: 1 }], complete: true, totalOffers: 1, warnings: [], checkedAt: '2026-12-22T00:00:00.000Z', cheapestComparable: null });
    }
    throw new Error(`Unexpected test-only request: ${url}`);
  }) as typeof fetch;

  try {
    dom.window.localStorage.setItem('buywise-favorites-v1', JSON.stringify([sourceOffer]));
    const savedCartOffer = { ...sourceOffer, id: 'cart-only', source: 'fixture-shop', url: 'https://fixture.invalid/cart-item' };
    dom.window.localStorage.setItem('buywise-cart-v2', JSON.stringify([{ offer: savedCartOffer, quantity: 1, addedAt: '2026-12-01T00:00:00.000Z' }]));
    const root = await mount(dom);
    const card = dom.window.document.querySelector('article.offer-card')!;
    assert.ok(card);
    assert.equal(dom.window.document.querySelectorAll('article.offer-card').length, 1, 'one saved offer is enough to launch the action');
    await act(async () => { card.querySelector<HTMLButtonElement>('.similar-search-button')!.click(); await wait(); await wait(); });

    assert.equal(searchRequests.length, 1);
    assert.equal(searchRequests[0]?.url, '/api/search');
    assert.deepEqual(searchRequests[0]?.body, { query: 'Adidas Samba Samba OG SAMB-42', inStockOnly: true });
    assert.match(dom.window.document.querySelector('.results-heading-row h2')?.textContent ?? '', /Похожие товары на Adidas Samba/);
    assert.match(dom.window.document.body.textContent ?? '', /Результаты поиска по названию товара\. Точное совпадение модели не подтверждено/);
    assert.equal(dom.window.document.querySelector('.offer-group h3')?.textContent, 'Другие предложения');
    assert.equal(dom.window.document.querySelector('.offer-group h3')?.textContent === 'Похожие товары', false);
    assert.equal(dom.window.localStorage.getItem('buywise-cart-v2') !== null, true, 'similar search keeps saved cart data');
    assert.equal(JSON.parse(dom.window.localStorage.getItem('buywise-favorites-v1') ?? '[]').length, 1);

    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.offer-title')!.click(); await wait(); });
    const sellerPage = dom.window.document.querySelector<HTMLAnchorElement>('.detail-actions a.store-link');
    assert.equal(sellerPage?.getAttribute('href'), sourceOffer.url);
    assert.equal(sellerPage?.getAttribute('target'), '_blank', 'seller page remains a distinct external link');
    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.close-dialog')!.click(); await wait(); });

    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.similar-origin-link')!.click(); await wait(); });
    assert.equal(dom.window.document.querySelector('[role="dialog"] h2')?.textContent, 'Предложение');
    assert.match(dom.window.document.querySelector('.detail-info h3')?.textContent ?? '', /Adidas Samba/);
    await act(async () => { [...dom.window.document.querySelectorAll<HTMLButtonElement>('.detail-actions button')].find((button) => button.textContent?.includes('Похожие товары'))!.click(); await wait(); await wait(); });
    assert.equal(searchRequests.length, 2, 'detail dialog action reuses the same text search route');
    assert.equal(searchRequests[1]?.url, '/api/search');
    assert.match(dom.window.document.querySelector('.results-heading-row h2')?.textContent ?? '', /Похожие товары на Adidas Samba/);
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});

test('clicking the photo opens the same offer dialog and favorite toggle remains an independent sibling control', async () => {
  const { dom, restore } = setup();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/status')) return json({ status: 'ok', services: { api: 'ready', compare: 'ready' } });
    if (url.endsWith('/api/features')) return json({ features: { photo_search: { available: false } } });
    if (url.endsWith('/api/marketplaces')) return json({ searchable: [] });
    throw new Error(`Unexpected test-only request: ${url}`);
  }) as typeof fetch;
  try {
    dom.window.localStorage.setItem('buywise-favorites-v1', JSON.stringify([sourceOffer]));
    const root = await mount(dom);
    const photoButton = dom.window.document.querySelector<HTMLButtonElement>('.offer-visual .product-image-trigger')!;
    assert.equal(photoButton.getAttribute('aria-label'), 'Открыть карточку товара: Adidas Samba');
    await act(async () => { photoButton.click(); await wait(); });
    assert.match(dom.window.document.querySelector('.detail-info h3')?.textContent ?? '', /Adidas Samba/);
    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.close-dialog')!.click(); await wait(); });
    const heart = dom.window.document.querySelector<HTMLButtonElement>('.favorite-toggle')!;
    await act(async () => { heart.click(); await wait(); });
    assert.equal(dom.window.document.querySelector('article.offer-card'), null, 'favorite control removes only the saved offer and did not open its detail dialog');
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});
