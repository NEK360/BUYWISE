import test from 'node:test';
import assert from 'node:assert/strict';
import { getBasketCompareIssue, presentBasketResult } from '../src/basketPresentation.js';
import type { BasketResult } from '../src/types.js';

test('does not expand quantities into duplicate upstream basket queries', () => {
  assert.match(getBasketCompareIssue([{ title: 'чай', quantity: 2 }, { title: 'молоко', quantity: 1 }]) ?? '', /не поддерживает количество/i);
  assert.match(getBasketCompareIssue([{ title: 'Кофе', quantity: 1 }, { title: ' кофе ', quantity: 1 }]) ?? '', /повторяющиеся товары/i);
  assert.equal(getBasketCompareIssue([{ title: 'чай', quantity: 1 }, { title: 'молоко', quantity: 1 }]), null);
});

test('keeps split and one-marketplace item-price totals distinct from an unknown final order total', () => {
  const result: BasketResult = {
    split_basket_total_rub: 18500,
    split_complete: true,
    split_missing_items: [],
    items: [
      { query: 'кофемашина', best_offer: { source: 'store-a', title: 'Кофемашина', price_rub: 12000, in_stock: true } },
      { query: 'кофе', best_offer: { source: 'store-b', title: 'Кофе', price_rub: 6500, in_stock: null } },
    ],
    single_store_totals: [{ source: 'store-a', complete_coverage: true, total_rub: 21000, matched_items: ['кофемашина', 'кофе'], missing_items: [] }],
  };
  const view = presentBasketResult(result);
  assert.equal(view.splitKnownItemTotalRub, 18500);
  assert.equal(view.splitComplete, true);
  assert.deepEqual(view.splitItems.map(({ source, priceRub, inStock }) => ({ source, priceRub, inStock })), [
    { source: 'store-a', priceRub: 12000, inStock: true },
    { source: 'store-b', priceRub: 6500, inStock: null },
  ]);
  assert.equal(view.marketplaces[0]?.completeCoverage, true);
  assert.equal(view.marketplaces[0]?.totalRub, 21000);
  assert.equal(view.deliveryRub, null);
  assert.equal(view.additionalFeesRub, null);
  assert.equal(view.finalOrderTotalRub, null);
});

test('reports partial coverage and preserves missing items instead of treating them as zero', () => {
  const view = presentBasketResult({
    split_basket_total_rub: 9000,
    split_complete: false,
    split_missing_items: ['редкий товар'],
    items: [
      { query: 'товар A', best_offer: { source: 'store-a', title: 'Товар A', price_rub: 9000 } },
      { query: 'редкий товар', best_offer: null },
    ],
    single_store_totals: [{ source: 'store-a', complete_coverage: false, total_rub: 9000, matched_items: ['товар A'], missing_items: ['редкий товар'] }],
  });
  assert.equal(view.splitKnownItemTotalRub, 9000);
  assert.equal(view.splitComplete, false);
  assert.deepEqual(view.splitMissingItems, ['редкий товар']);
  assert.equal(view.splitItems[1]?.priceRub, null);
  assert.equal(view.marketplaces[0]?.completeCoverage, false);
  assert.deepEqual(view.marketplaces[0]?.missingItems, ['редкий товар']);
  assert.equal(view.finalOrderTotalRub, null);
});

test('degrades malformed optional arrays and nested rows without throwing', () => {
  const view = presentBasketResult({
    items: 'not-an-array' as unknown as BasketResult['items'],
    single_store_totals: [null, 'broken'] as unknown as BasketResult['single_store_totals'],
    split_missing_items: [null, 4, 'no match'] as unknown as string[],
    warnings: 'not-an-array' as unknown as string[],
  });
  assert.deepEqual(view.splitItems, []);
  assert.deepEqual(view.marketplaces, []);
  assert.deepEqual(view.splitMissingItems, ['no match']);
});

test('does not turn zero, non-finite or absent upstream prices into known amounts', () => {
  const view = presentBasketResult({
    split_basket_total_rub: null,
    split_complete: false,
    items: [{ query: 'x', best_offer: { source: 'store', title: 'x', price_rub: 0 } }],
    single_store_totals: [{ source: 'store', total_rub: Number.NaN }],
  });
  assert.equal(view.splitKnownItemTotalRub, null);
  assert.equal(view.splitItems[0]?.priceRub, null);
  assert.equal(view.marketplaces[0]?.totalRub, null);
  assert.equal(view.finalOrderTotalRub, null);
});
