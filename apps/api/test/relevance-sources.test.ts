import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOffer, collectOffersWithDiagnostics } from '../src/offers.js';
import { matchesProductCategory } from '../src/search/relevance.js';

function offer(source: string, title: string) {
  const result = normalizeOffer({
    source,
    title,
    currency: 'rub',
    price_rub: 4_990,
    in_stock: true,
  });
  assert.ok(result);
  return result;
}

test('physical product categories reject digital-only and book-only catalogues without hiding physical retailers', () => {
  const query = 'кроссовки';
  const realShoe = offer('mvideo', 'Кроссовки Adidas FortaRun');
  assert.equal(matchesProductCategory(realShoe, 'sneakers', query), true);

  for (const source of ['playerok', 'ggsel', 'wmcentre', 'funpay', 'plati']) {
    assert.equal(
      matchesProductCategory(offer(source, 'КРОССОВКИ новый предмет'), 'sneakers', query),
      false,
      `${source} is a digital-goods catalogue, not a physical shoe retailer`,
    );
  }

  assert.equal(
    matchesProductCategory(
      offer('chitaigorod', 'Элке Висс — Сократ в кроссовках: искусство задавать хорошие вопросы'),
      'sneakers',
      query,
    ),
    false,
    'a book catalogue must not turn a title mention into a shoe offer',
  );

  assert.equal(
    matchesProductCategory(
      offer('chitaigorod', 'Элке Висс — Сократ в кроссовках'),
      null,
      query,
    ),
    true,
    'untyped searches retain the legacy result path',
  );
});

test('collapses identical no-link/no-ID offers but keeps distinct price, seller and source rows', () => {
  const base = {
    source: 'priceru',
    title: 'Кроссовки мужские Jeep',
    currency: 'rub',
    price_rub: 8_430,
    in_stock: true,
  };
  const collected = collectOffersWithDiagnostics({
    offers: [
      base,
      { ...base },
      { ...base, seller: 'Другой продавец' },
      { ...base, price_rub: 8_500 },
      { ...base, source: 'another-store' },
    ],
  });

  assert.equal(collected.offers.length, 4);
  assert.equal(
    collected.diagnostics.filter((record) => record.code === 'excluded_duplicate').length,
    1,
  );
  assert.deepEqual(collected.offers.map((item) => item.source), [
    'priceru', 'priceru', 'priceru', 'another-store',
  ]);
});
