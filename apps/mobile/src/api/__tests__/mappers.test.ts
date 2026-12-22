import { httpsUrlOrNull, mapOffer, mapSearchResponse } from '../mappers';

describe('httpsUrlOrNull', () => {
  it('accepts plain https links only', () => {
    expect(httpsUrlOrNull('https://example.com/p/1')).toBe('https://example.com/p/1');
    expect(httpsUrlOrNull('http://example.com/p/1')).toBeNull();
    expect(httpsUrlOrNull('https://user:pass@example.com/p')).toBeNull();
    expect(httpsUrlOrNull('not a url')).toBeNull();
    expect(httpsUrlOrNull(null)).toBeNull();
    expect(httpsUrlOrNull(undefined)).toBeNull();
  });
});

describe('mapOffer', () => {
  it('keeps an unknown price null (never invents 0)', () => {
    const o = mapOffer({ source: 'wb', title: 'Наушники' });
    expect(o?.priceRub).toBeNull();
    expect(o?.stableKey).toContain('wb|');
  });

  it('maps optional future fields only when present', () => {
    const o = mapOffer({
      source: 'ozon',
      title: 'Часы',
      priceRub: 4990,
      url: 'https://example.com/hours',
      rating: 4.8,
      rating_count: 123,
      sku: 'SKU-1',
      image_url: 'https://cdn.example.com/h.jpg',
    });
    expect(o).toMatchObject({
      priceRub: 4990,
      rating: 4.8,
      ratingCount: 123,
      article: 'SKU-1',
      imageUrl: 'https://cdn.example.com/h.jpg',
    });
  });

  it('rejects http product links and malformed rows', () => {
    const o = mapOffer({ source: 'wb', title: 'X', url: 'http://bad.example/x' });
    expect(o?.url).toBeNull();
    expect(mapOffer({ source: 'wb' })).toBeNull();
    expect(mapOffer(null)).toBeNull();
  });
});

describe('mapSearchResponse', () => {
  it('maps offers, marks cheapest comparable, tolerates missing fields', () => {
    const r = mapSearchResponse({
      query: 'наушники',
      offers: [
        { source: 'wb', title: 'A', priceRub: 100 },
        { source: 'ozon' },
      ],
      cheapestComparable: { source: 'wb', title: 'A', priceRub: 100 },
      complete: true,
      checkedAt: '2026-12-22T10:00:00.000Z',
      intent: { maxPriceRub: 5000, preferredBrands: ['X'] },
    });
    expect(r.offers).toHaveLength(1);
    expect(r.cheapestComparable?.comparable).toBe(true);
    expect(r.complete).toBe(true);
    expect(r.maxPriceRub).toBe(5000);
  });

  it('returns an empty result for garbage payloads', () => {
    const r = mapSearchResponse(null);
    expect(r.offers).toEqual([]);
    expect(r.cheapestComparable).toBeNull();
    expect(r.complete).toBe(false);
  });
});
