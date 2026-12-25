import test from 'node:test';
import assert from 'node:assert/strict';
import { createCartPriceTracking, evaluatePriceCheck, getPriceTrackability, isSameTrackedOffer, ordinaryConfirmedRubPrice } from '../src/priceTracking.ts';
import type { CartItem, Offer } from '../src/types.ts';

const original: Offer = {
  id: 'source-listing-1', source: 'ozon', title: 'Adidas Samba', priceRub: 1_000, url: 'https://www.ozon.ru/product/adidas-samba-42/?b=2&a=1#photo',
  seller: 'Adidas Store', inStock: true, observedAt: '2026-12-01T10:00:00.000Z', comparable: true,
  currency: 'rub', currencyExplicit: true, priceKind: 'regular', productId: 'p-1', variantId: 'size-42',
  identity: { brand: 'Adidas', model: 'Samba', mpn: '', gtin: '', variantAttributes: { size: '42' }, nativeProductId: 'p-1', source: 'ozon' },
};
const candidate = (overrides: Partial<Offer> = {}): Offer => ({ ...original, ...overrides, id: 'fresh', observedAt: '2026-12-22T00:00:00.000Z' });
const item = (offer = original): CartItem => ({ offer, quantity: 1, addedAt: '2026-12-01T00:00:00.000Z', priceTracking: createCartPriceTracking(offer) });

test('enables monitoring only for supported secure listing URLs and confirmed ordinary RUB prices', () => {
  assert.deepEqual(getPriceTrackability(original), {
    enabled: true, reason: null, canonicalUrl: 'https://www.ozon.ru/product/adidas-samba-42/?a=1&b=2',
  });
  assert.equal(getPriceTrackability(candidate({ url: 'http://www.ozon.ru/product/1' })).enabled, false);
  assert.equal(getPriceTrackability(candidate({ source: 'unknown-shop' })).reason, 'Для этого источника проверка по ссылке не поддерживается.');
  assert.equal(getPriceTrackability(candidate({ priceKind: 'subscription' })).reason, 'Нет подтверждённой обычной цены в RUB.');
  assert.equal(getPriceTrackability(candidate({ currency: 'usd' })).enabled, false);
  assert.equal(getPriceTrackability(candidate({ currencyExplicit: false })).enabled, false);
  assert.equal(getPriceTrackability(candidate({ priceRub: null })).enabled, false);
  assert.equal(ordinaryConfirmedRubPrice(candidate({ priceKind: 'wallet' })), null);
});

test('same-offer comparison requires source, canonical URL and every known product, variant, and seller identifier', () => {
  assert.equal(isSameTrackedOffer(original, candidate({ url: 'https://www.ozon.ru/product/adidas-samba-42/?a=1&b=2' })), true);
  assert.equal(isSameTrackedOffer(original, candidate({ source: 'wildberries' })), false);
  assert.equal(isSameTrackedOffer(original, candidate({ url: 'https://www.ozon.ru/product/another/' })), false);
  assert.equal(isSameTrackedOffer(original, candidate({ productId: 'other-product' })), false);
  assert.equal(isSameTrackedOffer(original, candidate({ variantId: 'size-43' })), false);
  assert.equal(isSameTrackedOffer(original, candidate({ seller: 'Other seller' })), false);
});

test('a 1,000 to 900 confirmed drop creates a 100 RUB notification and updates the latest price', () => {
  const evaluated = evaluatePriceCheck(item(), [candidate({ priceRub: 900 })], '2026-12-22T10:00:00.000Z');
  assert.equal(evaluated.notification?.previousPriceRub, 1_000);
  assert.equal(evaluated.notification?.newPriceRub, 900);
  assert.equal(evaluated.notification?.dropRub, 100);
  assert.equal(evaluated.tracking.baselinePriceRub, 1_000);
  assert.equal(evaluated.tracking.latestConfirmedPriceRub, 900);
  assert.equal(evaluated.tracking.lastCheckedAt, '2026-12-22T10:00:00.000Z');
  assert.equal(evaluated.tracking.notifications.length, 1);
});

test('unchanged and increased prices create no notification; rises become the next confirmed comparison price', () => {
  const state = item().priceTracking!;
  const unchanged = evaluatePriceCheck({ ...item(), priceTracking: state }, [candidate({ priceRub: 1_000 })], 't1');
  assert.equal(unchanged.notification, null);
  assert.equal(unchanged.tracking.latestConfirmedPriceRub, 1_000);
  const raised = evaluatePriceCheck({ ...item(), priceTracking: unchanged.tracking }, [candidate({ priceRub: 1_100 })], 't2');
  assert.equal(raised.notification, null);
  assert.equal(raised.tracking.latestConfirmedPriceRub, 1_100);
  const loweredAfterRise = evaluatePriceCheck({ ...item(), priceTracking: raised.tracking }, [candidate({ priceRub: 1_000 })], 't3');
  assert.equal(loweredAfterRise.notification?.previousPriceRub, 1_100);
  assert.equal(loweredAfterRise.notification?.dropRub, 100);
});

test('missing/conditional price, other variant, ambiguous identity, and source failures never update confirmed state', () => {
  const initial = item();
  for (const offers of [
    [candidate({ priceRub: null })],
    [candidate({ priceRub: 900, priceKind: 'subscription' })],
    [candidate({ priceRub: 900, variantId: 'size-43' })],
    [candidate({ priceRub: 900 }), candidate({ priceRub: 850 })],
    [],
  ]) {
    const result = evaluatePriceCheck(initial, offers, 'attempt-time');
    assert.equal(result.notification, null);
    assert.equal(result.tracking.latestConfirmedPriceRub, 1_000);
    assert.equal(result.tracking.lastCheckedAt, null);
    assert.equal(result.tracking.lastAttemptAt, 'attempt-time');
  }
});

test('the same decrease cannot notify twice after the latest confirmed price advances', () => {
  const first = evaluatePriceCheck(item(), [candidate({ priceRub: 900 })], 'drop-1');
  const nextItem = { ...item(), priceTracking: first.tracking };
  const repeated = evaluatePriceCheck(nextItem, [candidate({ priceRub: 900 })], 'drop-2');
  assert.ok(first.notification);
  assert.equal(repeated.notification, null);
  assert.equal(repeated.tracking.notifications.length, 1);
});
