import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProductCode, codeDigits, capUpstreamQuery, parseCommonOptions } from '../src/search/normalize.ts';
import { ConcurrencyGate, McpBusyError } from '../src/mcp.ts';
import { resolveMarketplaceUrl, unsupportedUrlError } from '../src/search/link.ts';
import { classifyOffers } from '../src/search/match.ts';
import { collectImageUrls, collectOffers } from '../src/offers.ts';
import {
  createVisionProviderFromEnv,
  parseVisionResponse,
  validateVisionImage,
  VisionUnavailableError,
  VisionValidationError,
} from '../src/search/vision.ts';
import { SearchPipeline, type MarketplaceCaller } from '../src/search/pipeline.ts';
import { JobStore, runSearchJob } from '../src/search/jobs.ts';
import { SearchPipelineError } from '../src/search/types.ts';

test('server policy always enables stock-only and rejects explicitly empty source selections', () => {
  assert.deepEqual(parseCommonOptions({ inStockOnly: false }), { inStockOnly: true });
  assert.deepEqual(parseCommonOptions({}), { inStockOnly: true });
  assert.throws(() => parseCommonOptions({ sources: [] }), /Выберите хотя бы один источник/);
});

const jpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]).toString('base64');

function fakeCaller(handler: (name: string, args: Record<string, unknown>) => unknown, configured = true): MarketplaceCaller & { calls: Array<{ name: string; args: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let preparedCompare: unknown;
  let hasPreparedCompare = false;
  return {
    configured,
    calls,
    async callTool(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      if (name === 'compare_sources') {
        preparedCompare = handler('compare_prices', args);
        hasPreparedCompare = true;
        const payload = preparedCompare !== null && typeof preparedCompare === 'object' ? preparedCompare as Record<string, unknown> : {};
        const sourceCandidates = [
          ...(Array.isArray(payload.sources_queried) ? payload.sources_queried : []),
          ...(Array.isArray(payload.source_outcomes) ? payload.source_outcomes.map((row) => row && typeof row === 'object' ? (row as Record<string, unknown>).source : null) : []),
          ...(Array.isArray(payload.offers) ? payload.offers.map((row) => row && typeof row === 'object' ? (row as Record<string, unknown>).source : null) : []),
        ];
        const sources = [...new Set(sourceCandidates.filter((source): source is string => typeof source === 'string' && source.trim().length > 0))];
        const searchable = sources.length ? sources : ['fixture-shop-a'];
        return { installed: searchable, searchable, not_installed: [], deselected: [], categories: {}, presets: {} };
      }
      if (name === 'compare_prices' && hasPreparedCompare) {
        hasPreparedCompare = false;
        return preparedCompare;
      }
      return handler(name, args);
    },
  };
}

const comparePayload = {
  query: 'iphone 15 128',
  complete: false,
  total_offers: 3,
  sources_queried: ['ozon', 'wildberries', 'dns'],
  sources_ok: ['ozon', 'wildberries'],
  price_spread_rub: 2_000,
  server_version: '3.1.1',
  offers: [
    { source: 'ozon', product_id: '123456789', title: 'iPhone 15 128GB черный', price_rub: 54_990, url: 'https://www.ozon.ru/product/iphone-15-123456789/', in_stock: true, currency: 'rub', image_url: 'https://cdn.example/a.jpg', rating: 4.8, rating_count: 120 },
    { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
    { source: 'dns', title: 'Чехол для iPhone 15', currency: 'rub', price_rub: 990, url: 'https://www.dns-shop.ru/product/1/', in_stock: true },
  ],
  cheapest: { source: 'dns', title: 'Чехол для iPhone 15', currency: 'rub', price_rub: 990, in_stock: true },
  cheapest_comparable: { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
  source_outcomes: [
    { source: 'ozon', status: 'ok', offers_returned: 1, elapsed_ms: 812, observed_at: '2026-12-22T10:00:00Z', warnings: [] },
    { source: 'wildberries', status: 'ok', offers_returned: 1, elapsed_ms: 934, observed_at: '2026-12-22T10:00:01Z', retryable: false, warnings: [] },
    { source: 'dns', status: 'blocked', offers_returned: 0, elapsed_ms: 120, error_code: 'challenge_required', observed_at: '', retryable: true, retryable_now: false, retry_when: 'after_user_confirmation', user_action: 'Pass the site challenge in a browser', requires_user_action: true, challenge_type: 'captcha', warnings: ['challenge required'] },
  ],
  warnings: [],
};

test('text category relevance excludes non-footwear sneaker results and never trusts a mismatched comparable', async () => {
  const offers = [
    { source: 'shop', title: 'Кроссовки Nike Air Max для бега', price_rub: 7990, currency: 'rub', in_stock: true, url: 'https://shop.example/shoes/1' },
    { source: 'shop', title: 'Гель для стирки кроссовок и спортивной обуви', price_rub: 299, currency: 'rub', in_stock: true, url: 'https://shop.example/care/1' },
    { source: 'shop', title: 'Дезодорант для обуви', price_rub: 199, currency: 'rub', in_stock: true, url: 'https://shop.example/care/2' },
    { source: 'shop', title: 'Адаптерная панель Lanmaster', price_rub: 500, currency: 'rub', in_stock: true, url: 'https://shop.example/network/1' },
    { source: 'shop', title: 'Цифровой предмет Steam для игры', price_rub: 50, currency: 'rub', in_stock: true, url: 'https://shop.example/digital/1' },
    { source: 'shop', title: 'Аксессуар для кроссовок, комплект', price_rub: 150, currency: 'rub', in_stock: true, url: 'https://shop.example/accessory/1' },
    { source: 'shop', title: 'Запчасти и накладки для подошвы кроссовок', price_rub: 100, currency: 'rub', in_stock: true, url: 'https://shop.example/parts/1' },
    { source: 'shop', title: 'Nike Air Max 90', price_rub: 6990, currency: 'rub', in_stock: true, url: 'https://shop.example/unclear/1' },
  ];
  const payload = {
    ...comparePayload,
    offers,
    cheapest: offers[4],
    cheapest_comparable: offers[1],
    total_offers: offers.length,
  };
  const pipeline = new SearchPipeline(fakeCaller(() => payload), null);
  const result = await pipeline.executeText({ mode: 'text', query: 'кроссовки' });
  assert.deepEqual(result.offers.map((offer) => offer.title), ['Кроссовки Nike Air Max для бега', 'Nike Air Max 90']);
  assert.equal(result.cheapest?.title, 'Nike Air Max 90', 'a known sneaker model is not lost for lacking the word "кроссовки"');
  assert.equal(result.cheapestComparable, null, 'a cheap care product cannot become the comparable recommendation');

  const withValidComparable = new SearchPipeline(fakeCaller(() => ({ ...payload, cheapest_comparable: offers[0] })), null);
  const valid = await withValidComparable.executeText({ mode: 'text', query: 'кроссовки' });
  assert.equal(valid.cheapestComparable?.title, offers[0]?.title);
  assert.equal(valid.cheapestComparable?.priceRub, 7990);
  assert.equal(valid.offers[0]?.comparable, true);

  const listedShoe = { source: 'shop', title: 'Кроссовки Nike Air Max 90', price_rub: 5000, currency: 'rub', in_stock: true };
  const unlistedSamePriceShoe = { source: 'shop', title: 'Кроссовки Nike Pegasus 41', price_rub: 5000, currency: 'rub', in_stock: true };
  const separateWinner = await new SearchPipeline(fakeCaller(() => ({
    ...payload, offers: [listedShoe], cheapest_comparable: unlistedSamePriceShoe,
  })), null).executeText({ mode: 'text', query: 'кроссовки Nike Air Max 90' });
  assert.equal(separateWinner.cheapestComparable, null, 'same source and price do not identify the same no-URL listing');

  const identifiedListed = { source: 'shop', product_id: 'shoe-42', title: 'Nike Air Max 90', price_rub: 5000, currency: 'rub', in_stock: true, url: 'https://shop.example/item/shoe-42?offer=1' };
  const identifiedComparable = { ...identifiedListed, url: 'https://shop.example/products/shoe-42' };
  const sameProductDifferentUrl = await new SearchPipeline(fakeCaller(() => ({
    ...payload, offers: [identifiedListed], cheapest_comparable: identifiedComparable,
  })), null).executeText({ mode: 'text', query: 'кроссовки Nike Air Max 90' });
  assert.equal(sameProductDifferentUrl.cheapestComparable?.title, identifiedListed.title,
    'same-source, same-product-id listings remain associated when canonical URLs differ');
});

test('text relevance matrix keeps target products and removes accessory, adjacent-category, and word-only cards', async () => {
  const matrix = [
    {
      query: 'кроссовки',
      relevant: ['Мужские кроссовки Adidas Ultraboost', 'Кроссовки повседневные текстильные', 'Женские беговые кроссовки'],
      incomplete: [
        'Кроссовки Nike Air Max 90', 'adidas Ultraboost 22', 'Кроссовки',
        'New Balance 574', 'ASICS Gel-Nimbus 26', 'Puma RS-X', "Men's Running Shoes", 'Nike Pegasus 41',
        'BB5476-100 Nike Air Force 1',
      ],
      related: [
        'Гель для стирки кроссовок', 'Дезодорант для обуви', 'Аксессуар для кроссовок', 'Запчасти для подошвы',
        'Средство для чистки обуви', 'Чистка кроссовок и спортивной обуви',
        'Nike Air Max shoe laces', 'Sneaker cleaning spray and water-repellent shoe protector',
        'Спрей для кроссовок водоотталкивающий Salton Sport Ultra',
        'Усилитель яркости цвета для кроссовок Salton Sport Fresh Color',
      ],
      unrelated: [
        'Адаптерная панель Lanmaster', 'Цифровой предмет Steam для игры', 'Обувной шкаф',
        'Grow a Chicken Fighter Speedy Sneakers / Быстрые кроссовки',
        'Джо Фостер — Изобретатель кроссовок. История основателя Reebok',
        'Код активации Кроссовки Сахарная вата Steam', 'WILD CAT КРОССОВКИ + ПОДАРОК',
        'The inventor of sneakers: history of the Reebok founder (book)',
        'Steam activation code for sneaker skin', 'Game cosmetic: Speedy Sneakers',
      ],
      ambiguous: ['Nike', 'Adidas', 'Фото Nike Air Max 90'],
    },
    {
      query: 'футболка мужская',
      relevant: ['Футболка мужская хлопковая базовая'],
      incomplete: ['Classic cotton tee 180 gsm', "Men's oversized T-shirt, 220 gsm"],
      related: ['Принт на футболку, цифровой файл', 'Наклейки для футболок', 'Вешалка для футболок', 'Гель для стирки футболок'],
      unrelated: ['Куртка мужская'],
      ambiguous: ['Nike', 'Футбольный постер'],
    },
    {
      query: 'смартфон',
      relevant: ['Смартфон Samsung Galaxy S25'],
      incomplete: ['Apple iPhone 16 Pro Max 256GB', 'Samsung Galaxy A55 5G', 'Xiaomi 14 Ultra 512GB', 'Игровой смартфон Samsung Galaxy S25'],
      related: ['Чехол-книжка для Samsung Galaxy S25', 'Защитное стекло для iPhone', 'Зарядное устройство для смартфона', 'Автомобильный держатель телефона'],
      unrelated: ['Цифровые обои для смартфона', 'Планшет Samsung Galaxy Tab S9'],
      ambiguous: ['Samsung', 'Galaxy'],
    },
    {
      query: 'iphone 17',
      relevant: ['Смартфон Apple iPhone 17 256GB Black'],
      incomplete: [
        'Смартфон Apple iPhone 17 Pro 256GB Orange',
        'Смартфон Apple iPhone 17 Pro Max 256GB Blue',
      ],
      related: ['Чехол для iPhone 17', 'Защитное стекло для iPhone 17'],
      unrelated: [
        '⭐Сенса+гироскоп для всех iPhone 11 до 17 pro max⭐',
        'Optical Inquisitor 17+ - IOS | IPHONE | APP STORE | IPAD | АРЕНДА НА 24 ЧАСА',
      ],
      ambiguous: ['Apple iPhone', 'iPhone 17 review'],
    },
    {
      query: 'ноутбук',
      relevant: ['Ноутбук Lenovo ThinkPad X1 Carbon'],
      incomplete: ['ASUS ROG Zephyrus G14 2024', 'Lenovo ThinkPad X1 Carbon Gen 12', 'Игровой ноутбук ASUS ROG Zephyrus G14', 'Gaming laptop ASUS ROG Zephyrus G14'],
      related: ['Рюкзак Lenovo ThinkPad', 'Мышь для ноутбука', 'Сумка для ноутбука', 'Клавиатура ноутбука запчасть'],
      unrelated: ['Монитор ASUS ROG'],
      ambiguous: ['Lenovo', 'ASUS ROG'],
    },
    {
      query: 'стиральная машина',
      relevant: ['Стиральная машина Bosch Serie 6'],
      incomplete: ['Samsung WW90T554CAX 9 kg', 'LG F2V5GS0W 9 kg'],
      related: ['Порошок для стиральной машины', 'Гель для стирки белья', 'Очиститель для стиральной машины', 'Насос запчасть стиральной машины'],
      unrelated: ['Микроволновая печь Bosch Serie 6'],
      ambiguous: ['Bosch', 'Samsung WW series review'],
    },
    {
      query: 'крем для лица',
      relevant: ['Увлажняющий крем для лица с SPF 50'],
      incomplete: ['CeraVe Facial Moisturising Cream 50 ml'],
      related: ['Крем для рук', 'Сыворотка для лица', 'Гель для умывания лица'],
      unrelated: ['Порошок для стирки'],
      ambiguous: ['CeraVe', 'Крем SPF 50'],
    },
    {
      query: 'автомобильные шины',
      relevant: ['Шины Michelin Pilot Sport 4 225/45 R17'],
      incomplete: ['Nokian Hakkapeliitta 10 205/55 R16', 'Michelin Primacy 4 205/55 R16 91V'],
      related: ['Диски для автомобиля R17', 'Колпаки колёсные', 'Герметик для шин', 'Ремкомплект для шин', 'Michelin Primacy 4 sticker 205/55 R16'],
      unrelated: ['Стиральная машина Bosch Serie 6'],
      ambiguous: ['Michelin', '225/45 R17', 'Michelin 225/45 R17'],
    },
  ];

  for (const entry of matrix) {
    const allTitles = [...entry.unrelated, ...entry.related, ...entry.ambiguous, ...entry.relevant, ...entry.incomplete];
    const offers = allTitles.map((title, index) => ({
      source: 'matrix-shop', title, price_rub: index === 0 ? 1 : 5_000 + index * 100,
      currency: 'rub', in_stock: true, url: `https://matrix.example/${encodeURIComponent(title)}`,
    }));
    const payload = {
      ...comparePayload,
      offers,
      cheapest: offers[0],
      cheapest_comparable: offers[0],
      total_offers: offers.length,
      source_outcomes: [{ source: 'matrix-shop', status: 'ok', offers_returned: offers.length }],
      sources_queried: ['matrix-shop'],
      sources_ok: ['matrix-shop'],
      complete: true,
    };
    const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText({ mode: 'text', query: entry.query });
    const expectedTitles = [...entry.relevant, ...entry.incomplete];
    assert.deepEqual(result.offers.map((offer) => offer.title), expectedTitles, `relevance for ${entry.query}`);
    assert.equal(result.totalOffers, expectedTitles.length, `filtered count for ${entry.query}`);
    assert.equal(result.cheapest?.title, entry.relevant[0], `cheapest must come from retained offers for ${entry.query}`);
    assert.equal(result.priceSpreadRub, null, `different ${entry.query} models are not exact-identity price points`);
    assert.equal(result.cheapestComparable, null, `unrelated upstream winner must not become comparable for ${entry.query}`);
    assert.equal(result.sourceOutcomes[0]?.status, 'ok', 'a successful source remains successful when its cards do not match');
    assert.equal(result.sourceOutcomes[0]?.offersReturned, offers.length, 'source-level raw count remains provenance, not relevance count');
    assert.equal(result.complete, true);
  }
});

test('unknown categories preserve legacy results and do not fail closed accidentally', async () => {
  const offer = { source: 'shop', title: 'Случайная карточка без категории', price_rub: 1234, currency: 'rub', in_stock: true };
  const payload = { ...comparePayload, offers: [offer], cheapest: offer, cheapest_comparable: offer, total_offers: 1 };
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText({ mode: 'text', query: 'редкая загадочная вещь' });
  assert.equal(result.offers.length, 1);
  assert.equal(result.cheapest?.title, offer.title);
  assert.equal(result.cheapestComparable?.title, offer.title);
});

test('text offer diagnostics classify each pipeline exclusion without retaining product titles', async () => {
  const offers = [
    { source: 'diagnostic-shop', title: 'Кроссовки Nike Air Max 90', currency: 'rub', price_rub: 100 },
    { source: 'diagnostic-shop', title: 'Кроссовки Nike Air Max 90', currency: 'rub', price_rub: 90, in_stock: false },
    { source: 'diagnostic-shop', title: 'USB cable', currency: 'rub', price_rub: 80, in_stock: true },
    { source: 'diagnostic-shop', title: 'Средство для чистки обуви', currency: 'rub', price_rub: 70, in_stock: true },
    { source: 'diagnostic-shop', title: 'Кроссовки Nike Air Max 90', currency: 'rub', price_rub: 100, in_stock: true, url: 'https://diagnostic.example/shoe' },
    { source: 'diagnostic-shop', title: 'Кроссовки Nike Air Max 90', currency: 'rub', price_rub: 100, in_stock: true, url: 'https://diagnostic.example/shoe' },
    { source: 'diagnostic-shop', title: 'Кроссовки Nike Pegasus 41', currency: 'rub', price_rub: '1.2K', in_stock: true, url: 'https://diagnostic.example/pegasus' },
    { source: 'diagnostic-shop', price_rub: 50, in_stock: true },
  ];
  const payload = {
    ...comparePayload,
    offers,
    cheapest: offers[0],
    cheapest_comparable: offers[3],
    source_outcomes: [{ source: 'diagnostic-shop', status: 'ok', offers_returned: offers.length }],
  };
  let diagnostics: import('../src/search/diagnostics.ts').TextSearchDiagnostics | undefined;
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText(
    { mode: 'text', query: 'кроссовки' }, undefined, (value) => { diagnostics = value; },
  );

  assert.deepEqual(diagnostics?.records.map(({ index, code, priceCode }) => [index, code, priceCode ?? null]), [
    [0, 'excluded_unknown_stock', null],
    [1, 'excluded_out_of_stock', null],
    [2, 'excluded_category_positive', null],
    [3, 'excluded_category_negative', null],
    [4, 'accepted', null],
    [5, 'excluded_duplicate', null],
    [6, 'accepted', 'excluded_invalid_price'],
    [7, 'excluded_invalid_offer', null],
  ]);
  assert.equal(diagnostics?.rawOfferCount, offers.length);
  assert.equal(diagnostics?.normalizedOfferCount, 6);
  assert.equal(diagnostics?.records.some((record) => 'title' in record || 'originalTitle' in record || 'normalizedTitle' in record), false);
  assert.deepEqual(diagnostics?.records[0]?.stages, {
    title: 'accepted', offer: 'accepted', duplicate: 'accepted', intent: 'accepted',
    stock: 'unknown', category: 'accepted', price: 'valid_rub',
    link: 'missing', final: 'rejected',
  });
  assert.deepEqual(diagnostics?.records[0]?.rejectionReasons, ['excluded_unknown_stock']);
  assert.equal(diagnostics?.records[6]?.priceOutcome, 'invalid');
  assert.equal(diagnostics?.records[6]?.stages.price, 'invalid');
  assert.equal(diagnostics?.records.every((record) => !('url' in record) && !('productId' in record) && !('seller' in record)), true);
  assert.deepEqual(result.offers.map((offer) => offer.title), ['Кроссовки Nike Air Max 90', 'Кроссовки Nike Pegasus 41']);
  assert.equal(result.totalOffers, 2);
  assert.equal(result.cheapest?.priceRub, 100);
  assert.equal(result.cheapestComparable, null);
  assert.equal(result.priceSpreadRub, null);
  assert.equal(result.sourceOutcomes[0]?.offersReturned, offers.length);
});

test('title diagnostics remain disabled so sensitive title fragments never enter diagnostic records', async () => {
  const email = 'customer@example.invalid';
  const phone = '+1 (202) 555-0199';
  const title = `Quizzical QZXV ${email} ${phone} token=not-a-real-secret https://fixture.invalid/private/listing-123`;
  const offer = { source: 'regard', title, seller: 'Sensitive Seller', product_id: 'private-listing-123', currency: 'rub', price_rub: 100, in_stock: true };
  const payload = { ...comparePayload, offers: [offer], cheapest: null, cheapest_comparable: null, total_offers: 1 };
  let diagnostics: import('../src/search/diagnostics.ts').TextSearchDiagnostics | undefined;
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText(
    { mode: 'text', query: 'quizzical qzxv' }, undefined, (value) => { diagnostics = value; },
  );
  const serialized = JSON.stringify(diagnostics);
  assert.equal(result.offers.length, 1, 'diagnostics must not alter matching results');
  assert.equal(serialized.includes(email), false);
  assert.equal(serialized.includes(phone), false);
  assert.equal(serialized.includes('not-a-real-secret'), false);
  assert.equal(serialized.includes('fixture.invalid'), false);
  assert.equal(serialized.includes('private-listing-123'), false);
  assert.equal(serialized.includes('Sensitive Seller'), false);
  assert.equal(diagnostics?.records[0]?.source, 'regard');
  assert.equal('originalTitle' in (diagnostics?.records[0] ?? {}), false);
  assert.equal('normalizedTitle' in (diagnostics?.records[0] ?? {}), false);
});

test('diagnostics report all independent rejection gates without changing search results', async () => {
  const offer = { source: 'regard', title: 'Средство для чистки обуви', in_stock: false, currency: 'rub' };
  const payload = { ...comparePayload, offers: [offer], cheapest: null, cheapest_comparable: null, total_offers: 1 };
  const pipeline = new SearchPipeline(fakeCaller(() => payload), null);
  const normal = await pipeline.executeText({ mode: 'text', query: 'кроссовки до 50' });
  let diagnostics: import('../src/search/diagnostics.ts').TextSearchDiagnostics | undefined;
  const withDiagnostics = await pipeline.executeText(
    { mode: 'text', query: 'кроссовки до 50' }, undefined, (value) => { diagnostics = value; },
  );
  assert.deepEqual({
    offers: withDiagnostics.offers, cheapest: withDiagnostics.cheapest,
    cheapestComparable: withDiagnostics.cheapestComparable, totalOffers: withDiagnostics.totalOffers,
    sourceOutcomes: withDiagnostics.sourceOutcomes,
  }, {
    offers: normal.offers, cheapest: normal.cheapest,
    cheapestComparable: normal.cheapestComparable, totalOffers: normal.totalOffers,
    sourceOutcomes: normal.sourceOutcomes,
  });
  assert.deepEqual(diagnostics?.records[0]?.rejectionReasons, [
    'budget_price_missing', 'excluded_out_of_stock', 'excluded_category_negative',
  ]);
  assert.equal(diagnostics?.records[0]?.stages.intent, 'rejected');
  assert.equal(diagnostics?.records[0]?.stages.stock, 'rejected');
  assert.equal(diagnostics?.records[0]?.stages.category, 'rejected');
});

test('a throwing diagnostic sink cannot alter a completed search', async () => {
  const offer = { source: 'regard', title: 'Кроссовки Nike Air Max 90', currency: 'rub', price_rub: 100, in_stock: true };
  const payload = { ...comparePayload, offers: [offer], cheapest: offer, cheapest_comparable: offer, total_offers: 1 };
  const pipeline = new SearchPipeline(fakeCaller(() => payload), null);
  const normal = await pipeline.executeText({ mode: 'text', query: 'кроссовки' });
  const withBrokenSink = await pipeline.executeText(
    { mode: 'text', query: 'кроссовки' }, undefined, () => { throw new Error('diagnostic sink test failure'); },
  );
  assert.deepEqual({
    offers: withBrokenSink.offers, cheapest: withBrokenSink.cheapest,
    cheapestComparable: withBrokenSink.cheapestComparable, totalOffers: withBrokenSink.totalOffers,
    sourceOutcomes: withBrokenSink.sourceOutcomes, warnings: withBrokenSink.warnings,
  }, {
    offers: normal.offers, cheapest: normal.cheapest,
    cheapestComparable: normal.cheapestComparable, totalOffers: normal.totalOffers,
    sourceOutcomes: normal.sourceOutcomes, warnings: normal.warnings,
  });
});

test('unsafe and absent links are diagnosed without excluding otherwise eligible offers', async () => {
  const offers = [
    { source: 'regard', title: 'Quizzical widget QZXV', currency: 'rub', price_rub: 100, in_stock: true, url: 'http://fixture.invalid/unsafe' },
    { source: 'regard', title: 'Quizzical widget QZXV alternate', currency: 'rub', price_rub: 110, in_stock: true },
  ];
  const payload = { ...comparePayload, offers, cheapest: null, cheapest_comparable: null, total_offers: 2 };
  let diagnostics: import('../src/search/diagnostics.ts').TextSearchDiagnostics | undefined;
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText(
    { mode: 'text', query: 'quizzical widget qzxv' }, undefined, (value) => { diagnostics = value; },
  );
  assert.equal(result.offers.length, 2);
  assert.deepEqual(result.offers.map((entry) => entry.url), [null, null]);
  assert.deepEqual(diagnostics?.records.map((record) => record.linkOutcome), [
    'rejected_non_https_or_credentialed', 'missing',
  ]);
  assert.deepEqual(diagnostics?.records.map((record) => record.rejectionReasons), [[], []]);
});

test('categories without an explicit relevance rule preserve their existing result path', async () => {
  const payload = {
    ...comparePayload,
    offers: [
      { source: 'shop', title: 'Наушники Sony WH-1000XM5', price_rub: 29990, currency: 'rub', in_stock: true },
      { source: 'shop', title: 'Кроссовки Nike Air Max', price_rub: 7990, currency: 'rub', in_stock: true },
      { source: 'shop', title: 'Гель для стирки обуви', price_rub: 299, currency: 'rub', in_stock: true },
    ],
    cheapest: null,
    cheapest_comparable: null,
  };
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText({ mode: 'text', query: 'sample products' });
  assert.deepEqual(result.offers.map((offer) => offer.title), [
    'Наушники Sony WH-1000XM5', 'Кроссовки Nike Air Max', 'Гель для стирки обуви',
  ]);
});

test('preserves Wildberries API failure outcomes instead of disguising them as successful empty coverage', async () => {
  const apiFailures = [
    { source: 'wildberries', status: 'error', error_code: 'http_401', message: 'Unauthorized' },
    { source: 'wildberries', status: 'blocked', error_code: 'http_403', message: 'Forbidden' },
    { source: 'wildberries', status: 'error', error_code: 'http_498', message: 'Token expired' },
    { source: 'wildberries', status: 'rate_limited', error_code: 'http_429', retry_after_s: 30 },
    { source: 'wildberries', status: 'timeout', error_code: 'timeout', retryable: true },
    { source: 'wildberries', status: 'parser_drift', error_code: 'html_instead_of_json' },
    { source: 'wildberries', status: 'unavailable', error_code: 'network_error' },
  ];
  for (const outcome of apiFailures) {
    const payload = { ...comparePayload, offers: [], cheapest: null, cheapest_comparable: null, source_outcomes: [outcome] };
    const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText({ mode: 'text', query: 'кроссовки' });
    assert.equal(result.offers.length, 0);
    assert.equal(result.cheapestComparable, null);
    assert.equal(result.sourceOutcomes[0]?.source, 'wildberries');
    assert.equal(result.sourceOutcomes[0]?.status, outcome.status);
    assert.equal(result.sourceOutcomes[0]?.errorCode, outcome.error_code);
    assert.equal(result.complete, false);
  }
});

test('normalizes product codes without inventing identifiers', () => {
  assert.equal(normalizeProductCode(' 123456789 '), '123456789');
  assert.equal(normalizeProductCode('ABC-123'), 'ABC-123');
  assert.equal(normalizeProductCode('12'), null);
  assert.equal(normalizeProductCode('код с пробелами внутри'), null); // non-ASCII letters are not a code
  assert.equal(normalizeProductCode(''), null);
  assert.equal(normalizeProductCode(123 as unknown), null);
  assert.equal(codeDigits('1 234 567'), '1234567');
});

test('resolves only allowlisted marketplace hosts, without any network access', () => {
  assert.equal(resolveMarketplaceUrl('https://www.wildberries.ru/catalog/777/detail.aspx')?.source, 'wildberries');
  assert.equal(resolveMarketplaceUrl('https://www.ozon.ru/product/x-1/')?.source, 'ozon');
  assert.equal(resolveMarketplaceUrl('https://market.yandex.ru/card/1')?.source, 'yandex_market');
  assert.equal(resolveMarketplaceUrl('http://www.ozon.ru/product/1/'), null);
  assert.equal(resolveMarketplaceUrl('https://wb.ru.evil.example/catalog/1'), null);
  assert.equal(resolveMarketplaceUrl('https://user:pass@www.ozon.ru/product/1/'), null);
  assert.equal(resolveMarketplaceUrl('https://example.com/product/1'), null);
  assert.equal(resolveMarketplaceUrl('not a url'), null);
  const err = unsupportedUrlError();
  assert.equal(err.status, 422);
  assert.equal(err.code, 'unsupported_marketplace_url');
});

test('classifies exact matches only from a matching product code, not upstream comparable ranking', () => {
  const offers = collectOffers(comparePayload);
  const classified = classifyOffers(offers, { code: '123456789' });
  const bySource = Object.fromEntries(classified.map((o) => [o.source, o]));
  assert.equal(bySource.ozon?.matchKind, 'exact');
  assert.equal(bySource.ozon?.matchConfidence, 'high');
  assert.equal(bySource.wildberries?.matchKind, 'unknown');
  assert.equal(bySource.dns?.matchKind, 'unknown');
  const noCode = classifyOffers([{ ...offers[0]!, comparable: true }], {});
  assert.equal(noCode[0]?.matchKind, 'unknown');
  assert.equal(noCode[0]?.matchConfidence, 'unknown');
  assert.match(noCode[0]?.matchReason ?? '', /ценового ранжирования/);
});

test('surfaces upstream image/rating/product fields, null when not reported', () => {
  const offers = collectOffers(comparePayload);
  const ozon = offers.find((o) => o.source === 'ozon');
  assert.equal(ozon?.imageUrl, 'https://cdn.example/a.jpg');
  assert.equal(ozon?.rating, 4.8);
  assert.equal(ozon?.ratingCount, 120);
  assert.equal(ozon?.article, '123456789');
  const wb = offers.find((o) => o.source === 'wildberries');
  assert.equal(wb?.imageUrl, null);
  assert.equal(wb?.rating, null);
});

test('normalizes multiple source-provided image URLs and upgrades only the verified Yandex CDN to HTTPS', () => {
  const [offer] = collectOffers({ offers: [{
    source: 'yandex_market',
    title: 'Телефон из теста',
    currency: 'rub',
    price_rub: 1000,
    in_stock: true,
    image_url: 'http://avatars.mds.yandex.net/get-mpic/example/main',
    images: [
      'https://avatars.mds.yandex.net/get-mpic/example/main',
      'https://avatars.mds.yandex.net/get-mpic/example/alt',
      'https://user:pass@avatars.mds.yandex.net/private.jpg',
      'http://unverified-cdn.example/photo.jpg',
      'javascript:alert(1)',
      '/relative/photo.jpg',
    ],
  }] });
  assert.equal(offer?.imageUrl, 'https://avatars.mds.yandex.net/get-mpic/example/main');
  assert.deepEqual(offer?.images, [
    'https://avatars.mds.yandex.net/get-mpic/example/main',
    'https://avatars.mds.yandex.net/get-mpic/example/alt',
  ]);
});

test('uses the first valid image-array entry when the primary image field is absent or invalid', () => {
  const [offer] = collectOffers({ offers: [{
    source: 'ozon',
    title: 'Товар с резервным фото',
    currency: 'rub',
    price_rub: 1000,
    image_url: 'http://unverified-cdn.example/no-tls.jpg',
    image_urls: ['javascript:alert(1)', 'https://cdn.example/first.webp', 'https://cdn.example/second.webp'],
  }] });
  assert.equal(offer?.imageUrl, 'https://cdn.example/first.webp');
  assert.deepEqual(offer?.images, ['https://cdn.example/first.webp', 'https://cdn.example/second.webp']);
});

test('validates vision images by magic bytes and size cap', () => {
  const ok = validateVisionImage(jpegBase64, 'image/jpeg');
  assert.equal(ok.mimeType, 'image/jpeg');
  assert.throws(() => validateVisionImage(pngBase64, 'image/jpeg'), VisionValidationError);
  assert.throws(() => validateVisionImage('', 'image/jpeg'), VisionValidationError);
  assert.throws(() => validateVisionImage(jpegBase64, 'image/gif'), VisionValidationError);
  const huge = Buffer.alloc(1_600_000, 0xff).toString('base64');
  assert.throws(() => validateVisionImage(huge, 'image/jpeg'), (e: unknown) => e instanceof VisionValidationError && e.code === 'image_too_large');
});

test('vision provider is absent without a key and parses strict JSON when present', async () => {
  assert.equal(createVisionProviderFromEnv({} as NodeJS.ProcessEnv), null);
  const recognized = parseVisionResponse({
    choices: [{ message: { content: JSON.stringify({ title: 'Наушники Sony WH-1000XM5', brand: 'Sony', model: 'WH-1000XM5', category: 'наушники', visibleText: 'Sony', confidence: 'high' }) } }],
  });
  assert.equal(recognized.title, 'Наушники Sony WH-1000XM5');
  assert.equal(recognized.confidence, 'high');
  assert.throws(() => parseVisionResponse({ choices: [{ message: { content: 'not json' } }] }), VisionUnavailableError);

  const provider = createVisionProviderFromEnv({ VISION_API_KEY: 'test-key' } as NodeJS.ProcessEnv, (async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ title: 'Кроссовки', brand: null, model: null, category: 'обувь', visibleText: null, confidence: 'medium' }) } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch);
  assert.ok(provider);
  const described = await provider.describe({ base64: jpegBase64, mimeType: 'image/jpeg' });
  assert.equal(described.category, 'обувь');
});

test('text pipeline preserves legacy intent fields and adds mode', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'iPhone 15 128 до 60 000 рублей' });
  assert.equal(result.mode, 'text');
  assert.equal(result.intent?.maxPriceRub, 60_000);
  assert.equal(result.cheapestComparable?.source, 'wildberries');
  assert.equal(result.cheapestComparable?.comparable, true);
  assert.equal(result.cheapestComparable?.matchKind, 'unknown');
  assert.equal(result.complete, false);
  assert.equal(result.sourceOutcomes.length, 3);
  assert.equal(result.sourceOutcomes[2]?.requiresUserAction, true);
  assert.equal(result.sourceOutcomes[2]?.retryableNow, false);
  assert.equal(result.offers.find((offer) => offer.source === 'wildberries')?.observedAt, '2026-12-22T10:00:01Z');
  assert.equal(result.totalOffers, 2, 'phone cases are filtered from the smartphone category result count');
  assert.equal(result.sourcesQueried.length, 3);
  assert.equal(result.sourcesOk.length, 2);
  assert.equal(result.priceSpreadRub, null, 'an upstream comparable ranking does not prove two exact product identities');
  assert.equal(result.serverVersion, '3.1.1');
  assert.equal(caller.calls.find((call) => call.name === 'compare_prices')?.args.in_stock_only, true);
});

