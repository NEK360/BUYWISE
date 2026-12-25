import type { Offer, SearchMode, SearchResult } from './types';

const checkedAt = () => new Date().toISOString();
const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const demoOffers: Offer[] = [
  {
    id: 'preview-sony-wh1000xm5', source: 'ozon', title: 'Sony WH-1000XM5 — беспроводные наушники',
    priceRub: 29_990, url: 'https://www.ozon.ru/product/buywise-preview-sony-wh1000xm5/',
    seller: 'BUYWISE Demo Store', inStock: true, observedAt: '2026-12-25T10:00:00.000Z',
    comparable: true, imageUrl: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900&q=85',
    images: ['https://images.unsplash.com/photo-1484704849700-f032a568e944?w=900&q=85'],
    currency: 'rub', currencyExplicit: true, priceKind: 'regular', brand: 'Sony',
    productId: 'preview-sony-wh1000xm5', variantId: 'black',
    identity: { brand: 'Sony', model: 'WH-1000XM5', mpn: '', gtin: '', variantAttributes: { color: 'black' }, nativeProductId: 'preview-sony-wh1000xm5', source: 'ozon' },
    matchKind: null, matchReason: null,
  },
  {
    id: 'preview-jbl-tune770', source: 'wildberries', title: 'JBL Tune 770NC — наушники с шумоподавлением',
    priceRub: 8_990, url: 'https://www.wildberries.ru/catalog/buywise-preview-jbl-tune770/detail.aspx',
    seller: 'BUYWISE Demo Store', inStock: true, observedAt: '2026-12-25T10:00:00.000Z',
    comparable: true, imageUrl: 'https://images.unsplash.com/photo-1484704849700-f032a568e944?w=900&q=85',
    images: [], currency: 'rub', currencyExplicit: true, priceKind: 'regular', brand: 'JBL',
    productId: 'preview-jbl-tune770', variantId: 'black',
    identity: { brand: 'JBL', model: 'Tune 770NC', mpn: '', gtin: '', variantAttributes: { color: 'black' }, nativeProductId: 'preview-jbl-tune770', source: 'wildberries' },
    matchKind: null, matchReason: null,
  },
  {
    id: 'preview-marshall-major', source: 'yandex_market', title: 'Marshall Major IV — складные наушники',
    priceRub: 12_490, url: 'https://market.yandex.ru/product--buywise-preview-marshall-major-iv/preview',
    seller: 'BUYWISE Demo Store', inStock: true, observedAt: '2026-12-25T10:00:00.000Z',
    comparable: true, imageUrl: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900&q=85',
    images: [], currency: 'rub', currencyExplicit: true, priceKind: 'regular', brand: 'Marshall',
    productId: 'preview-marshall-major', variantId: 'black',
    identity: { brand: 'Marshall', model: 'Major IV', mpn: '', gtin: '', variantAttributes: { color: 'black' }, nativeProductId: 'preview-marshall-major', source: 'yandex_market' },
    matchKind: null, matchReason: null,
  },
  {
    id: 'preview-adidas-samba', source: 'ozon', title: 'Adidas Samba OG — кроссовки',
    priceRub: 11_990, url: 'https://www.ozon.ru/product/buywise-preview-adidas-samba-og/',
    seller: 'BUYWISE Demo Store', inStock: true, observedAt: '2026-12-25T10:00:00.000Z',
    comparable: true, imageUrl: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=900&q=85',
    images: ['https://images.unsplash.com/photo-1495555961986-6d4c1ecb7be3?w=900&q=85'],
    currency: 'rub', currencyExplicit: true, priceKind: 'regular', brand: 'Adidas', article: 'SAMBA-OG-42',
    productId: 'preview-adidas-samba', variantId: '42',
    identity: { brand: 'Adidas', model: 'Samba OG', mpn: '', gtin: '', variantAttributes: { size: '42' }, nativeProductId: 'preview-adidas-samba', source: 'ozon' },
    matchKind: null, matchReason: null,
  },
  {
    id: 'preview-nike-pegasus', source: 'wildberries', title: 'Nike Pegasus 41 — беговые кроссовки',
    priceRub: 10_990, url: 'https://www.wildberries.ru/catalog/buywise-preview-nike-pegasus-41/detail.aspx',
    seller: 'BUYWISE Demo Store', inStock: true, observedAt: '2026-12-25T10:00:00.000Z',
    comparable: true, imageUrl: 'https://images.unsplash.com/photo-does-not-exist-buywise-preview?w=900&q=85',
    images: ['https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=900&q=85'],
    currency: 'rub', currencyExplicit: true, priceKind: 'regular', brand: 'Nike', article: 'PEGASUS-41-42',
    productId: 'preview-nike-pegasus', variantId: '42',
    identity: { brand: 'Nike', model: 'Pegasus 41', mpn: '', gtin: '', variantAttributes: { size: '42' }, nativeProductId: 'preview-nike-pegasus', source: 'wildberries' },
    matchKind: null, matchReason: null,
  },
];

