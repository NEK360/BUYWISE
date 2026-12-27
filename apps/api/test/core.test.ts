import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntent } from '../src/intent.ts';
import { collectOffers, filterOffers, normalizeOffer, promoteComparableOffer } from '../src/offers.ts';

test('parses Russian price ceiling and preferred brands without inventing an AI parse', () => {
  const intent = parseIntent('Подбери смартфон до 40 000 рублей, желательно Samsung или Xiaomi');
  assert.equal(intent.maxPriceRub, 40_000);
  assert.deepEqual(intent.preferredBrands, ['Samsung', 'Xiaomi']);
  assert.match(intent.searchQuery, /смартфон/i);
  assert.doesNotMatch(intent.searchQuery, /40\s*000/);
});

test('parses compact thousands budgets and leaves queries without limits unchanged', () => {
  assert.equal(parseIntent('ноутбук до 85 тыс рублей').maxPriceRub, 85_000);
  const noLimit = parseIntent('кофемашина DeLonghi');
  assert.equal(noLimit.maxPriceRub, null);
  assert.equal(noLimit.searchQuery, 'кофемашина DeLonghi');
});

test('normalizes actual offers, deduplicates exact source listings, and keeps unknown delivery/stock unknown', () => {
  const offers = collectOffers({ offers: [
    { title: 'Samsung Galaxy S25 256 GB', source: 'store-a', currency: 'rub', price_rub: 39_990, url: 'https://shop.example/item', seller: 'Shop' },
    { title: 'Samsung Galaxy S25 256 GB', source: 'store-a', currency: 'rub', price_rub: 39_990, url: 'https://shop.example/item' },
    { title: 'Xiaomi Redmi Note 14', source: 'store-b', currency: 'rub', price_rub: 29_990 },
    { title: 'Samsung Galaxy S25 Ultra', source: 'store-c', currency: 'rub', price_rub: 89_990 },
  ] });
  assert.equal(offers.length, 3);
  assert.equal(offers[0]?.inStock, null);
  assert.equal(offers[0]?.observedAt, null);
  assert.equal(offers[0]?.url, 'https://shop.example/item');
  const filtered = filterOffers(offers, 40_000, ['Samsung', 'Xiaomi']);
  assert.deepEqual(filtered.map((offer) => offer.source), ['store-a', 'store-b']);
});

test('normalizes stock only from explicit boolean values and keeps missing/string values unknown', () => {
  const cases: Array<[Record<string, unknown>, boolean | null]> = [
    [{ in_stock: true }, true],
    [{ in_stock: false }, false],
    [{ in_stock: null }, null],
    [{ in_stock: undefined }, null],
    [{}, null],
    [{ in_stock: 'True' }, null],
    [{ available: true }, true],
    [{ stock: false }, false],
    [{ available: 'available' }, null],
  ];
  for (const [stock, expected] of cases) {
    assert.equal(normalizeOffer({ title: 'Fixture item', source: 'stock-test', ...stock })?.inStock, expected);
  }
});

test('does not merge independent URL-less listings merely because title and price happen to match', () => {
  const offers = collectOffers({ offers: [
    { title: 'Один и тот же заголовок', source: 'market', currency: 'rub', price_rub: 1000, seller: 'seller A' },
    { title: 'Один и тот же заголовок', source: 'market', currency: 'rub', price_rub: 1000, seller: 'seller B' },
  ] });
  assert.equal(offers.length, 2);
});

test('preserves upstream native prices, unit economics and safe identity evidence without forwarding raw scraped text', () => {
  const offer = normalizeOffer({
    source: 'taobao', title: 'Телефон 256 GB', currency: 'cny', price_native: 1299,
    price_rub: null, price_kind: 'regular', price_with_subscription_rub: 1200,
    customs_duty_rub: 0, landed_price_rub: 1299, customs_regime: 'rf_2027_vat22',
    unit_price_rub: 10, unit_price_unit: 'pcs', package_quantity: 129.9,
    identity: { brand: 'Xiaomi', model: 'X14', mpn: 'M123', gtin: '4006381333931', variant_attributes: { storage: '256 GB' }, native_product_id: 'sku-1', source: 'taobao' },
    evidence: { source: 'taobao', route: 'search', observed_at: '2026-12-22T10:00:00Z', native_id: 'sku-1', identity: { brand: 'Xiaomi', model: 'X14', mpn: 'M123', gtin: '4006381333931', variant_attributes: {}, native_product_id: 'sku-1', source: 'taobao' }, condition: 'new', availability: 'available', currency: 'cny', untrusted_text: 'do not expose this field' },
  });
  assert.equal(offer?.priceRub, null);
  assert.equal(offer?.priceNative, 1299);
  assert.equal(offer?.currency, 'cny');
  assert.equal(offer?.customsDutyRub, 0);
  assert.equal(offer?.unitPriceUnit, 'pcs');
  assert.equal(offer?.identity?.variantAttributes.storage, '256 GB');
  assert.equal(offer?.evidence?.identity.model, 'X14');
  assert.equal('untrustedText' in (offer?.evidence ?? {}), false);
});