test('search pipeline excludes false and unknown stock from returned offers and winner fields', async () => {
  const payload = { ...comparePayload,
    offers: [
      { source: 'unknown-store', title: 'No stock field', currency: 'rub', price_rub: 100 },
      { source: 'out-store', title: 'Unavailable', currency: 'rub', price_rub: 90, in_stock: false },
    ],
    cheapest: { source: 'unknown-store', title: 'No stock field', currency: 'rub', price_rub: 100 },
    cheapest_comparable: { source: 'unknown-store', title: 'No stock field', currency: 'rub', price_rub: 100 },
  };
  const pipeline = new SearchPipeline(fakeCaller(() => payload), null);
  const result = await pipeline.executeText({ mode: 'text', query: 'товар' });
  assert.deepEqual(result.offers, []);
  assert.equal(result.cheapest, null);
  assert.equal(result.cheapestComparable, null);
});

test('typed query understanding corrects only a high-confidence contextual typo and preserves the text API shape', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'Найди Samsung гелекси S25 до 60 тыс' });
  assert.equal(caller.calls.find((call) => call.name === 'compare_prices')?.args.query, 'Samsung Galaxy S25');
  assert.deepEqual(result.intent, { maxPriceRub: 60_000, preferredBrands: ['Samsung'] });
  assert.equal(result.query, 'Найди Samsung гелекси S25 до 60 тыс');
});

