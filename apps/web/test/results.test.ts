import test from 'node:test';
import assert from 'node:assert/strict';
import { applyResultFilters, groupResultOffers } from '../src/results.ts';
import type { Offer, ResultFilters } from '../src/types.ts';

const offer = (id: string, values: Partial<Offer> = {}): Offer => ({
  id, source: 'Store A', title: `Item ${id}`, priceRub: null, url: null, seller: null,
  inStock: null, observedAt: null, comparable: false, ...values,
});
const filters = (values: Partial<ResultFilters> = {}): ResultFilters => ({
  minPrice: '', maxPrice: '', inStockOnly: false, sort: 'relevance', stores: [], ...values,
});

test('shows similar and alternative groups only when the API labels them', () => {
  const results = groupResultOffers([
    offer('exact', { matchKind: 'exact', comparable: true }),
    offer('similar', { matchKind: 'similar' }),
    offer('alternative', { matchKind: 'alternative' }),
    offer('unknown'),
  ]);
  assert.deepEqual(results.exact.map((item) => item.id), ['exact']);
  assert.deepEqual(results.similar.map((item) => item.id), ['similar']);
  assert.deepEqual(results.alternatives.map((item) => item.id), ['alternative']);
  assert.deepEqual(results.others.map((item) => item.id), ['unknown']);
  assert.equal(results.classified, true);
});

test('does not infer exact identity from upstream comparable ranking', () => {
  const results = groupResultOffers([offer('comparable', { comparable: true }), offer('unknown')]);
  assert.deepEqual(results.exact, []);
  assert.deepEqual(results.similar, []);
  assert.deepEqual(results.alternatives, []);
  assert.deepEqual(results.others.map((item) => item.id), ['comparable', 'unknown']);
  assert.equal(results.classified, false);
});

test('filters only supplied prices, stock values and observed source names, then sorts available prices', () => {
  const results = [
    offer('unknown-price', { inStock: true }),
    offer('high', { source: 'Store B', priceRub: 900, inStock: true }),
    offer('low', { priceRub: 300, inStock: false }),
    offer('middle', { priceRub: 600, inStock: true }),
  ];
  assert.deepEqual(applyResultFilters(results, filters({ minPrice: '400', inStockOnly: true, sort: 'price-asc' })).map((item) => item.id), ['middle', 'high']);
  assert.deepEqual(applyResultFilters(results, filters({ stores: ['Store B'] })).map((item) => item.id), ['high']);
  assert.deepEqual(applyResultFilters(results, filters({ minPrice: 'not-a-number' })), []);
});
