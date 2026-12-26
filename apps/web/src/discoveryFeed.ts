import type { Offer, SearchHistoryItem } from './types';

export const MAX_DISCOVERY_QUERIES = 40;

const DEFAULT_DISCOVERY_QUERIES = [
  'смартфоны', 'беспроводные наушники', 'кроссовки', 'пылесосы', 'кофемашины',
  'ноутбуки', 'мониторы', 'умные часы', 'планшеты', 'телевизоры',
  'портативные колонки', 'игровые клавиатуры', 'игровые мыши', 'роутеры',
  'электронные книги', 'холодильники', 'стиральные машины', 'посудомоечные машины',
  'микроволновые печи', 'блендеры', 'фены', 'куртки', 'джинсы',
  'спортивная одежда', 'сумки', 'рюкзаки', 'товары для дома',
];

const CATEGORY_RULES: Array<{ pattern: RegExp; query: string }> = [
  { pattern: /науш|headphone|earbud|sony|jbl|marshall/iu, query: 'наушники' },
  { pattern: /кроссов|sneaker|nike|adidas/iu, query: 'кроссовки' },
  { pattern: /смартфон|телефон|iphone|galaxy|pixel/iu, query: 'смартфоны' },
  { pattern: /ноутбук|laptop|macbook/iu, query: 'ноутбуки' },
  { pattern: /пылесос|vacuum/iu, query: 'пылесосы' },
  { pattern: /кофемаш|coffee.?machine/iu, query: 'кофемашины' },
  { pattern: /монитор|monitor/iu, query: 'мониторы' },
  { pattern: /планшет|tablet|ipad/iu, query: 'планшеты' },
  { pattern: /умные часы|smart.?watch|apple watch/iu, query: 'умные часы' },
  { pattern: /телевизор|television|smart tv/iu, query: 'телевизоры' },
  { pattern: /колонк|speaker/iu, query: 'портативные колонки' },
  { pattern: /клавиатур|keyboard/iu, query: 'игровые клавиатуры' },
  { pattern: /мышь|мышк|mouse/iu, query: 'игровые мыши' },
  { pattern: /роутер|router|wi-?fi/iu, query: 'роутеры' },
  { pattern: /электронн.*книг|e-?reader|kindle/iu, query: 'электронные книги' },
  { pattern: /холодильник|refrigerator/iu, query: 'холодильники' },
  { pattern: /стиральн.*машин|washing machine/iu, query: 'стиральные машины' },
  { pattern: /посудомоечн.*машин|dishwasher/iu, query: 'посудомоечные машины' },
  { pattern: /микроволн|microwave/iu, query: 'микроволновые печи' },
  { pattern: /блендер|blender/iu, query: 'блендеры' },
  { pattern: /фен|hair.?dryer/iu, query: 'фены' },
  { pattern: /куртк|jacket/iu, query: 'куртки' },
  { pattern: /джинс|jeans/iu, query: 'джинсы' },
  { pattern: /спортивн.*одежд|sportswear/iu, query: 'спортивная одежда' },
  { pattern: /сумк|handbag|tote/iu, query: 'сумки' },
  { pattern: /рюкзак|backpack/iu, query: 'рюкзаки' },
  { pattern: /товар.*дом|home.?goods/iu, query: 'товары для дома' },
];

const STOP_WORDS = new Set([
  'для', 'и', 'или', 'на', 'в', 'по', 'с', 'со', 'без', 'под', 'над',
  'купить', 'цена', 'товар', 'товары', 'новый', 'новая', 'новые',
  'the', 'with', 'for', 'and', 'new', 'buy',
]);

export function normalizeDiscoveryQuery(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').slice(0, 180);
}

function queryKey(value: string): string {
  return normalizeDiscoveryQuery(value).toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е');
}

function inferDiscoveryCategory(value: string): string | null {
  return CATEGORY_RULES.find((rule) => rule.pattern.test(value))?.query ?? null;
}

function isUsefulHistorySearch(item: SearchHistoryItem): boolean {
  if (item.mode === 'text') return normalizeDiscoveryQuery(item.label).length >= 2;
  if (item.mode === 'photo') {
    const label = normalizeDiscoveryQuery(item.label);
    return label.length >= 2 && !/^(поиск по фото|фото товара)$/iu.test(label);
  }
  return false;
}

export function buildDiscoveryQueryPlan(history: SearchHistoryItem[]): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const query = normalizeDiscoveryQuery(value);
    const key = queryKey(query);
    if (query.length >= 2 && !seen.has(key) && queries.length < MAX_DISCOVERY_QUERIES) {
      seen.add(key);
      queries.push(query);
    }
  };

  // History is already newest-first. Actual user intent gets priority;
  // the complete history is never sent as one server-side profile.
  for (const item of history.slice(0, 15)) {
    if (!isUsefulHistorySearch(item)) continue;
    add(item.label);
    const category = inferDiscoveryCategory(item.label);
    if (category) add(category);
  }

  for (const query of DEFAULT_DISCOVERY_QUERIES) add(query);
  return queries;
}

export function buildDiscoveryFollowUpQueries(offers: Offer[]): string[] {
  const queries = new Set<string>();
  for (const offer of offers) {
    const title = normalizeDiscoveryQuery(offer.title);
    const category = inferDiscoveryCategory(title);
    const brand = normalizeDiscoveryQuery(offer.brand ?? offer.identity?.brand ?? '');
    if (brand.length >= 2 && category) queries.add(brand + ' ' + category);
    else if (brand.length >= 2) queries.add(brand);
  }
  return [...queries].slice(0, 40);
}

function discoveryTokens(value: string): string[] {
  return value.toLocaleLowerCase('ru-RU')
    .replace(/ё/gu, 'е')
    .split(/[^\p{L}\p{N}-]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

export function rankDiscoveryOffers(offers: Offer[], history: SearchHistoryItem[]): Offer[] {
  const weightedTokens = history.filter(isUsefulHistorySearch).slice(0, 8).map((item, index) => ({
    weight: Math.pow(4, 7 - index),
    tokens: discoveryTokens(item.label),
  })).filter((item) => item.tokens.length > 0);

  return offers.map((offer, index) => {
    const searchable = [
      offer.title, offer.brand ?? '', offer.identity?.brand ?? '', offer.identity?.model ?? '',
    ].join(' ').toLocaleLowerCase('ru-RU').replace(/ё/gu, 'е');
    const score = weightedTokens.reduce((total, entry) => {
      const matched = entry.tokens.filter((token) => searchable.includes(token)).length;
      // Coverage keeps longer queries from winning merely because they contain more words;
      // the exponential weight makes the freshest real search the strongest signal.
      return total + entry.weight * (matched / entry.tokens.length);
    }, 0);
    return { offer, index, score };
  }).sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.offer);
}

export const DISCOVERY_REQUEST_INTERVAL_MS = 7_000;