test('text search promotes explicit model and configuration evidence without claiming an exact identity', async () => {
  const payload = {
    query: 'Samsung Galaxy S24 256GB',
    offers: [
      { source: 'store', title: 'Samsung Galaxy S24 FE 256GB', currency: 'rub', price_rub: 10000, url: 'https://shop.example/wrong', in_stock: true },
      { source: 'store', title: 'Samsung Galaxy S24 256GB', currency: 'rub', price_rub: 20000, url: 'https://shop.example/right', in_stock: true },
    ],
    cheapest: { source: 'store', title: 'Samsung Galaxy S24 FE 256GB', currency: 'rub', price_rub: 10000, in_stock: true },
    cheapest_comparable: null,
    source_outcomes: [{ source: 'store', status: 'ok', offers_returned: 2 }],
    sources_queried: ['store'],
    sources_ok: ['store'],
    complete: true,
    total_offers: 2,
    warnings: [],
  };
  const caller = fakeCaller(() => payload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'Samsung Galaxy S24 256GB' });
  assert.equal(result.offers[0]?.title, 'Samsung Galaxy S24 256GB');
  assert.ok(result.offers.every((offer) => offer.matchKind === 'unknown'), 'lexical evidence must not be upgraded to exact identity');
  assert.equal(caller.calls.find((call) => call.name === 'compare_prices')?.args.query, 'Samsung Galaxy S24 256GB');
});

