import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import App from '../src/App';
import type { Offer } from '../src/types';

const savedOffer: Offer = {
  id: 'listing-9', source: 'ozon', title: 'Adidas Samba', priceRub: 1_000,
  url: 'https://www.ozon.ru/product/adidas-samba-42/', seller: 'Adidas Store', inStock: true, observedAt: '2026-12-01T00:00:00.000Z',
  comparable: true, imageUrl: null, currency: 'rub', currencyExplicit: true, priceKind: 'regular', productId: 'p9', variantId: '42',
};
const currentOffer: Offer = { ...savedOffer, id: 'fresh-9', priceRub: 900, observedAt: '2026-12-22T12:00:00.000Z' };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function setup() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://buywise.test/#cart' });
  const names = ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Node', 'MutationObserver', 'IS_REACT_ACT_ENVIRONMENT', 'Notification'];
  const previous = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  let permissionRequests = 0;
  class StubNotification {
    static permission: NotificationPermission = 'default';
    static async requestPermission(): Promise<NotificationPermission> { permissionRequests += 1; this.permission = 'granted'; return this.permission; }
    constructor(_title: string, _options?: NotificationOptions) {}
  }
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator }, localStorage: { configurable: true, value: dom.window.localStorage },
    HTMLElement: { configurable: true, value: dom.window.HTMLElement }, Node: { configurable: true, value: dom.window.Node },
    MutationObserver: { configurable: true, value: dom.window.MutationObserver },
    IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true, writable: true },
    Notification: { configurable: true, value: StubNotification as unknown as typeof Notification },
  });
  dom.window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as typeof dom.window.matchMedia;
  dom.window.scrollTo = () => {};
  return { dom, previous, permissionRequests: () => permissionRequests, restore: () => {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  } };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('checks an eligible cart offer through the existing link API, persists a real drop, and only asks for browser permission on click', async () => {
  const { dom, permissionRequests, restore } = setup();
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/status')) return json({ status: 'ok', services: { api: 'ready', compare: 'ready' } });
    if (url.endsWith('/api/features')) return json({ features: { photo_search: { available: false } } });
    if (url.endsWith('/api/marketplaces')) return json({ searchable: [] });
    if (url.endsWith('/api/search/link')) {
      calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
      return json({ offers: [currentOffer], checkedAt: '2026-12-22T12:00:00.000Z' });
    }
    throw new Error(`Unexpected test-only request: ${url}`);
  }) as typeof fetch;

  try {
    dom.window.localStorage.setItem('buywise-cart-v2', JSON.stringify([{ offer: savedOffer, quantity: 2, addedAt: '2026-12-01T00:00:00.000Z' }]));
    const root: Root = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root.render(<App />); await wait(750); await wait(20); });
    assert.equal(calls.length, 1, 'app entry automatically starts one cooldown-protected link verification');
    assert.equal(calls[0]?.url, '/api/search/link');
    assert.deepEqual(calls[0]?.body, { url: savedOffer.url, inStockOnly: true });
    assert.match(dom.window.document.body.textContent ?? '', /Цена снизилась!/);
    assert.match(dom.window.document.body.textContent ?? '', /подешевел на 100 ₽/);
    assert.match(dom.window.document.body.textContent ?? '', /Было 1[\u00a0\u202f ]000 ₽ → стало 900 ₽/);
    assert.match(dom.window.document.body.textContent ?? '', /1[\u00a0\u202f ]800 ₽/, 'cart saved total reflects the latest confirmed price times quantity');
    assert.equal(permissionRequests(), 0, 'permission is never requested on page open');
    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.price-check-button')!.click(); await wait(0); });
    assert.equal(calls.length, 1, 'manual repeated check respects cooldown and does not duplicate the same decrease');

    const storedCart = JSON.parse(dom.window.localStorage.getItem('buywise-cart-v2') ?? '[]') as Array<{ priceTracking?: { baselinePriceRub?: number; latestConfirmedPriceRub?: number } }>;
    assert.equal(storedCart[0]?.priceTracking?.baselinePriceRub, 1_000);
    assert.equal(storedCart[0]?.priceTracking?.latestConfirmedPriceRub, 900);
    const notifications = JSON.parse(dom.window.localStorage.getItem('buywise-price-drop-notifications-v1') ?? '[]') as unknown[];
    assert.equal(notifications.length, 1, 'drop history persists separately from the cart');

    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.price-notification .text-action')!.click(); await wait(0); });
    assert.match(dom.window.document.querySelector('.detail-info h3')?.textContent ?? '', /Adidas Samba/);
    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.close-dialog')!.click(); await wait(0); });

    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.cart-thumbnail .product-image-trigger')!.click(); await wait(0); });
    assert.match(dom.window.document.querySelector('.detail-info h3')?.textContent ?? '', /Adidas Samba/);
    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('.close-dialog')!.click(); await wait(0); });

    await act(async () => {
      dom.window.document.querySelector<HTMLButtonElement>('.price-notifications button')!.click();
      await wait(0);
    });
    assert.equal(permissionRequests(), 1, 'permission is requested only after explicit opt-in');
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = originalFetch;
    restore();
  }
});
