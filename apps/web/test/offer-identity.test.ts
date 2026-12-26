import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCart, loadFavorites } from '../src/storage.ts';
import { offerKey } from '../src/offerIdentity.ts';
import type { Offer } from '../src/types.ts';

const offer = (overrides: Partial<Offer> = {}): Offer => ({
  id: '',
  source: 'Wildberries',
  title: 'Наушники беспроводные',
  priceRub: 1999,
  url: null,
  seller: 'Продавец А',
  inStock: true,
  observedAt: null,
  comparable: true,
  currencyExplicit: true,
  ...overrides,
});

function withStorage<T>(run: (data: Map<string, string>) => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) },
  });
  try { return run(data); }
  finally { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else delete (globalThis as { localStorage?: Storage }).localStorage; }
}

test('same-title same-source offers without listing/native URLs retain distinct stable identities', () => {
  const sellerA = offer();
  const sellerB = offer({ seller: 'Продавец Б' });
  const priceB = offer({ priceRub: 2499 });
  assert.equal(new Set([sellerA, sellerB, priceB].map(offerKey)).size, 3);
  assert.equal(offerKey(sellerA), offerKey({ ...sellerA }));
  assert.equal(offerKey(sellerA), offerKey({ ...sellerA, source: 'WILDBERRIES' }));
});

test('favorites and cart restore distinct same-title offers from localStorage', () => withStorage((data) => {
  const first = offer();
  const second = offer({ priceRub: 2499, seller: 'Продавец Б' });
  data.set('buywise-favorites-v1', JSON.stringify([first, second]));
  data.set('buywise-cart-v2', JSON.stringify([
    { offer: first, quantity: 1, addedAt: '2026-12-22T00:00:00.000Z' },
    { offer: second, quantity: 2, addedAt: '2026-12-22T00:00:00.000Z' },
  ]));

  const favorites = loadFavorites();
  const cart = loadCart();
  assert.equal(favorites.length, 2);
  assert.equal(new Set(favorites.map(offerKey)).size, 2);
  assert.equal(cart.length, 2);
  assert.equal(new Set(cart.map((item) => offerKey(item.offer))).size, 2);
  assert.deepEqual(cart.map((item) => item.quantity), [1, 2], 'restored cart listings preserve their saved local quantities');
}));