test('rejects malformed MCP success payload instead of converting it to a successful empty search', async () => {
  const pipeline = new SearchPipeline(fakeCaller(() => ({ text: 'not json' })), null);
  await assert.rejects(
    pipeline.executeText({ mode: 'text', query: 'наушники' }),
    (error: unknown) => error instanceof SearchPipelineError && error.status === 502 && error.code === 'invalid_mcp_response',
  );
});

test('SKU winner fields must come from in-stock listings returned for the code', async () => {
  const listed = { source: 'store', product_id: '123456789', title: 'Товар с запрошенным артикулом', currency: 'rub', price_rub: 200, url: 'https://store.example/item/123456789', in_stock: true };
  const unlisted = { source: 'other-store', product_id: '987654321', title: 'Посторонняя дешёвая карточка', currency: 'rub', price_rub: 1, url: 'https://other.example/item/987654321', in_stock: true };
  const payload = { ...comparePayload, offers: [listed], cheapest: unlisted, cheapest_comparable: unlisted };
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeCode({ mode: 'sku', code: '123456789' });
  assert.deepEqual(result.offers.map((offer) => offer.title), [listed.title]);
  assert.equal(result.cheapest?.title, listed.title);
  assert.equal(result.cheapestComparable, null);
});

test('price spread uses only exact SKU-identified offers and excludes other models', async () => {
  const exactA = { source: 'store-a', product_id: '123456789', title: 'Model One 128GB', price_rub: 20_000, currency: 'rub', in_stock: true, url: 'https://a.example/item/123456789' };
  const exactB = { source: 'store-b', product_id: '123456789', title: 'Model One 128 GB', price_rub: 21_000, currency: 'rub', in_stock: true, url: 'https://b.example/item/123456789' };
  const differentModel = { source: 'store-c', product_id: '987654321', title: 'Model Two 128GB', price_rub: 100, currency: 'rub', in_stock: true, url: 'https://c.example/item/987654321' };
  const payload = {
    ...comparePayload, offers: [exactA, exactB, differentModel],
    cheapest: differentModel, cheapest_comparable: exactA,
  };
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeCode({ mode: 'sku', code: '123456789' });
  assert.equal(result.priceSpreadRub, 1_000, 'the cheap other-model listing must not widen the exact-model spread');
  assert.equal(result.offers.filter((offer) => offer.matchKind === 'exact').length, 2);
});