function searchOffers(mode: SearchMode, query: string): Offer[] {
  const value = query.toLocaleLowerCase('ru-RU');
  if (mode === 'photo') return demoOffers.filter((offer) => /кроссов|обув|samba|nike|adidas/.test(offer.title.toLocaleLowerCase('ru-RU')));
  if (/кроссов|обув|samba|nike|adidas|pegasus|sneaker/.test(value)) return demoOffers.filter((offer) => /adidas|nike/.test(offer.title.toLocaleLowerCase('ru-RU')));
  if (/науш|headphone|sony|jbl|marshall|гарнитур|звук/.test(value)) return demoOffers.filter((offer) => /sony|jbl|marshall/.test(offer.title.toLocaleLowerCase('ru-RU')));
  return [...demoOffers];
}

function makeSearchResult(mode: SearchMode, query: string, offers: Offer[]): SearchResult {
  const at = checkedAt();
  const cheapest = offers.filter((offer) => offer.comparable && typeof offer.priceRub === 'number')
    .sort((a, b) => (a.priceRub ?? Infinity) - (b.priceRub ?? Infinity))[0] ?? null;
  const sourceOutcomes = [...new Set(offers.map((offer) => offer.source))].map((source) => ({
    source, status: 'ok', offersReturned: offers.filter((offer) => offer.source === source).length,
    elapsedMs: 20, observedAt: at,
  }));
  return {
    mode, query, offers: offers.map((offer) => ({ ...offer, observedAt: at })),
    cheapest, cheapestComparable: cheapest, priceSpreadRub: offers.length > 1
      ? Math.max(...offers.map((offer) => offer.priceRub ?? 0)) - Math.min(...offers.map((offer) => offer.priceRub ?? 0))
      : 0,
    sourcesQueried: sourceOutcomes.map((item) => item.source), sourcesOk: sourceOutcomes.map((item) => item.source),
    sourceOutcomes, complete: true, totalOffers: offers.length, coverageStatus: 'complete',
    upstreamTotalOffers: offers.length, receivedOffers: offers.length, normalizedOffers: offers.length,
    acceptedOffers: offers.length, returnedOffers: offers.length, rejectedOffers: 0, upstreamOmittedOffers: 0,
    warnings: ['Демонстрационные данные: цены и предложения не являются актуальными данными магазинов.'],
    checkedAt: at, intent: { maxPriceRub: null, preferredBrands: [] },
    recognizedProduct: query ? { title: query, confidence: 'demo' } : undefined,
  };
}

