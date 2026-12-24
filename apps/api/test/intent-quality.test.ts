import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIntent } from '../src/intent.ts';
import { classifyOffers, rankOffersByProtectedTerms } from '../src/search/match.ts';
import { collectOffers } from '../src/offers.ts';

interface QualityCase {
  category: string;
  query: string;
  expectedParams: string[];
  allowed: string;
  disallowed: string;
  allowedGroup: 'unknown';
  disallowedGroup: 'unknown';
  groupReason: string;
  budget?: number;
}

const fixture = JSON.parse(readFileSync(new URL('./fixtures/text-search-quality.json', import.meta.url), 'utf8')) as QualityCase[];

test('Russian text-search fixture contains at least 50 explicitly categorized queries', () => {
  assert.ok(fixture.length >= 50, `fixture has only ${fixture.length} queries`);
  assert.ok(new Set(fixture.map((item) => item.category)).size >= 8);
  for (const item of fixture) {
    assert.ok(item.category && item.query && item.expectedParams.length > 0 && item.allowed && item.disallowed && item.groupReason);
    assert.notEqual(item.allowed, item.disallowed);
  }
});

test('query intent preserves models, codes, numeric configurations and explicit budgets across the fixture', () => {
  let intentsWithProtectedTerms = 0;
  let budgetCases = 0;
  for (const item of fixture) {
    const intent = parseIntent(item.query);
    for (const expectedParam of item.expectedParams) {
      assert.ok(intent.searchQuery.toLocaleLowerCase('ru-RU').includes(expectedParam.toLocaleLowerCase('ru-RU')),
        `lost ${JSON.stringify(expectedParam)} from query ${JSON.stringify(item.query)}; got ${JSON.stringify(intent.searchQuery)}`);
    }
    if (intent.protectedTerms.length) intentsWithProtectedTerms += 1;
    if (item.budget !== undefined) {
      budgetCases += 1;
      assert.equal(intent.maxPriceRub, item.budget, `wrong budget for ${item.query}`);
      assert.doesNotMatch(intent.searchQuery, /\bдо\s+\d/i);
    }
  }
  assert.ok(intentsWithProtectedTerms >= 45, `protected terms extracted for ${intentsWithProtectedTerms}/${fixture.length}`);
  assert.ok(budgetCases >= 2);
});

test('protected numeric/model evidence ranks allowed fixture listings above cheaper contradictory variants', () => {
  let comparableCases = 0;
  for (const [index, item] of fixture.entries()) {
    const intent = parseIntent(item.query);
    const offers = collectOffers({ offers: [
      { source: 'fixture', title: item.disallowed, currency: 'rub', price_rub: 10, url: `https://fixture.invalid/${index}-wrong` },
      { source: 'fixture', title: item.allowed, currency: 'rub', price_rub: 100, url: `https://fixture.invalid/${index}-right` },
    ] });
    const classified = classifyOffers(offers, {});
    assert.equal(classified[0]?.matchKind, item.allowedGroup, `unsafe classification for allowed fixture ${item.query}`);
    assert.equal(classified[1]?.matchKind, item.disallowedGroup, `unsafe classification for disallowed fixture ${item.query}`);
    if (intent.protectedTerms.length === 0) continue;
    const ranked = rankOffersByProtectedTerms(offers, intent.protectedTerms);
    assert.equal(ranked[0]?.title, item.allowed,
      `query ${JSON.stringify(item.query)} did not rank its allowed model/configuration first (${intent.protectedTerms.join(', ')})`);
    comparableCases += 1;
  }
  assert.ok(comparableCases >= 45, `only ${comparableCases}/${fixture.length} fixture queries exercised ranking`);
});

test('strips invisible formatting and ranks explicit new-condition requests above used or refurbished listings', () => {
  const intent = parseIntent('Новый\u200b Samsung Galaxy S24 256 ГБ');
  assert.equal(intent.newConditionOnly, true);
  assert.ok(!intent.query.includes('\u200b'));
  assert.ok(intent.protectedTerms.includes('256 гб'));
  const offers = collectOffers({ offers: [
    { source: 'fixture', title: 'Samsung Galaxy S24 256GB восстановленный', currency: 'rub', price_rub: 10, url: 'https://fixture.invalid/used' },
    {
      source: 'fixture', title: 'Samsung Galaxy S24 256 GB', currency: 'rub', price_rub: 50, url: 'https://fixture.invalid/evidence-used',
      evidence: {
        source: 'fixture', observed_at: '2026-12-22T00:00:00Z', native_id: 'used-2', condition: 'used', availability: 'available', currency: 'rub',
        identity: { brand: 'Samsung', model: 'Galaxy S24', mpn: '', gtin: '', variant_attributes: {}, native_product_id: 'used-2', source: 'fixture' },
      },
    },
    { source: 'fixture', title: 'Samsung Galaxy S24 256 GB новый', currency: 'rub', price_rub: 100, url: 'https://fixture.invalid/new' },
  ] });
  assert.equal(rankOffersByProtectedTerms(offers, intent.protectedTerms, { newConditionOnly: intent.newConditionOnly })[0]?.url,
    'https://fixture.invalid/new');
  assert.equal(parseIntent('не восстановленный Samsung Galaxy S24').newConditionOnly, true);
});