test('code pipeline classifies by code and routes storeHint to sources', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeCode({ mode: 'sku', code: '123456789', storeHint: 'ozon' });
  assert.equal(result.mode, 'sku');
  assert.deepEqual(caller.calls.find((call) => call.name === 'compare_prices')?.args.sources, ['ozon']);
  assert.equal(result.offers.find((o) => o.source === 'ozon')?.matchKind, 'exact');
  assert.equal(result.offers.find((o) => o.source === 'dns')?.matchKind, 'unknown');
});

test('link pipeline maps source card, comparable set and savings', async () => {
  const urlPayload = {
    source_url: 'https://www.ozon.ru/product/iphone-15-123456789/',
    resolved_source: 'ozon',
    card_tool: 'ozon_card',
    canonical_query: 'iPhone 15 128GB',
    source_title: 'iPhone 15 128GB черный',
    source_price_rub: 54_990,
    source_currency: 'rub',
    source_price_native: 54_990,
    source_price_kind: 'regular',
    source_in_stock: true,
    best_alternative: { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
    cheaper_comparable_offers: [{ source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true }],
    savings_rub: 2000,
    savings_pct: 3.64,
    warnings: [],
    comparison: {
      complete: true,
      total_offers: 2,
      sources_queried: ['wildberries', 'dns'],
      sources_ok: ['wildberries', 'dns'],
      server_version: '3.1.1',
      offers: [
        { source: 'wildberries', product_id: '777', title: 'Смартфон Apple iPhone 15 128 ГБ', currency: 'rub', price_rub: 52_990, url: 'https://www.wildberries.ru/catalog/777/detail.aspx', in_stock: true },
        { source: 'dns', title: 'Референсный iPhone 15', currency: 'rub', price_rub: 56_990, url: 'https://www.dns-shop.ru/product/2/', in_stock: true },
      ],
      source_outcomes: [{ source: 'wildberries', status: 'ok', offers_returned: 1, observed_at: '2026-12-22T10:00:00Z' }],
      warnings: [],
    },
  };
  const caller = fakeCaller(() => urlPayload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeLink({ mode: 'link', url: 'https://www.ozon.ru/product/iphone-15-123456789/' });
  assert.equal(result.mode, 'link');
  assert.equal(caller.calls[0]?.name, 'compare_from_url');
  assert.equal(result.sourceCard?.source, 'ozon');
  assert.equal(result.sourceCard?.priceRub, 54_990);
  assert.equal(result.sourceCard?.priceNative, 54_990);
  assert.equal(result.sourceCard?.currency, 'rub');
  assert.equal(result.sourceCard?.observedAt, null);
  assert.equal(result.totalOffers, 2);
  assert.equal(result.savingsRub, 2000);
  assert.equal(result.cheapestComparable?.source, 'wildberries');
  assert.equal(result.offers.find((o) => o.source === 'wildberries')?.matchKind, 'unknown');
  assert.equal(result.offers.find((o) => o.source === 'wildberries')?.comparable, true);
  assert.equal(result.offers.some((offer) => offer.title.includes('Чехол')), false, 'the phone case is not a smartphone alternative');

  const accessory = { source: 'wildberries', title: 'Чехол для iPhone 15', currency: 'rub', price_rub: 100, url: 'https://www.wildberries.ru/catalog/case/detail.aspx', in_stock: true };
  const accessoryOnly = {
    ...urlPayload,
    best_alternative: accessory,
    cheaper_comparable_offers: [accessory],
    savings_rub: 54_890,
    comparison: { ...urlPayload.comparison, offers: [accessory] },
  };
  const accessoryResult = await new SearchPipeline(fakeCaller(() => accessoryOnly), null).executeLink({ mode: 'link', url: 'https://www.ozon.ru/product/iphone-15-123456789/' });
  assert.equal(accessoryResult.offers.length, 0);
  assert.equal(accessoryResult.cheapest, null);
  assert.equal(accessoryResult.cheapestComparable, null);
  assert.equal(accessoryResult.savingsRub, null);
  await assert.rejects(
    pipeline.executeLink({ mode: 'link', url: 'https://example.com/item/1' }),
    (e: unknown) => e instanceof SearchPipelineError && e.code === 'unsupported_marketplace_url',
  );
});

test('photo pipeline fails fast without a vision provider and succeeds with one', async () => {
  const caller = fakeCaller(() => comparePayload);
  const noVision = new SearchPipeline(caller, null);
  await assert.rejects(
    noVision.executePhoto({ mode: 'photo', imageBase64: jpegBase64, imageMimeType: 'image/jpeg' }),
    (e: unknown) => e instanceof SearchPipelineError && e.status === 503 && e.code === 'vision_not_configured',
  );

  const stages: string[] = [];
  const vision = {
    async describe() {
      return { title: 'iPhone 15 128GB', brand: 'Apple', model: 'iPhone 15', category: 'смартфоны', visibleText: null, confidence: 'high' as const };
    },
  };
  const pipeline = new SearchPipeline(caller, vision);
  const result = await pipeline.executePhoto(
    { mode: 'photo', imageBase64: jpegBase64, imageMimeType: 'image/jpeg' },
    undefined,
    (stage) => stages.push(stage),
  );
  assert.equal(result.mode, 'photo');
  assert.equal(result.recognizedProduct?.title, 'iPhone 15 128GB');
  assert.equal(result.offers.some((offer) => offer.title.includes('Чехол')), false);
  assert.equal(result.cheapest?.title.includes('Чехол'), false);
  assert.deepEqual(stages, ['identifying', 'comparing']);
  assert.match(String(caller.calls.at(-1)?.args.query), /Apple/);
});

test('passes strict currency provenance from MCP structuredContent through every offer response slot', async () => {
  // MCP CallToolResult.structuredContent-shaped payload with snake_case fields,
  // as emitted by the upstream CompareResponse model.
  const caller = fakeCaller(() => ({
    query: 'sample', complete: true, warnings: [], source_outcomes: [],
    offers: [
      { source: 'store-a', title: 'Explicit', currency: 'rub', currency_explicit: true, price_rub: 100, in_stock: true },
      { source: 'store-b', title: 'Defaulted', currency: 'rub', currency_explicit: false, price_rub: 200, in_stock: true },
      { source: 'store-c', title: 'Legacy', currency: 'rub', price_rub: 300, in_stock: true },
      { source: 'store-d', title: 'Malformed', currency: 'rub', currency_explicit: 'true', price_rub: 400, in_stock: true },
    ],
    cheapest: { source: 'store-a', title: 'Explicit', currency: 'rub', currency_explicit: true, price_rub: 100, in_stock: true },
    cheapest_comparable: { source: 'store-b', title: 'Defaulted', currency: 'rub', currency_explicit: false, price_rub: 200, in_stock: true },
  }));
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'sample' });
  assert.deepEqual(Object.fromEntries(result.offers.map((offer) => [offer.title, offer.currencyExplicit])), { Explicit: true, Defaulted: false, Legacy: null, Malformed: null });
  assert.equal(result.cheapest?.currencyExplicit, true);
  assert.equal(result.cheapestComparable?.currencyExplicit, false);
  const defaulted = result.offers.find((offer) => offer.title === 'Defaulted');
  assert.equal(defaulted?.currency, 'rub');
  assert.equal(defaulted?.priceRub, 200);
});

