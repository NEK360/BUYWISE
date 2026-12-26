import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscoveryFollowUpQueries,
  buildDiscoveryQueryPlan,
  MAX_DISCOVERY_QUERIES,
  normalizeDiscoveryQuery,
  rankDiscoveryOffers,
} from '../src/discoveryFeed.ts';
import type { Offer, SearchHistoryItem } from '../src/types.ts';

const history: SearchHistoryItem[] = [
  { id: '1', mode: 'text', label: 'Sony WH-1000XM5 наушники', submitted: '2026-12-25T10:00:00Z', checkedAt: '2026-12-25T10:00:00Z' },
  { id: '2', mode: 'text', label: 'Nike Pegasus 41', submitted: '2026-12-24T10:00:00Z', checkedAt: '2026-12-24T10:00:00Z' },
  { id: '3', mode: 'link', label: 'https://shop.example/item', submitted: '2026-12-23T10:00:00Z', checkedAt: '2026-12-23T10:00:00Z' },
  { id: '4', mode: 'photo', label: 'Поиск по фото', submitted: '2026-12-22T10:00:00Z', checkedAt: '2026-12-22T10:00:00Z' },
];

test('discovery plan prioritizes recent text searches, adds relevant categories and ignores URLs/photo placeholders', () => {
  const plan = buildDiscoveryQueryPlan(history);
  assert.equal(plan[0], 'Sony WH-1000XM5 наушники');
  assert.equal(plan[1], 'наушники');
  assert.equal(plan[2], 'Nike Pegasus 41');
  assert.ok(plan.includes('кроссовки'));
  assert.ok(!plan.some((query) => query.startsWith('https://')));
  assert.ok(!plan.includes('Поиск по фото'));
  assert.ok(plan.includes('смартфоны'));
  assert.equal(new Set(plan.map((query) => query.toLocaleLowerCase('ru-RU'))).size, plan.length);
});

test('follow-up queries use only real offer brand and a recognizable title category', () => {
  const offers: Offer[] = [
    { id: '1', source: 'ozon', title: 'Sony WH-1000XM5 — наушники', priceRub: 1, url: null, seller: null,
      inStock: true, observedAt: null, comparable: false, currencyExplicit: true, brand: 'Sony' },
    { id: '2', source: 'wb', title: 'Nike Pegasus 41 — беговые кроссовки', priceRub: 1, url: null, seller: null,
      inStock: true, observedAt: null, comparable: false, currencyExplicit: true, brand: 'Nike' },
    { id: '3', source: 'other', title: 'Неизвестная позиция', priceRub: null, url: null, seller: null,
      inStock: null, observedAt: null, comparable: false, currencyExplicit: null },
  ];
  assert.deepEqual(buildDiscoveryFollowUpQueries(offers), ['Sony наушники', 'Nike кроссовки']);
});

test('discovery ranking prioritizes offers matching the latest local search without mutating them', () => {
  const sony: Offer = { id: 'sony', source: 'ozon', title: 'Sony WH-1000XM5', priceRub: 1, url: null, seller: null,
    inStock: true, observedAt: null, comparable: false, currencyExplicit: true };
  const shoes: Offer = { id: 'nike', source: 'wb', title: 'Nike Pegasus 41', priceRub: 1, url: null, seller: null,
    inStock: true, observedAt: null, comparable: false, currencyExplicit: true };
  assert.deepEqual(rankDiscoveryOffers([shoes, sony], history), [sony, shoes]);
  assert.equal(normalizeDiscoveryQuery('  товары   для   дома  '), 'товары для дома');
});

test('discovery recommendations are bounded to a finite number of unique searches', () => {
  const fullHistory: SearchHistoryItem[] = Array.from({ length: 15 }, (_, index) => ({
    id: `query-${index}`,
    mode: 'text',
    label: `уникальный тестовый запрос ${index + 1}`,
    submitted: new Date(Date.UTC(2026, 11, 25 - index)).toISOString(),
    checkedAt: new Date(Date.UTC(2026, 11, 25 - index)).toISOString(),
  }));
  const plan = buildDiscoveryQueryPlan(fullHistory);
  assert.equal(plan.length, MAX_DISCOVERY_QUERIES);
  assert.equal(new Set(plan.map((query) => query.toLocaleLowerCase('ru-RU'))).size, plan.length);
});
