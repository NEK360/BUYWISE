import test from 'node:test';
import assert from 'node:assert/strict';
import { previewApiFetch } from '../src/previewApi.ts';

test('preview source-offers endpoint is local and returns only the selected source', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => { throw new Error('Preview fixtures must never use network fetch.'); }) as typeof fetch;
  try {
    const response = await previewApiFetch('/api/basket/source-offers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'ozon', items: ['Наушники с шумоподавлением', 'Кроссовки Nike Pegasus 41'] }),
    });
    assert.equal(response.status, 200);
    const data = await response.json() as { source: string; items: Array<{ query: string; offers: Array<{ source: string; seller: string | null }> }> };
    assert.equal(data.source, 'ozon');
    assert.equal(data.items.length, 2);
    assert.ok(data.items.every((item) => item.offers.every((offer) => offer.source === 'ozon')));
    assert.ok(data.items[0].offers.length >= 2);
    assert.ok(data.items[0].offers.some((offer) => offer.seller?.includes('продавец B')));
    assert.equal(data.items[1].offers.length, 0, 'Ozon must not return a different product under the Nike basket query');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