test('MCP client closes a failed session and reconnects on the next call', async () => {
  const names = ['MCP_URL', 'MCP_HTTP_AUTH_TOKEN', 'MCP_HTTP_TENANT_ID'] as const;
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  process.env.MCP_URL = 'http://127.0.0.1:8000/mcp';
  process.env.MCP_HTTP_AUTH_TOKEN = 'unit-test-token';
  process.env.MCP_HTTP_TENANT_ID = 'unit-test-tenant';
  let created = 0;
  let firstClosed = 0;
  let firstTransportClosed = 0;
  const clientFactory = () => {
    created += 1;
    if (created === 1) return {
      connect: async () => undefined,
      callTool: async () => { throw new Error('connection dropped'); },
      close: async () => { firstClosed += 1; },
      listTools: async () => ({ tools: [] }),
    } as never;
    return {
      connect: async () => undefined,
      callTool: async () => ({ structuredContent: { offers: [{ source: 'store-a', title: 'Fixture', currency: 'rub', currency_explicit: true }], source_outcomes: [], complete: true, warnings: [] } }),
      close: async () => undefined,
      listTools: async () => ({ tools: [{ name: 'compare_prices' }] }),
    } as never;
  };
  const transportFactory = () => ({ close: async () => { if (created === 1) firstTransportClosed += 1; } }) as never;
  try {
    const { MarketplaceClient } = await import('../src/mcp.ts');
    const client = new MarketplaceClient(clientFactory, transportFactory);
    await assert.rejects(client.callTool('compare_prices', {}), /connection dropped/);
    assert.equal(firstClosed, 1);
    assert.equal(firstTransportClosed, 1);
    const result = await client.callTool('compare_prices', {});
    assert.deepEqual(result, { offers: [{ source: 'store-a', title: 'Fixture', currency: 'rub', currency_explicit: true }], source_outcomes: [], complete: true, warnings: [] });
    assert.equal(created, 2);
    await client.close();
  } finally {
    for (const name of names) {
      const value = previous[name];
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('pipeline reports mcp_not_configured when the caller is not configured', async () => {
  const caller = fakeCaller(() => comparePayload, false);
  const pipeline = new SearchPipeline(caller, null);
  await assert.rejects(
    pipeline.executeText({ mode: 'text', query: 'наушники' }),
    (e: unknown) => e instanceof SearchPipelineError && e.status === 503 && e.code === 'mcp_not_configured',
  );
  assert.throws(() => pipeline.assertRunnable('text'), SearchPipelineError);
});

test('job store runs, completes, fails and cancels with honest views', async () => {
  const store = new JobStore({ ttlMs: 60_000, maxJobs: 10 });
  const job = store.create('photo');
  assert.equal(job.status, 'queued');
  runSearchJob(store, job.id, async (_signal, setStage) => {
    setStage('comparing');
    return { mode: 'photo', query: 'x', offers: [], cheapestComparable: null, sourceOutcomes: [], complete: true, totalOffers: 0, warnings: [], checkedAt: new Date().toISOString() };
  });
  await new Promise((r) => setTimeout(r, 20));
  const done = store.get(job.id);
  assert.equal(done?.status, 'succeeded');
  assert.equal(done?.stage, 'done');
  assert.equal(done?.result?.mode, 'photo');

  const failing = store.create('text');
  runSearchJob(store, failing.id, async () => { throw new SearchPipelineError(503, 'mcp_not_configured', 'не настроен'); });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(store.get(failing.id)?.status, 'failed');
  assert.equal(store.get(failing.id)?.error?.code, 'mcp_not_configured');

  const cancellable = store.create('link');
  runSearchJob(store, cancellable.id, (signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  assert.equal(store.cancel(cancellable.id), true);
  assert.equal(store.get(cancellable.id)?.status, 'cancelled');
  assert.equal(store.get('missing-id'), null);
});

// --- Stage 4 regressions (integration findings, live stub harness) ---

test('canonicalizes trailing-dot hosts in resolved marketplace URLs', () => {
  const resolved = resolveMarketplaceUrl('https://www.ozon.ru./product/x-1/');
  assert.equal(resolved?.source, 'ozon');
  assert.ok(resolved);
  assert.equal(new URL(resolved.url).hostname, 'www.ozon.ru');
  assert.ok(!resolved.url.includes('ozon.ru./'), `trailing dot leaked upstream: ${resolved.url}`);
});

test('code-mode reason does not claim a present article is missing', () => {
  const offers = collectOffers(comparePayload);
  const classified = classifyOffers(offers, { code: '999999999' });
  assert.ok(classified.length > 0);
  for (const offer of classified) {
    assert.equal(offer.matchKind, 'unknown');
    assert.ok(offer.matchReason && offer.matchReason.includes('не совпал'), `unexpected reason: ${offer.matchReason}`);
    assert.ok(!(offer.matchReason ?? '').includes('не указан'), `misleading reason: ${offer.matchReason}`);
  }
});

// --- Stage 5.1: Cyrillic integrity, outcomes normalization, complete semantics ---

test('passes Cyrillic queries to upstream intact (no encoding corruption)', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const q = 'беспроводные наушники';
  const result = await pipeline.executeText({ mode: 'text', query: q });
  const textCall = caller.calls.find((call) => call.name === 'compare_prices');
  assert.equal(textCall?.args.query, q);
  assert.equal(result.query, q);
  assert.ok(!String(textCall?.args.query).includes('?'));
});

test('truncates overlong Cyrillic queries without mojibake', async () => {
  const caller = fakeCaller(() => comparePayload);
  const pipeline = new SearchPipeline(caller, null);
  const long = 'наушники '.repeat(40).trim(); // 359 chars
  await pipeline.executeText({ mode: 'text', query: long });
  const sent = String(caller.calls.find((call) => call.name === 'compare_prices')?.args.query ?? '');
  assert.ok(sent.length <= 200 && sent.length > 150, `unexpected sent length ${sent.length}`);
  assert.ok(sent.startsWith('наушники'));
  assert.ok(!sent.includes('?'));
});

test('normalizes source outcomes, preserves partial results, and downgrades inconsistent complete', async () => {
  const payload = {
    query: 'наушники',
    complete: true, // upstream claims finished coverage...
    offers: [
      { source: 'yandex_market', title: 'Наушники X', price_rub: 3990, url: 'https://market.yandex.ru/p/1', currency: 'rub', in_stock: true },
    ],
    cheapest_comparable: { source: 'yandex_market', title: 'Наушники X', price_rub: 3990, url: 'https://market.yandex.ru/p/1', currency: 'rub', in_stock: true },
    source_outcomes: [
      // ...but three of four sources actually failed (WB edge 403 like production):
      { source: 'wildberries', status: 'BLOCKED', error_code: 'http_403', message: 'HTTP 403 from edge', elapsed_ms: 812, offers_returned: 0 },
      { source: 'yandex_market', status: 'ok', offersReturned: 1, elapsedMs: 900 },
      { source: 'dns', status: 'unavailable', error: { code: 'cdp_unavailable', message: 'Chrome/CDP is not reachable' } },
      { source: 'ozon', status: 'timeout', retry_after_s: 30 },
      { no_source: true }, // sourceless junk must be dropped, not crash
    ],
    warnings: [],
  };
  const caller = fakeCaller(() => payload);
  const pipeline = new SearchPipeline(caller, null);
  const result = await pipeline.executeText({ mode: 'text', query: 'наушники' });
  assert.equal(result.offers.length, 1, 'partial results survive failed sources');
  assert.equal(result.complete, false, 'inconsistent upstream complete:true must be downgraded');
  assert.equal(result.sourceOutcomes.length, 4);
  const wb = result.sourceOutcomes.find((o) => o.source === 'wildberries');
  assert.equal(wb?.status, 'blocked'); // vocabulary preserved, lowercased
  assert.equal(wb?.elapsedMs, 812);
  assert.equal(wb?.offersReturned, 0);
  assert.equal(wb?.errorCode, 'http_403');
  const dns = result.sourceOutcomes.find((o) => o.source === 'dns');
  assert.equal(dns?.status, 'unavailable');
  assert.equal(dns?.errorCode, 'cdp_unavailable');
  assert.match(dns?.errorMessage ?? '', /Chrome/);
  const ozon = result.sourceOutcomes.find((o) => o.source === 'ozon');
  assert.equal(ozon?.status, 'timeout');
  assert.equal(ozon?.retryAfterS, 30);
  const yandex = result.sourceOutcomes.find((o) => o.source === 'yandex_market');
  assert.equal(yandex?.status, 'ok');
  assert.equal(yandex?.offersReturned, 1);
});

test('complete is true only when upstream flag and every outcome agree', async () => {
  const allOk = { query: 'наушники', complete: true, offers: [], source_outcomes: [{ source: 'wildberries', status: 'ok' }], warnings: [] };
  const p1 = new SearchPipeline(fakeCaller(() => allOk), null);
  const r1 = await p1.executeText({ mode: 'text', query: 'наушники' });
  assert.equal(r1.complete, true);
  assert.equal(r1.offers.length, 0, 'legit empty result stays empty, not an error');

  const upstreamFalse = { ...allOk, complete: false };
  const p2 = new SearchPipeline(fakeCaller(() => upstreamFalse), null);
  const r2 = await p2.executeText({ mode: 'text', query: 'наушники' });
  assert.equal(r2.complete, false, 'upstream false is respected even when outcomes are ok');
});

test('concurrency gate bounds parallel MCP calls and fails fast when saturated (Stage 6)', async () => {
  const gate = new ConcurrencyGate(2);
  const release1 = await gate.acquire(10);
  const release2 = await gate.acquire(10);
  assert.equal(gate.activeCount, 2);
  await assert.rejects(gate.acquire(30), (error: unknown) => error instanceof McpBusyError);
  assert.equal(gate.waitingCount, 0, 'timed-out waiter is removed from the queue');
  release1();
  assert.equal(gate.activeCount, 1);
  const release3 = await gate.acquire(10);
  assert.equal(gate.activeCount, 2);
  release2();
  release3();
  release3(); // idempotent
  assert.equal(gate.activeCount, 0);
});

test('concurrency gate caps queued callers instead of accumulating unbounded waiters (Stage 6)', async () => {
  const gate = new ConcurrencyGate(1, 1);
  const release = await gate.acquire(10);
  const queued = gate.acquire(5_000);
  await assert.rejects(gate.acquire(5_000), (error: unknown) => error instanceof McpBusyError);
  assert.equal(gate.waitingCount, 1);
  release();
  const releaseQueued = await queued;
  releaseQueued();
  assert.equal(gate.activeCount, 0);
});

test('concurrency gate rejects queued waiters on abort (Stage 6)', async () => {
  const gate = new ConcurrencyGate(1);
  const release = await gate.acquire(10);
  const controller = new AbortController();
  const waiting = gate.acquire(5_000, controller.signal);
  controller.abort();
  await assert.rejects(waiting, (error: unknown) => (error as Error).name === 'AbortError');
  assert.equal(gate.waitingCount, 0);
  release();
  assert.equal(gate.activeCount, 0);
});

test('pipeline forwards the job abort signal to the MCP caller (Stage 6)', async () => {
  const controller = new AbortController();
  let seenSignal: AbortSignal | undefined;
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool(_name: string, _args: Record<string, unknown>, _timeoutMs?: number, signal?: AbortSignal) {
      seenSignal = signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      });
    },
  };
  const pipeline = new SearchPipeline(caller, null);
  const running = pipeline.executeText({ mode: 'text', query: 'наушники' }, controller.signal);
  controller.abort();
  await assert.rejects(running, (error: unknown) => {
    assert.ok(!(error instanceof SearchPipelineError), 'abort must propagate, not be masked as 502');
    return true;
  });
  assert.equal(seenSignal, controller.signal);
});

test('pipeline maps MCP saturation to an honest 503 search_busy (Stage 6)', async () => {
  const caller: MarketplaceCaller = {
    configured: true,
    async callTool() { throw new McpBusyError(); },
  };
  const pipeline = new SearchPipeline(caller, null);
  await assert.rejects(pipeline.executeText({ mode: 'text', query: 'наушники' }), (error: unknown) => {
    assert.ok(error instanceof SearchPipelineError);
    assert.equal((error as SearchPipelineError).status, 503);
    assert.equal((error as SearchPipelineError).code, 'search_busy');
    return true;
  });
});

test('non-https or credentialed offer URLs never leave the API (Stage 6)', () => {
  const offers = collectOffers({
    offers: [
      { source: 'a', title: 'http link', price_rub: 100, url: 'http://shop.example/item' },
      { source: 'b', title: 'script link', price_rub: 100, url: 'javascript:alert(1)' },
      { source: 'c', title: 'credentialed', price_rub: 100, url: 'https://user:pass@shop.example/item' },
      { source: 'd', title: 'good link', price_rub: 100, url: 'https://shop.example/item' },
    ],
  });
  assert.deepEqual(offers.map((o) => o.url), [null, null, null, 'https://shop.example/item']);
});

test('upstream query cap never splits a surrogate pair (Stage 6)', () => {
  const query = `${'а'.repeat(199)}😀б`;
  const capped = capUpstreamQuery(query);
  assert.equal([...capped].length, 200);
  assert.ok(capped.isWellFormed(), 'no lone surrogates in the capped query');
});

test('job store evicts finished jobs before running ones at capacity (Stage 6)', async () => {
  const store = new JobStore({ maxJobs: 2, ttlMs: 60_000 });
  const running = store.create('text');
  const finished = store.create('text');
  const signal = store.begin(running.id);
  assert.ok(signal);
  store.succeed(finished.id, { mode: 'text', query: 'x', offers: [], cheapestComparable: null, sourceOutcomes: [], complete: true, totalOffers: 0, warnings: [], checkedAt: new Date().toISOString() });
  const third = store.create('text'); // prune: size 2 >= maxJobs 2 -> evict finished, keep running
  assert.ok(store.get(running.id), 'running job survives eviction');
  assert.equal(store.get(finished.id), null, 'oldest finished job is evicted first');
  assert.ok(store.get(third.id));
});

test('text relevance keeps headphone listings and excludes headphone accessories and adjacent audio products', async () => {
  const offers = [
    { source: 'shop', title: 'Наушники Sony WH-1000XM5 беспроводные', price_rub: 29990, currency: 'rub', in_stock: true, url: 'https://shop.example/headphones/1' },
    { source: 'shop', title: 'JBL Tune 770NC Bluetooth headphones', price_rub: 8990, currency: 'rub', in_stock: true, url: 'https://shop.example/headphones/2' },
    { source: 'shop', title: 'Apple AirPods Pro 2', price_rub: 18990, currency: 'rub', in_stock: true, url: 'https://shop.example/headphones/3' },
    { source: 'shop', title: 'Bose QuietComfort Ultra Headphones', price_rub: 32990, currency: 'rub', in_stock: true, url: 'https://shop.example/headphones/4' },
    { source: 'shop', title: 'Амбушюры для Sony WH-1000XM5', price_rub: 990, currency: 'rub', in_stock: true, url: 'https://shop.example/accessories/1' },
    { source: 'shop', title: 'Чехол для наушников JBL Tune', price_rub: 490, currency: 'rub', in_stock: true, url: 'https://shop.example/accessories/2' },
    { source: 'shop', title: 'Зарядный кейс для AirPods Pro', price_rub: 2990, currency: 'rub', in_stock: true, url: 'https://shop.example/accessories/3' },
    { source: 'shop', title: 'Bluetooth колонка JBL Charge', price_rub: 6990, currency: 'rub', in_stock: true, url: 'https://shop.example/audio/1' },
    { source: 'shop', title: 'Микрофон для стриминга', price_rub: 4990, currency: 'rub', in_stock: true, url: 'https://shop.example/audio/2' },
  ];
  const payload = {
    ...comparePayload,
    offers,
    cheapest: offers[4],
    cheapest_comparable: offers[4],
    total_offers: offers.length,
    source_outcomes: [{ source: 'shop', status: 'ok', offers_returned: offers.length }],
    sources_queried: ['shop'],
    sources_ok: ['shop'],
    complete: true,
  };
  const result = await new SearchPipeline(fakeCaller(() => payload), null).executeText({ mode: 'text', query: 'наушники' });
  assert.deepEqual(result.offers.map((offer) => offer.title), offers.slice(0, 4).map((offer) => offer.title));
  assert.equal(result.cheapest?.title, 'JBL Tune 770NC Bluetooth headphones', 'cheapest is selected only from relevant retained headphone listings');
  assert.equal(result.cheapestComparable, null, 'an ear-pad offer cannot become the comparable winner');
  assert.equal(result.totalOffers, 4);
});

test('offer normalization extracts safe nested product images across marketplace payload shapes', () => {
  const [offer] = collectOffers({
    offers: [{
      source: 'ozon',
      title: 'Наушники Sony WH-1000XM5',
      price_rub: 29990,
      currency: 'rub',
      in_stock: true,
      image_url: '',
      tileImage: { items: [{ type: 'image', image: { link: 'https://cdn.ozon.ru/photo/main.webp' } }] },
      images: [
        { url: 'https://cdn.ozon.ru/photo/second.webp' },
        { src: 'https://cdn.ozon.ru/photo/third.webp' },
        { href: 'https://cdn.ozon.ru/photo/main.webp' },
      ],
      seller_page: 'https://shop.example/seller',
      description: 'Дополнительная информация https://shop.example/not-a-photo',
    }],
  });
  assert.equal(offer?.imageUrl, 'https://cdn.ozon.ru/photo/main.webp');
  assert.deepEqual(offer?.images, [
    'https://cdn.ozon.ru/photo/main.webp',
    'https://cdn.ozon.ru/photo/second.webp',
    'https://cdn.ozon.ru/photo/third.webp',
  ]);
});

test('image normalization upgrades only the verified Yandex image CDN and rejects unsafe or video URLs', () => {
  const [offer] = collectOffers({
    offers: [{
      source: 'yandex_market',
      title: 'Кофемашина',
      image: { url: 'http://avatars.mds.yandex.net/get-mpic/123/orig' },
      pictures: [{ original: '//avatars.mds.yandex.net/get-mpic/456/orig' }],
      thumbnail: 'http://untrusted.example/photo.jpg',
      gallery: ['https://cdn.example/video.mp4'],
    }],
  });
  assert.equal(offer?.imageUrl, 'https://avatars.mds.yandex.net/get-mpic/123/orig');
  assert.deepEqual(offer?.images, ['https://avatars.mds.yandex.net/get-mpic/123/orig', 'https://avatars.mds.yandex.net/get-mpic/456/orig']);
});

test('marketplace card enrichment recovers real Avito listing photos and Nix product images', async () => {
  const offers = [
    { source: 'avito', product_id: '1234567890', title: 'Наушники Sony WH-1000XM5', price_rub: 18000, currency: 'rub', in_stock: true, url: 'https://www.avito.ru/moskva/audio/sony_1234567890' },
    { source: 'nix', product_id: '98765', title: 'Наушники Sony WH-1000XM5', price_rub: 19000, currency: 'rub', in_stock: true, url: 'https://www.nix.ru/autocatalog/headphones/98765.html' },
  ];
  const payload = {
    ...comparePayload,
    offers,
    cheapest: offers[0],
    cheapest_comparable: null,
    total_offers: offers.length,
    sources_queried: ['avito', 'nix'],
    sources_ok: ['avito', 'nix'],
    source_outcomes: [
      { source: 'avito', status: 'ok', offers_returned: 1 },
      { source: 'nix', status: 'ok', offers_returned: 1 },
    ],
    complete: true,
  };
  const caller = fakeCaller((name) => {
    if (name === 'compare_prices') return payload;
    if (name === 'avito_card') return { availability: 'active', photos: [{ url: 'https://90.img.avito.st/image/123.webp', delivered: true }] };
    if (name === 'nix_card') return { in_stock: true, image: 'https://www.nix.ru/images/products/98765.webp' };
    return {};
  });
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники Sony WH-1000XM5' });
  assert.equal(result.offers.find((offer) => offer.source === 'avito')?.imageUrl, 'https://90.img.avito.st/image/123.webp');
  assert.equal(result.offers.find((offer) => offer.source === 'nix')?.imageUrl, 'https://www.nix.ru/images/products/98765.webp');
  assert.equal(result.offers.find((offer) => offer.source === 'avito')?.inStock, true, 'active Avito listings pass the stock guard only after the card confirms availability');
  assert.equal(result.offers.find((offer) => offer.source === 'nix')?.inStock, true, 'Nix card availability fills the missing search-tile stock field');
  assert.ok(caller.calls.some((call) => call.name === 'avito_card' && call.args.photos === 1));
  assert.ok(caller.calls.some((call) => call.name === 'nix_card'));
});

test('generic image extraction supports camelCase and nested source-specific media fields without scraping seller links', () => {
  assert.deepEqual(collectImageUrls({
    primaryImageUrl: 'https://cdn.shop.example/item/main.webp',
    productPhoto: { originalSrc: 'https://cdn.shop.example/item/second.webp' },
    sellerAvatar: 'https://cdn.shop.example/seller/avatar.webp',
    shopLogo: 'https://cdn.shop.example/seller/logo.webp',
    productPage: 'https://shop.example/item/123',
  }), [
    'https://cdn.shop.example/item/main.webp',
    'https://cdn.shop.example/item/second.webp',
  ]);
});

test('image URL extraction skips non-empty placeholders and keeps later product images', () => {
  assert.deepEqual(collectImageUrls({
    images: [
      { url: 'https://cdn.shop.example/images/blank.gif' },
      { url: 'https://cdn.shop.example/images/placeholder.webp' },
      { url: 'https://cdn.shop.example/images/no-image.png' },
      { url: 'https://cdn.shop.example/images/spacer.gif' },
      { url: 'https://cdn.shop.example/products/main.webp' },
      { url: 'https://cdn.shop.example/products/transparent-bottle.jpg' },
    ],
  }), [
    'https://cdn.shop.example/products/main.webp',
    'https://cdn.shop.example/products/transparent-bottle.jpg',
  ]);
});

test('reserved Avito listings are not treated as purchasable after card enrichment', async () => {
  const offer = { source: 'avito', product_id: '1234567890', title: 'Наушники Sony WH-1000XM5', price_rub: 18000, currency: 'rub', in_stock: null, url: 'https://www.avito.ru/moskva/audio/sony_1234567890' };
  const payload = {
    ...comparePayload,
    offers: [offer],
    cheapest: offer,
    cheapest_comparable: null,
    total_offers: 1,
    sources_queried: ['avito'],
    sources_ok: ['avito'],
    source_outcomes: [{ source: 'avito', status: 'ok', offers_returned: 1 }],
    complete: true,
  };
  const caller = fakeCaller((name) => {
    if (name === 'compare_prices') return payload;
    if (name === 'avito_card') return { availability: 'reserved', photos: [{ url: 'https://90.img.avito.st/image/123.webp' }] };
    return {};
  });
  const result = await new SearchPipeline(caller, null).executeText({ mode: 'text', query: 'наушники Sony WH-1000XM5' });
  assert.equal(result.offers.some((item) => item.source === 'avito'), false);
  assert.equal(result.acceptedOffers, 0);
});
