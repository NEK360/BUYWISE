import test from 'node:test';
import assert from 'node:assert/strict';
import { applyResultFilters, groupResultOffers } from '../src/results.ts';
import { productImageStateKey } from '../src/productImages.ts';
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

test('default relevance order puts loaded photos first, unresolved candidates next, and absent or failed photos last stably', () => {
  const firstNoPhoto = offer('no-1');
  const loaded = offer('loaded', { imageUrl: 'https://cdn.example/loaded.jpg' });
  const pending = offer('pending', { imageUrl: 'https://cdn.example/pending.jpg' });
  const failed = offer('failed', { imageUrl: 'https://cdn.example/failed.jpg' });
  const photoState = {
    [productImageStateKey(loaded)]: 'loaded' as const,
    [productImageStateKey(failed)]: 'unavailable' as const,
  };
  const source = [firstNoPhoto, pending, loaded, failed, offer('no-2')];
  const sorted = applyResultFilters(source, filters(), photoState);
  assert.deepEqual(sorted.map((item) => item.id), ['loaded', 'pending', 'no-1', 'failed', 'no-2']);
  assert.equal(sorted.length, source.length, 'offers without a usable image remain in results');
});

test('explicit ascending and descending price sorts take precedence over image state', () => {
  const pricedNoImage = offer('price-300', { priceRub: 300 });
  const expensiveWithPhoto = offer('price-900', { priceRub: 900, imageUrl: 'https://cdn.example/good.jpg' });
  const middle = offer('price-600', { priceRub: 600 });
  const source = [expensiveWithPhoto, pricedNoImage, middle];
  const photoState = { [productImageStateKey(expensiveWithPhoto)]: 'loaded' as const };
  assert.deepEqual(applyResultFilters(source, filters({ sort: 'price-asc' }), photoState).map((item) => item.id), ['price-300', 'price-600', 'price-900']);
  assert.deepEqual(applyResultFilters(source, filters({ sort: 'price-desc' }), photoState).map((item) => item.id), ['price-900', 'price-600', 'price-300']);
});

test('photo sorting never changes the server-provided match groups', () => {
  const similarNoPhoto = offer('s', { matchKind: 'similar' });
  const exactPhoto = offer('e', { matchKind: 'exact', imageUrl: 'https://cdn.example/e.jpg' });
  const sorted = applyResultFilters([similarNoPhoto, exactPhoto], filters(), { [productImageStateKey(exactPhoto)]: 'loaded' });
  const groups = groupResultOffers(sorted);
  assert.deepEqual(groups.exact.map((item) => item.id), ['e']);
  assert.deepEqual(groups.similar.map((item) => item.id), ['s']);
});

test('shows unverified availability by default but can restrict to confirmed stock', () => {
  const available = offer('available', { inStock: true });
  const uncertain = offer('uncertain', { inStock: null });
  const unavailable = offer('unavailable', { inStock: false });
  assert.deepEqual(applyResultFilters([available, uncertain, unavailable], filters()).map((item) => item.id), ['available', 'uncertain']);
  assert.deepEqual(applyResultFilters([available, uncertain, unavailable], filters({ inStockOnly: true })).map((item) => item.id), ['available']);
});

test('shows unverified availability by default but can restrict to confirmed stock', () => {
  const available = offer('available', { inStock: true });
  const uncertain = offer('uncertain', { inStock: null });
  const unavailable = offer('unavailable', { inStock: false });
  assert.deepEqual(applyResultFilters([available, uncertain, unavailable], filters()).map((item) => item.id), ['available', 'uncertain']);
  assert.deepEqual(applyResultFilters([available, uncertain, unavailable], filters({ inStockOnly: true })).map((item) => item.id), ['available']);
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