test('maps currency_explicit strictly and preserves legacy provenance as unknown', () => {
  const values: unknown[] = [true, false, null, undefined, 'true', 1, {}];
  assert.deepEqual(values.map((currency_explicit) => normalizeOffer({ title: 'Offer', currency: 'rub', currency_explicit })?.currencyExplicit), [true, false, null, null, null, null, null]);
  assert.equal(normalizeOffer({ title: 'Legacy RUB', currency: 'rub' })?.currencyExplicit, null);
  assert.equal(normalizeOffer({ title: 'No currency', currency_explicit: true })?.currencyExplicit, true);
});

test('keeps non-RUB and ambiguous or zero prices out of RUB ranking', () => {
  const yuanOffer = normalizeOffer({ title: 'Товар в юанях', source: 'taobao', currency: 'cny', price_rub: 120 });
  const ambiguousPrice = normalizeOffer({ title: 'Неоднозначная цена', source: 'shop', currency: 'rub', price_rub: '1.2K' });
  const zeroPrice = normalizeOffer({ title: 'Нулевая цена', source: 'shop', currency: 'rub', price_rub: 0 });
  const unknownCurrency = normalizeOffer({ title: 'Валюта не указана', source: 'shop', price_rub: 990 });
  const conditionalPrice = normalizeOffer({ title: 'Цена только по карте', source: 'shop', currency: 'rub', price: 990, price_kind: 'wallet' });
  const ordinaryWithWallet = normalizeOffer({ title: 'Обычная и карта', source: 'shop', currency: 'rub', price_rub: 1290, price_native: 990, price_kind: 'wallet' });
  const validPrice = normalizeOffer({ title: 'Цена с разделителями', source: 'shop', currency: 'RUB', price_rub: '1 299,90 ₽' });
  assert.equal(yuanOffer?.priceRub, null);
  assert.equal(ambiguousPrice?.priceRub, null);
  assert.equal(zeroPrice?.priceRub, null);
  assert.equal(unknownCurrency?.priceRub, null);
  assert.equal(conditionalPrice?.priceRub, null);
  assert.equal(conditionalPrice?.priceKind, 'wallet');
  assert.equal(ordinaryWithWallet?.priceRub, 1290);
  assert.equal(validPrice?.priceRub, 1_299.9);
});

test('promotes only the upstream comparable winner and avoids duplicating its listing', () => {
  const offers = collectOffers({ offers: [
    { title: 'Accessory bundle', source: 'store-a', currency: 'rub', price_rub: 1_000, url: 'https://shop.example/a' },
    { title: 'Exact phone model 128 GB', source: 'store-b', currency: 'rub', price_rub: 35_000, url: 'https://shop.example/b' },
  ] });
  const candidate = offers[1] ?? null;
  const ranked = promoteComparableOffer(offers, candidate);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0]?.title, 'Exact phone model 128 GB');
  assert.equal(ranked[0]?.comparable, true);
  assert.equal(ranked[1]?.title, 'Accessory bundle');
  assert.equal(promoteComparableOffer(offers, null), offers);
});

test('does not expose a product with unknown price under a strict budget filter', () => {
  const offers = collectOffers({ offers: [{ title: 'Xiaomi phone', source: 'store-a', price_rub: null }] });
  assert.equal(filterOffers(offers, 40_000, ['Xiaomi']).length, 0);
});

test('strips Cyrillic filler words JS word boundaries used to miss (Stage 6)', () => {
  const found = parseIntent('найди наушники sony');
  assert.equal(found.searchQuery, 'наушники sony');
  const example = parseIntent('Подбери смартфон до 40 000 рублей, желательно Samsung или Xiaomi');
  assert.equal(example.searchQuery, 'смартфон Samsung или Xiaomi');
  const offers = parseIntent('покажи самые выгодные предложения на iphone');
  assert.equal(offers.searchQuery, 'на iphone');
});

test('parses bare "к" thousands budgets and leaves no budget residue in the query (Stage 6)', () => {
  assert.equal(parseIntent('наушники до 30 к').maxPriceRub, 30_000);
  assert.equal(parseIntent('наушники до 30 к').searchQuery, 'наушники');
  assert.equal(parseIntent('ноутбук до 85 тыс рублей').searchQuery, 'ноутбук');
  assert.equal(parseIntent('смартфон до 12,5 тыс').maxPriceRub, 12_500);
});
