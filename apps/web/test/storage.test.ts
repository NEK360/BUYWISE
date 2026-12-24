import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCart, loadCity, loadFavorites, loadHistory, loadPreferredSources, recordSearch } from '../src/storage.ts';
import type { SearchHistoryItem } from '../src/types.ts';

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

test('migrates the previous web cart without inventing price or source details', () => withStorage((data) => {
  data.set('buywise-cart', JSON.stringify([{ title: 'Saved item' }, { title: '  ' }]));
  const [item] = loadCart();
  assert.equal(item?.offer.title, 'Saved item');
  assert.equal(item?.offer.priceRub, null);
  assert.equal(item?.offer.source, 'Источник не указан');
}));

test('corrupt local browser data degrades to empty lists', () => withStorage((data) => {
  data.set('buywise-cart-v2', JSON.stringify({ broken: true }));
  data.set('buywise-favorites-v1', JSON.stringify('not-an-array'));
  data.set('buywise-history-v1', JSON.stringify([{ mode: 'made-up', label: 42 }]));
  data.set('buywise-preferred-sources-v1', JSON.stringify({ source: 'not-an-array' }));
  assert.deepEqual(loadCart(), []);
  assert.deepEqual(loadFavorites(), []);
  assert.deepEqual(loadHistory(), []);
  assert.deepEqual(loadPreferredSources(), []);
}));

test('defaults the editable local city to Moscow and retains a saved city', () => withStorage((data) => {
  assert.equal(loadCity(), 'Москва');
  data.set('buywise-city-v1', JSON.stringify('Казань'));
  assert.equal(loadCity(), 'Казань');
}));

test('records actual search history by mode and de-duplicates prior matching queries', () => {
  const old: SearchHistoryItem = { id: 'old', mode: 'text', label: 'headphones', submitted: '2026-01-01', checkedAt: '2026-01-01' };
  const next: SearchHistoryItem = { id: 'new', mode: 'text', label: 'Headphones', submitted: '2026-02-01', checkedAt: '2026-02-01' };
  assert.deepEqual(recordSearch(next, [old]), [next]);
});
