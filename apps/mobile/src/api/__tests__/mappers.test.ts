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
      currency: 'rub',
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

  it('preserves native/currency, conditional, unit-price and typed identity fields', () => {
    const offer = mapOffer({
      source: 'taobao', title: 'Телефон', currency: 'cny', priceNative: 1299, priceRub: null,
      priceWithSubscriptionRub: 1200, customsDutyRub: 0, landedPriceRub: 1500,
      customsRegime: 'rf_2027_vat22', unitPriceRub: 10, unitPriceUnit: 'pcs', packageQuantity: 150,
      brand: 'Xiaomi', productId: 'native-1', variantId: 'blue-256',
      identity: { brand: 'Xiaomi', model: 'X14', mpn: 'M123', gtin: '4006381333931', variantAttributes: { storage: '256 GB' }, nativeProductId: 'native-1', source: 'taobao' },
      evidence: { source: 'taobao', observedAt: '2026-12-22T10:00:00Z', nativeId: 'native-1', identity: { brand: 'Xiaomi', model: 'X14', mpn: 'M123', gtin: '4006381333931', variantAttributes: {}, nativeProductId: 'native-1', source: 'taobao' }, condition: 'new', availability: 'available', currency: 'cny' },
    });
    expect(offer).toMatchObject({ priceRub: null, priceNative: 1299, currency: 'cny', priceWithSubscriptionRub: 1200, customsDutyRub: 0, unitPriceUnit: 'pcs', productId: 'native-1', identity: { model: 'X14', variantAttributes: { storage: '256 GB' } }, evidence: { nativeId: 'native-1' } });
  });

  it('maps currency provenance only from actual booleans and keeps legacy/malformed values unknown', () => {
    const inputs: Array<[unknown, boolean | null]> = [
      [true, true], [false, false], [null, null], [undefined, null], ['true', null], [0, null], [{ value: true }, null],
    ];
    for (const [currencyExplicit, expected] of inputs) {
      expect(mapOffer({ source: 'shop', title: 'Offer', currency: 'rub', currency_explicit: currencyExplicit })?.currencyExplicit).toBe(expected);
    }
    expect(mapOffer({ source: 'shop', title: 'Legacy', currency: 'rub' })?.currencyExplicit).toBeNull();
  });

  it('rejects zero, ambiguous and foreign-currency values as RUB prices', () => {
    expect(mapOffer({ source: 'wb', title: 'Ноль', priceRub: 0 })?.priceRub).toBeNull();
    expect(mapOffer({ source: 'wb', title: 'Сокращение', currency: 'rub', priceRub: '1.2K' })?.priceRub).toBeNull();
    expect(mapOffer({ source: 'wb', title: 'Только по карте', currency: 'rub', price: 990, priceKind: 'wallet' })).toMatchObject({ priceRub: null, priceKind: 'wallet' });
    expect(mapOffer({ source: 'wb', title: 'Обычная и карта', currency: 'rub', priceRub: 1290, priceKind: 'wallet' })?.priceRub).toBe(1290);
    expect(mapOffer({ source: 'taobao', title: 'Юани', currency: 'cny', priceRub: 120 })?.priceRub).toBeNull();
    expect(mapOffer({ source: 'shop', title: 'Корректная сумма', currency: 'RUB', priceRub: '1 299,90 ₽' })?.priceRub).toBe(1299.9);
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
        { source: 'wb', title: 'A', priceRub: 100, currencyExplicit: true },
        { source: 'ozon', currencyExplicit: false },
      ],
      cheapest: { source: 'wb', title: 'A', priceRub: 100, currencyExplicit: true },
      cheapestComparable: { source: 'wb', title: 'A', priceRub: 100, currencyExplicit: false },
      priceSpreadRub: 0,
      sourcesQueried: ['wildberries'],
      sourcesOk: ['wildberries'],
      serverVersion: '3.1.1',
      complete: true,
      checkedAt: '2026-12-22T10:00:00.000Z',
      intent: { maxPriceRub: 5000, preferredBrands: ['X'] },
    });
    expect(r.offers).toHaveLength(1);
    expect(r.cheapestComparable?.comparable).toBe(true);
    expect(r.offers.map((offer) => offer.currencyExplicit)).toEqual([true]);
    expect(r.cheapest?.currencyExplicit).toBe(true);
    expect(r.cheapestComparable?.currencyExplicit).toBe(false);
    expect(r.cheapest?.source).toBe('wb');
    expect(r.priceSpreadRub).toBe(0);
    expect(r.sourcesQueried).toEqual(['wildberries']);
    expect(r.serverVersion).toBe('3.1.1');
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

describe('Stage 3 unified response fields', () => {
  it('maps mode, recognizedProduct and sourceCard when present', () => {
    const mapped = mapSearchResponse({
      mode: 'photo',
      recognizedProduct: { title: 'Наушники Sony', brand: 'Sony', confidence: 'high' },
      sourceCard: { source: 'ozon', title: 'Товар по ссылке', priceRub: 1000, currency: 'rub', url: 'https://www.ozon.ru/p/1/', inStock: true },
      query: 'Наушники Sony',
      offers: [
        { source: 'wb', title: 'A', priceRub: 100, matchKind: 'unknown', matchConfidence: 'low', rating: 4.5, ratingCount: 10, imageUrl: 'https://img.example/a.jpg', article: '777' },
      ],
      cheapestComparable: null,
      sourceOutcomes: [{ source: 'wildberries', status: 'blocked', offers_returned: 0, error_code: 'marketplace_unavailable', reason_code: 'mcp_transport_down', retry_after_s: 5, elapsed_ms: 120, retryable: true, retryable_now: false, retry_when: 'after_user_confirmation', user_action: 'complete challenge', requires_user_action: true, challenge_type: 'captcha', warnings: ['challenge page'] }],
      complete: false,
      warnings: [],
      checkedAt: '2026-12-22T10:00:00.000Z',
    });
    expect(mapped.mode).toBe('photo');
    expect(mapped.recognizedProduct?.title).toBe('Наушники Sony');
    expect(mapped.recognizedProduct?.confidence).toBe('high');
    expect(mapped.sourceCard?.source).toBe('ozon');
    expect(mapped.sourceCard?.priceRub).toBe(1000);
    expect(mapped.offers[0]?.matchKind).toBe('unknown');
    expect(mapped.offers[0]?.rating).toBe(4.5);
    expect(mapped.offers[0]?.imageUrl).toBe('https://img.example/a.jpg');
    expect(mapped.sourceOutcomes[0]).toMatchObject({ source: 'wildberries', status: 'blocked', offersReturned: 0, errorCode: 'marketplace_unavailable', reasonCode: 'mcp_transport_down', retryAfterS: 5, elapsedMs: 120, retryable: true, retryableNow: false, requiresUserAction: true, challengeType: 'captcha' });
  });

  it('keeps legacy payloads valid: mode/recognized/sourceCard are null', () => {
    const mapped = mapSearchResponse({
      query: 'наушники',
      offers: [],
      cheapestComparable: null,
      sourceOutcomes: [],
      complete: false,
      warnings: [],
      checkedAt: null,
    });
    expect(mapped.mode).toBeNull();
    expect(mapped.recognizedProduct).toBeNull();
    expect(mapped.sourceCard).toBeNull();
  });
});