function readBody(init?: RequestInit): Record<string, unknown> {
  try {
    return typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function basketResult(body: Record<string, unknown>) {
  const titles = Array.isArray(body.items) ? body.items.filter((item): item is string => typeof item === 'string') : [];
  const selected = titles.map((title) => demoOffers.find((offer) => offer.title === title) ?? null);
  const items = titles.map((title, index) => {
    const offer = selected[index];
    return {
      query: title,
      best_offer: offer ? { source: offer.source, title: offer.title, price_rub: offer.priceRub, in_stock: true, url: offer.url } : null,
      store_prices_rub: offer ? { [offer.source]: offer.priceRub ?? 0 } : {},
      sources_failed: [], warnings: [],
    };
  });
  const sources = [...new Set(demoOffers.map((offer) => offer.source))];
  const singleStore = sources.map((source) => {
    const matched = selected.filter((offer) => offer?.source === source);
    const missing = titles.filter((title, index) => selected[index]?.source !== source);
    const complete = titles.length > 0 && missing.length === 0;
    return {
      source, complete_coverage: complete,
      total_rub: complete ? matched.reduce((sum, offer) => sum + (offer?.priceRub ?? 0), 0) : null,
      item_prices_rub: Object.fromEntries(matched.map((offer) => [offer!.title, offer!.priceRub ?? 0])),
      matched_items: matched.map((offer) => offer!.title), missing_items: missing,
    };
  });
  const splitTotal = selected.every(Boolean) ? selected.reduce((sum, offer) => sum + (offer?.priceRub ?? 0), 0) : null;
  const completeStore = singleStore.filter((row) => row.complete_coverage && row.total_rub !== null)
    .sort((a, b) => (a.total_rub ?? Infinity) - (b.total_rub ?? Infinity))[0];
  return {
    items, single_store_totals: singleStore, best_single_store: completeStore?.source ?? null,
    best_single_store_total_rub: completeStore?.total_rub ?? null,
    split_basket_total_rub: splitTotal, split_complete: splitTotal !== null,
    split_missing_items: selected.every(Boolean) ? [] : titles.filter((title, index) => !selected[index]),
    split_savings_rub: completeStore && splitTotal !== null ? Math.max(0, completeStore.total_rub! - splitTotal) : null,
    warnings: ['Демонстрационное сравнение корзины. Итоговые условия продавцов не проверяются.'],
  };
}

/**
 * Fully local API simulator used only by the isolated Preview build.
 * It never calls fetch and returns fixtures only for known routes.
 */
export async function previewApiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (init?.signal?.aborted) throw new DOMException('Request aborted', 'AbortError');
  const route = new URL(path, 'https://buywise-preview.invalid').pathname;
  const method = (init?.method ?? 'GET').toUpperCase();

  if (method === 'GET' && route === '/api/status') {
    return jsonResponse({ status: 'ok', services: { api: 'ready', compare: 'ready', mcp: 'preview-fixtures' }, mcpTools: 0 });
  }
  if (method === 'GET' && route === '/api/features') {
    return jsonResponse({ features: { photo_search: { available: true, requiresSubscription: false, purchaseAvailable: false } } });
  }
  if (method === 'GET' && route === '/api/marketplaces') {
    return jsonResponse({ searchable: ['ozon', 'wildberries', 'yandex_market'] });
  }
  if (method === 'POST' && ['/api/search', '/api/search/code', '/api/search/photo'].includes(route)) {
    const body = readBody(init);
    const mode: SearchMode = route === '/api/search/photo' ? 'photo' : route === '/api/search/code' ? 'sku' : 'text';
    const query = String(body.query ?? body.code ?? (mode === 'photo' ? 'Демонстрационный поиск по фото' : ''));
    return jsonResponse(makeSearchResult(mode, query, searchOffers(mode, query)));
  }
  if (method === 'POST' && route === '/api/search/link') {
    const body = readBody(init);
    const url = typeof body.url === 'string' ? body.url : '';
    const original = demoOffers.find((offer) => offer.url === url);
    if (!original) return jsonResponse({
      code: 'unsupported_marketplace_url',
      error: 'В демо-режиме доступны только ссылки на встроенные демонстрационные товары.',
    }, 422);
    const checked: Offer = {
      ...original,
      priceRub: Math.round((original.priceRub ?? 0) * 0.94),
      observedAt: checkedAt(),
    };
    return jsonResponse(makeSearchResult('link', original.title, [checked]));
  }
  if (method === 'POST' && route === '/api/basket/source-offers') {
    const body = readBody(init);
    const source = typeof body.source === 'string' ? body.source.trim().toLocaleLowerCase('en-US') : '';
    const titles = Array.isArray(body.items) ? body.items.filter((item): item is string => typeof item === 'string') : [];
    if (!/^[a-z0-9][a-z0-9_]{1,79}$/.test(source) || titles.length < 2 || titles.length > 15) {
      return jsonResponse({ error: 'Некорректный запрос предложений площадки.' }, 400);
    }
    const at = checkedAt();
    const items = titles.map((query) => {
      const normalizedQuery = query.toLocaleLowerCase('ru-RU');
      const specificMatches = demoOffers.filter((offer) => {
        const identifiers = [offer.brand, offer.identity?.model]
          .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
        return identifiers.length > 0 && identifiers.every((value) => normalizedQuery.includes(value.toLocaleLowerCase('ru-RU')));
      });
      const matches = (specificMatches.length ? specificMatches : searchOffers('text', query))
        .filter((offer) => offer.source === source);
      const offers = matches.map((offer) => ({ ...offer, observedAt: at }));
      if (source === 'ozon' && /sony|науш/i.test(query)) {
        const sony = offers.find((offer) => offer.id === 'preview-sony-wh1000xm5');
        if (sony) offers.push({
          ...sony,
          id: 'preview-sony-wh1000xm5-seller-b',
          productId: 'preview-sony-wh1000xm5-seller-b',
          seller: 'BUYWISE Demo Store · продавец B',
          priceRub: 30_490,
          url: 'https://www.ozon.ru/product/buywise-preview-sony-wh1000xm5-seller-b/',
          identity: sony.identity ? { ...sony.identity, nativeProductId: 'preview-sony-wh1000xm5-seller-b' } : null,
        });
      }
      return {
        query,
        sourceOutcome: { source, status: 'ok', offersReturned: offers.length, elapsedMs: 20, observedAt: at, errorCode: null, errorMessage: null, detail: null, warnings: [] },
        offers, checkedAt: at, error: null,
      };
    });
    return jsonResponse({ source, checkedAt: at, items });
  }

  if (method === 'POST' && route === '/api/basket/compare') {
    return jsonResponse({ result: basketResult(readBody(init)) });
  }
  return jsonResponse({ error: 'Маршрут недоступен в изолированном Preview.' }, 404);
}
