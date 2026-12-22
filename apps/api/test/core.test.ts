import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntent } from '../src/intent.ts';
import { collectOffers, filterOffers, promoteComparableOffer } from '../src/offers.ts';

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
    { title: 'Samsung Galaxy S25 256 GB', source: 'store-a', price_rub: 39_990, url: 'https://shop.example/item', seller: 'Shop' },
    { title: 'Samsung Galaxy S25 256 GB', source: 'store-a', price_rub: 39_990, url: 'https://shop.example/item' },
    { title: 'Xiaomi Redmi Note 14', source: 'store-b', price_rub: 29_990 },
    { title: 'Samsung Galaxy S25 Ultra', source: 'store-c', price_rub: 89_990 },
  ] });
  assert.equal(offers.length, 3);
  assert.equal(offers[0]?.inStock, null);
  assert.equal(offers[0]?.observedAt, null);
  assert.equal(offers[0]?.url, 'https://shop.example/item');
  const filtered = filterOffers(offers, 40_000, ['Samsung', 'Xiaomi']);
  assert.deepEqual(filtered.map((offer) => offer.source), ['store-a', 'store-b']);
});

test('promotes only the upstream comparable winner and avoids duplicating its listing', () => {
  const offers = collectOffers({ offers: [
    { title: 'Accessory bundle', source: 'store-a', price_rub: 1_000, url: 'https://shop.example/a' },
    { title: 'Exact phone model 128 GB', source: 'store-b', price_rub: 35_000, url: 'https://shop.example/b' },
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
