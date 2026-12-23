import type { Offer } from '../../../types/offer';
import {
  applyFilters,
  availableStores,
  DEFAULT_FILTERS,
  groupOffers,
  priceSpread,
  sortOffers,
  visibleSortOptions,
} from '../grouping';

function offer(partial: Partial<Offer>): Offer {
  return {
    id: partial.stableKey ?? 'id',
    stableKey: partial.stableKey ?? `wb|${Math.random()}`,
    source: 'Wildberries',
    title: 'Товар',
    priceRub: 1000,
    url: 'https://example.com/p/1',
    seller: null,
    inStock: true,
    observedAt: null,
    comparable: false,
    ...partial,
    currencyExplicit: partial.currencyExplicit ?? null,
  };
}

describe('groupOffers', () => {
  it('does not infer exact product identity from upstream comparable ranking', () => {
    const groups = groupOffers([
      offer({ stableKey: 'a', comparable: true }),
      offer({ stableKey: 'b', comparable: false }),
    ]);
    expect(groups.classified).toBe(false);
    expect(groups.exact).toEqual([]);
    expect(groups.others.map((o) => o.stableKey)).toEqual(['a', 'b']);
    expect(groups.similar).toEqual([]);
    expect(groups.alternatives).toEqual([]);
  });

  it('respects explicit matchKind classification', () => {
    const groups = groupOffers([
      offer({ stableKey: 'a', matchKind: 'exact' }),
      offer({ stableKey: 'b', matchKind: 'similar' }),
      offer({ stableKey: 'c', matchKind: 'alternative' }),
      offer({ stableKey: 'd', matchKind: null, comparable: true }),
      offer({ stableKey: 'e', matchKind: null, comparable: false }),
    ]);
    expect(groups.classified).toBe(true);
    expect(groups.exact.map((o) => o.stableKey)).toEqual(['a']);
    expect(groups.similar.map((o) => o.stableKey)).toEqual(['b']);
    expect(groups.alternatives.map((o) => o.stableKey)).toEqual(['c']);
    expect(groups.others.map((o) => o.stableKey)).toEqual(['d', 'e']);
  });
});

describe('applyFilters / sortOffers', () => {
  const items = [
    offer({ stableKey: 'a', priceRub: 500, source: 'Ozon', inStock: false }),
    offer({ stableKey: 'b', priceRub: null, source: 'Wildberries', inStock: true }),
    offer({ stableKey: 'c', priceRub: 1500, source: 'Wildberries', inStock: true, rating: 4.5, ratingCount: 10 }),
  ];

  it('filters by budget (unknown price excluded, never treated as 0)', () => {
    expect(applyFilters(items, { ...DEFAULT_FILTERS, inStockOnly: false, maxPriceRub: 1000 }).map((o) => o.stableKey)).toEqual(['a']);
  });

  it('filters by stores and stock', () => {
    expect(applyFilters(items, { ...DEFAULT_FILTERS, stores: ['Wildberries'] }).map((o) => o.stableKey)).toEqual(['b', 'c']);
    expect(applyFilters(items, { ...DEFAULT_FILTERS, inStockOnly: true }).map((o) => o.stableKey)).toEqual(['b', 'c']);
  });

  it('filters by actual minimum price, rating and evidence-backed match category', () => {
    const classified = [
      offer({ stableKey: 'exact', matchKind: 'exact', comparable: true, currencyExplicit: null, priceRub: 900, rating: 4.6 }),
      offer({ stableKey: 'alternative', matchKind: 'alternative', comparable: false, currencyExplicit: null, priceRub: 1200, rating: 4.9 }),
      offer({ stableKey: 'unknown', matchKind: 'unknown', comparable: false, currencyExplicit: null, priceRub: 1500, rating: null }),
    ];
    expect(applyFilters(classified, { ...DEFAULT_FILTERS, minPriceRub: 1000 }).map((o) => o.stableKey)).toEqual(['alternative', 'unknown']);
    expect(applyFilters(classified, { ...DEFAULT_FILTERS, minRating: 4.8 }).map((o) => o.stableKey)).toEqual(['alternative']);
    expect(applyFilters(classified, { ...DEFAULT_FILTERS, matchCategory: 'alternative' }).map((o) => o.stableKey)).toEqual(['alternative']);
    expect(applyFilters(classified, { ...DEFAULT_FILTERS, matchCategory: 'unknown' }).map((o) => o.stableKey)).toEqual(['unknown']);
  });

  it('sorts by price with nulls last in both directions', () => {
    expect(sortOffers(items, 'priceAsc').map((o) => o.stableKey)).toEqual(['a', 'c', 'b']);
    expect(sortOffers(items, 'priceDesc').map((o) => o.stableKey)).toEqual(['c', 'a', 'b']);
  });

  it('offers rating/reviews sorts only when fields exist', () => {
    expect(visibleSortOptions(items)).toContain('rating');
    expect(visibleSortOptions(items)).toContain('reviews');
    const bare = [offer({ stableKey: 'x' })];
    expect(visibleSortOptions(bare)).toEqual(['relevance', 'priceAsc', 'priceDesc']);
  });

  it('lists stores sorted and deduplicated', () => {
    expect(availableStores(items)).toEqual(['Ozon', 'Wildberries']);
  });
});

describe('priceSpread', () => {
  it('is null with fewer than two priced offers', () => {
    expect(priceSpread([])).toBeNull();
    expect(priceSpread([offer({ priceRub: 100 })])).toBeNull();
    expect(priceSpread([offer({ priceRub: null }), offer({ priceRub: 100 })])).toBeNull();
  });

  it('computes min/max/spread for priced offers', () => {
    expect(priceSpread([offer({ priceRub: 300 }), offer({ priceRub: 100 }), offer({ priceRub: null })])).toEqual({
      minRub: 100,
      maxRub: 300,
      spreadRub: 200,
    });
  });
});
