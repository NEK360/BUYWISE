import test from 'node:test';
import assert from 'node:assert/strict';
import { previewApiFetch } from '../src/previewApi.ts';
import { createCartPriceTracking, evaluatePriceCheck, isSameTrackedOffer } from '../src/priceTracking.ts';
import type { Offer } from '../src/types.ts';

async function readJson(response: Response): Promise<any> {
  return response.json();
}

test('preview API exposes status, photo mode, and only the built-in demo sources', async () => {
  const status = await readJson(await previewApiFetch('/api/status'));
  const features = await readJson(await previewApiFetch('/api/features'));
  const marketplaces = await readJson(await previewApiFetch('/api/marketplaces'));
  assert.equal(status.services.api, 'ready');
  assert.equal(status.services.mcp, 'preview-fixtures');
  assert.equal(features.features.photo_search.available, true);
  assert.deepEqual(marketplaces.searchable, ['ozon', 'wildberries', 'yandex_market']);
});

test('preview search returns clearly demo-only offers without inventing match classifications', async () => {
  const response = await previewApiFetch('/api/search', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'наушники' }),
  });
  const data = await readJson(response);
  assert.equal(response.status, 200);
  assert.ok(data.offers.length >= 2);
  assert.ok(data.warnings.some((warning: string) => warning.includes('Демонстрационные данные')));
  assert.ok(data.offers.every((offer: Offer) => offer.matchKind === null));
  assert.ok(data.offers.every((offer: Offer) => offer.currency === 'rub' && offer.currencyExplicit === true));
});

test('preview price check returns exactly the same tracked listing with a deterministic demo reduction', async () => {
  const initialData = await readJson(await previewApiFetch('/api/search', {
    method: 'POST', body: JSON.stringify({ query: 'Sony WH-1000XM5' }),
  }));
  const original = initialData.offers.find((offer: Offer) => offer.id === 'preview-sony-wh1000xm5') as Offer;
  assert.ok(original);
  const response = await previewApiFetch('/api/search/link', {
    method: 'POST', body: JSON.stringify({ url: original.url, inStockOnly: true }),
  });
  const data = await readJson(response);
  assert.equal(response.status, 200);
  assert.equal(data.offers.length, 1);
  const candidate = data.offers[0] as Offer;
  assert.equal(isSameTrackedOffer(original, candidate), true);
  assert.ok((candidate.priceRub ?? Infinity) < (original.priceRub ?? 0));
  const evaluation = evaluatePriceCheck({
    offer: original, quantity: 1, addedAt: new Date(0).toISOString(),
    priceTracking: createCartPriceTracking(original),
  }, data.offers, data.checkedAt);
  assert.ok(evaluation.notification);
  assert.ok(evaluation.notification!.dropRub > 0);
});

test('preview rejects unknown routes and unsupported product links without network fallback', async () => {
  const unsupported = await previewApiFetch('/api/search/link', {
    method: 'POST', body: JSON.stringify({ url: 'https://example.invalid/item' }),
  });
  const unknown = await previewApiFetch('/api/anything-else');
  assert.equal(unsupported.status, 422);
  assert.equal(unknown.status, 404);
});


test('preview cart marketplace offer lookup returns grouped fixture results instead of a missing route', async () => {
  const response = await previewApiFetch('/api/basket/source-offers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source: 'yandex_market', items: ['Marshall Major IV', 'товар вне демо-каталога'] }),
  });
  const data = await readJson(response);
  assert.equal(response.status, 200);
  assert.equal(data.source, 'yandex_market');
  assert.equal(data.items.length, 2);
  assert.ok(data.items[0].offers.length > 0);
  assert.ok(data.items[0].offers.every((offer: Offer) => offer.source === 'yandex_market'));
  assert.equal(data.items[1].offers.length, 0);
  assert.equal(data.items[1].sourceOutcome.status, 'no_offers');
  assert.match(data.items[1].error, /демонстрационном наборе/);
});
