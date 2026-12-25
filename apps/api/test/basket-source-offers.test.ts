import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BasketSourceOffersInputError,
  collectBasketSourceOffers,
  parseBasketSourceOffersInput,
} from '../src/search/basket-source-offers.ts';
import type { SearchResponse } from '../src/search/types.ts';

function response(source: string, status = 'ok', offers: Array<{ source: string; title: string }> = []): SearchResponse {
  return {
    mode: 'text', query: 'fixture query',
    offers: offers as unknown as SearchResponse['offers'],
    cheapest: null, cheapestComparable: null, priceSpreadRub: null,
    sourceOutcomes: [{
      source, status, offersReturned: offers.length, elapsedMs: 10,
      errorCode: status === 'ok' ? null : 'fixture_blocked',
      errorMessage: status === 'ok' ? null : 'Источник временно недоступен.',
      retryAfterS: null, observedAt: '2026-12-25T10:00:00.000Z', detail: null,
      warnings: [], region: null, retryable: false, retryableNow: false,
      retryWhen: null, userAction: null, requiresUserAction: false, challengeType: null,
    }],
    sourcesQueried: [source], sourcesOk: status === 'ok' ? [source] : [],
    complete: status === 'ok', totalOffers: offers.length, warnings: [],
    serverVersion: 'test', checkedAt: '2026-12-25T10:00:00.000Z',
  };
}

test('source-offers input accepts a marketplace and normalizes product queries', () => {
  assert.deepEqual(parseBasketSourceOffersInput({
    source: ' Ozon ', items: ['  Sony   WH-1000XM5 ', 'Nike Pegasus 41'],
  }), { source: 'ozon', items: ['Sony WH-1000XM5', 'Nike Pegasus 41'] });
});

test('source-offers input rejects malformed source, bad item count and duplicate titles', () => {
  const cases: unknown[] = [
    { source: '../api', items: ['one item', 'two item'] },
    { source: 'ozon', items: ['only one item'] },
    { source: 'ozon', items: Array.from({ length: 16 }, (_, index) => 'product ' + index) },
    { source: 'ozon', items: ['x', 'two item'] },
    { source: 'ozon', items: ['same product', ' SAME   PRODUCT '] },
  ];
  for (const input of cases) assert.throws(() => parseBasketSourceOffersInput(input), BasketSourceOffersInputError);
});

test('source-offers uses bounded concurrency and excludes cards from other marketplaces', async () => {
  const input = parseBasketSourceOffersInput({
    source: 'ozon', items: ['Sony headphones', 'Laptop', 'Coffee machine', 'Keyboard', 'Monitor'],
  });
  let active = 0;
  let maximum = 0;
  const result = await collectBasketSourceOffers(input, async (query, source) => {
    active += 1;
    maximum = Math.max(maximum, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return response(source, 'ok', [
      { source, title: query + ' at Ozon' },
      { source: 'wildberries', title: 'Foreign result must be excluded' },
    ]);
  }, { concurrency: 3 });
  assert.equal(maximum, 3);
  assert.equal(result.items.length, 5);
  assert.ok(result.items.every((item) => item.offers.length === 1));
  assert.ok(result.items.every((item) => item.offers[0].source === 'ozon'));
  assert.ok(result.items.every((item) => item.error === null));
});

test('source-offers represents blocked and failed items without inventing offers', async () => {
  const input = parseBasketSourceOffersInput({ source: 'wildberries', items: ['blocked product', 'failed query'] });
  const result = await collectBasketSourceOffers(input, async (query, source) => {
    if (query === 'failed query') throw new Error('Тестовая ошибка источника.');
    return response(source, 'blocked', [{ source, title: 'Must not be shown' }]);
  });
  assert.equal(result.items[0].offers.length, 0);
  assert.match(result.items[0].error ?? '', /Источник временно недоступен/);
  assert.equal(result.items[1].offers.length, 0);
  assert.match(result.items[1].error ?? '', /Тестовая ошибка источника/);
});
