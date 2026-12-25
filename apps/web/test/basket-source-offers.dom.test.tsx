import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import App from '../src/App.tsx';
import type { Offer } from '../src/types.ts';

const savedOffer: Offer = {
  id: 'cart-source-seed', source: 'other-shop', title: 'Тестовый товар из корзины', priceRub: 1000,
  url: 'https://fixture.invalid/cart-seed', seller: 'Существующий продавец', inStock: true,
  observedAt: null, comparable: true, currencyExplicit: true,
};
const extraOffer: Offer = {
  id: 'cart-source-seed-2', source: 'other-shop', title: 'Вторая тестовая позиция', priceRub: 2000,
  url: 'https://fixture.invalid/cart-seed-2', seller: 'Второй продавец', inStock: true,
  observedAt: null, comparable: true, currencyExplicit: true,
};
const pickedOffer: Offer = {
  id: 'ozon-picked-card', source: 'ozon', title: 'Предложение Ozon от продавца B', priceRub: 1250,
  url: 'https://fixture.invalid/ozon-picked', seller: 'Продавец B', inStock: true,
  observedAt: '2026-12-25T10:00:00.000Z', comparable: true, currencyExplicit: true,
  productId: 'ozon-picked-card', variantId: 'black',
};

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}
function turn() { return new Promise((resolve) => setTimeout(resolve, 0)); }
function installGlobals(dom: JSDOM) {
  const keys = ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Node', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT'];
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator },
    localStorage: { configurable: true, value: dom.window.localStorage },
    HTMLElement: { configurable: true, value: dom.window.HTMLElement },
    Node: { configurable: true, value: dom.window.Node },
    MutationObserver: { configurable: true, value: dom.window.MutationObserver },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true, writable: true },
  });
  dom.window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as typeof dom.window.matchMedia;
  dom.window.scrollTo = () => {};
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

test('cart comparison opens one marketplace detail, keeps its cards after adding and returns without losing existing cart data', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/#cart' });
  const restore = installGlobals(dom);
  const originalFetch = globalThis.fetch;
  const requests: Array<{ body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/api/status')) return jsonResponse({ status: 'ok', services: { api: 'ready', compare: 'ready' } });
    if (path.endsWith('/api/features')) return jsonResponse({ features: { photo_search: { available: false } } });
    if (path.endsWith('/api/marketplaces')) return jsonResponse({ searchable: ['ozon'] });
    if (path.endsWith('/api/basket/compare')) return jsonResponse({
      result: {
        items: [{ query: savedOffer.title, best_offer: { source: 'ozon', title: pickedOffer.title, price_rub: 1250, in_stock: true, url: pickedOffer.url } }],
        single_store_totals: [{ source: 'ozon', complete_coverage: false, total_rub: 1250, matched_items: [savedOffer.title], missing_items: [extraOffer.title] }],
        split_basket_total_rub: 1250, split_complete: false, split_missing_items: [extraOffer.title], warnings: [],
      },
    });
    if (path.endsWith('/api/basket/source-offers')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      requests.push({ body });
      return jsonResponse({
        source: 'ozon', checkedAt: '2026-12-25T10:00:00.000Z',
        items: [
          { query: savedOffer.title, sourceOutcome: { source: 'ozon', status: 'ok', offersReturned: 1, elapsedMs: 10 }, offers: [pickedOffer], checkedAt: '2026-12-25T10:00:00.000Z', error: null },
          { query: extraOffer.title, sourceOutcome: { source: 'ozon', status: 'ok', offersReturned: 0, elapsedMs: 10 }, offers: [], checkedAt: '2026-12-25T10:00:00.000Z', error: null },
        ],
      });
    }
    throw new Error('Unexpected request in DOM fixture: ' + path);
  }) as typeof fetch;
  let root: Root | undefined;
  try {
    dom.window.localStorage.setItem('buywise-cart-v2', JSON.stringify([
      { offer: savedOffer, quantity: 1, addedAt: '2026-12-25T10:00:00.000Z' },
      { offer: extraOffer, quantity: 1, addedAt: '2026-12-25T10:01:00.000Z' },
    ]));
    dom.window.localStorage.setItem('buywise-favorites-v1', JSON.stringify([]));
    root = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root!.render(<App />); await turn(); });
    await act(async () => {
      dom.window.document.querySelector<HTMLButtonElement>('.primary-button.compare-button')!.click();
      await turn(); await turn();
    });
    const marketplaceButton = dom.window.document.querySelector<HTMLButtonElement>('.basket-store-open');
    assert.ok(marketplaceButton);
    await act(async () => { marketplaceButton.click(); await turn(); await turn(); });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].body.source, 'ozon');
    assert.deepEqual(requests[0].body.items, [savedOffer.title, extraOffer.title]);
    assert.match(dom.window.document.body.textContent ?? '', /ПРЕДЛОЖЕНИЯ ПЛОЩАДКИ/i);
    assert.match(dom.window.document.body.textContent ?? '', /Предложение Ozon от продавца B/);
    assert.match(dom.window.document.body.textContent ?? '', /Продавец B/);
    await act(async () => {
      const favorite = dom.window.document.querySelector<HTMLButtonElement>('.favorite-toggle');
      assert.ok(favorite); favorite.click(); await turn();
    });
    const storedFavorites = JSON.parse(dom.window.localStorage.getItem('buywise-favorites-v1') ?? '[]') as Offer[];
    assert.equal(storedFavorites.some((offer) => offer.id === pickedOffer.id), true);
    await act(async () => {
      const add = dom.window.document.querySelector<HTMLButtonElement>('.add-cart-button');
      assert.ok(add); add.click(); await turn();
    });
    assert.match(dom.window.document.body.textContent ?? '', /ПРЕДЛОЖЕНИЯ ПЛОЩАДКИ/i);
    const storedCart = JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]') as Array<{ offer: Offer }>;
    assert.equal(storedCart.some((item) => item.offer.id === pickedOffer.id), true);
    await act(async () => {
      dom.window.document.querySelector<HTMLButtonElement>('.basket-source-back')!.click(); await turn();
    });
    assert.doesNotMatch(dom.window.document.body.textContent ?? '', /ПРЕДЛОЖЕНИЯ ПЛОЩАДКИ/i);
    assert.equal((JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]') as unknown[]).length, 3);
  } finally {
    await act(async () => { root?.unmount(); });
    globalThis.fetch = originalFetch;
    restore();
    dom.window.close();
  }
});
