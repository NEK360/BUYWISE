import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchApiRequest, buildSimilarProductQuery, searchCoverageView } from '../src/searchApi.ts';

test('similar-search query uses the title and only real non-empty brand, model, and article fields', () => {
  const query = buildSimilarProductQuery({
    title: 'Adidas Samba', brand: 'Adidas', article: 'SAMB-42', identity: {
      brand: 'Adidas', model: 'Samba OG', mpn: '', gtin: '', variantAttributes: {}, nativeProductId: '', source: 'ozon',
    },
  });
  assert.equal(query, 'Adidas Samba Samba OG SAMB-42');
  assert.equal(buildSimilarProductQuery({ title: 'Кофемашина', brand: null, article: null, identity: null }), 'Кофемашина');
  assert.deepEqual(buildSearchApiRequest({ mode: 'text', value: query }), {
    endpoint: '/api/search', payload: { query, inStockOnly: true },
  });
});

test('uses the existing text search route and query payload', () => {
  assert.deepEqual(buildSearchApiRequest({ mode: 'text', value: '  headphones  ' }), {
    endpoint: '/api/search', payload: { query: 'headphones', inStockOnly: true },
  });
});

test('uses existing link, code, and photo routes without changing their request keys', () => {
  assert.deepEqual(buildSearchApiRequest({ mode: 'link', value: ' https://shop.example/item/1 ' }), {
    endpoint: '/api/search/link', payload: { url: 'https://shop.example/item/1', inStockOnly: true },
  });
  assert.deepEqual(buildSearchApiRequest({ mode: 'sku', value: ' SKU-123 ' }), {
    endpoint: '/api/search/code', payload: { code: 'SKU-123', inStockOnly: true },
  });
  assert.deepEqual(buildSearchApiRequest({ mode: 'photo', value: '', imageBase64: 'YWJj', imageMimeType: 'image/jpeg' }), {
    endpoint: '/api/search/photo', payload: { imageBase64: 'YWJj', imageMimeType: 'image/jpeg', inStockOnly: true },
  });
});

test('sends selected source names only when supplied from real API outcomes', () => {
  assert.deepEqual(buildSearchApiRequest({ mode: 'text', value: 'camera', sources: ['shop-a', 'shop-b'] }), {
    endpoint: '/api/search', payload: { query: 'camera', sources: ['shop-a', 'shop-b'], inStockOnly: true },
  });
  assert.deepEqual(buildSearchApiRequest({ mode: 'text', value: 'camera', sources: [] }).payload, { query: 'camera', inStockOnly: true });
});

test('rejects photo search without a file payload', () => {
  assert.throws(() => buildSearchApiRequest({ mode: 'photo', value: '' }), /Выберите фотографию/);
});

test('coverage labels distinguish complete, truncation, errors and combined outcomes', () => {
  assert.equal(searchCoverageView({ coverageStatus: 'complete', complete: true }).label, 'Полная выдача');
  assert.equal(searchCoverageView({ coverageStatus: 'truncated' }).label, 'Ответ усечён');
  assert.equal(searchCoverageView({ coverageStatus: 'errors' }).label, 'Ошибки источников');
  assert.equal(searchCoverageView({ coverageStatus: 'truncated_and_errors' }).label, 'Усечение и ошибки источников');
  assert.equal(searchCoverageView({ complete: false }).status, 'errors', 'legacy partial payloads remain visibly partial');
});

test('coverage empty states distinguish no cards from cards filtered out', () => {
  assert.equal(searchCoverageView({ coverageStatus: 'complete', receivedOffers: 0, acceptedOffers: 0 }).emptyState, 'no_offers_received');
  assert.equal(searchCoverageView({ coverageStatus: 'complete', receivedOffers: 4, acceptedOffers: 0 }).emptyState, 'no_relevant_offers');
  assert.equal(searchCoverageView({ coverageStatus: 'complete', receivedOffers: 4, acceptedOffers: 2 }).emptyState, null);
});
