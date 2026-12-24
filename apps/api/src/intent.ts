import { parseNaturalLanguageBudget } from './search/query-understanding.js';

export type SearchIntent = {
  query: string;
  searchQuery: string;
  maxPriceRub: number | null;
  preferredBrands: string[];
  /** Model/SKU and explicit numeric-unit evidence kept intact for conservative ranking. */
  protectedTerms: string[];
  /** Positive/new-only condition intent, when the user states it explicitly. */
  newConditionOnly: boolean;
};

const BRAND_ALIASES: Record<string, string[]> = {
  Apple: ['apple', 'айфон', 'iphone'],
  Samsung: ['samsung', 'самсунг', 'галакси', 'galaxy'],
  Xiaomi: ['xiaomi', 'сяоми', 'ксиоми', 'redmi', 'poco'],
  Huawei: ['huawei', 'хуавей'],
  Honor: ['honor', 'хонор'],
  Google: ['google pixel', 'пиксель', 'pixel'],
  Sony: ['sony', 'сони'],
  Lenovo: ['lenovo', 'леново'],
  ASUS: ['asus', 'асус'],
  Bosch: ['bosch', 'бош'],
  LG: ['lg'],
};

const THOUSANDS_RE = /тыс|(?<![A-Za-zА-Яа-яЁё0-9])к(?![A-Za-zА-Яа-яЁё0-9])/i;
const NEW_CONDITION_RE = /(?<![\p{L}\p{N}])(?:нов(?:ый|ая|ое|ые)|не\s+(?:б\s*[./]?\s*у|восстановленн\p{L}*|уцененн?\p{L}*|витринн\p{L}*|после\s+ремонта)|без\s+(?:б\s*[./]?\s*у|восстановленн\p{L}*|уцененн?\p{L}*|витринн\p{L}*|ремонта))(?![\p{L}\p{N}])/iu;
const MODEL_FAMILY_RE = /(?<![\p{L}\p{N}])(?:[\p{L}]{1,6}\d{1,5}(?:\.\d{1,3})?(?:[-/][\p{L}\p{N}]{1,12})?|[\p{L}]{2,12}\s+\d{1,5}(?:\.\d{1,3})?)(?:\s+(?:pro|max|ultra|plus|mini|lite|fe|se|neo|fold|flip|ti|super|xt|detect|r|iv|iii|ii|vi|vii|viii|ix|v|i|x)){0,2}(?![\p{L}\p{N}])/giu;
const CODE_TOKEN_RE = /(?<![\p{L}\p{N}])(?:[\p{L}]{1,10}[-/][\p{L}\p{N}]{2,18}|[\p{L}]{1,6}\d[\p{L}\p{N}-]{1,18}|\d{2,10}(?:[-/][\p{L}\p{N}]{1,12})+|\d{4,14})(?![\p{L}\p{N}])/giu;
const NUMERIC_UNIT_RE = /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s*(?:гб|тб|мб|кб|ггц|мгц|кгц|гц|мач|ме|вт|квт|кг|мг|мл|л|см|мм|м|шт|пары?|капсул(?:а|ы)?|дюйм(?:а|ов)?|gb|tb|mb|kb|ghz|mhz|khz|hz|mah|iu|w|kw|kg|mg|ml|cm|mm|inches?|capsules?|pcs?)(?![\p{L}\p{N}])/giu;
const SIZE_RE = /(?<![\p{L}\p{N}])(?:размер|size|eu|us)\s*[-:]?\s*\d{1,3}(?:\.\d)?(?![\p{L}\p{N}])/giu;
const DIMENSION_RE = /(?<![\p{L}\p{N}])\d{2,4}[x×]\d{2,4}(?![\p{L}\p{N}])/giu;

function normalizeProtectedTerm(value: string): string {
  return value.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

function extractProtectedTerms(query: string): string[] {
  const terms = new Set<string>();
  for (const expression of [MODEL_FAMILY_RE, CODE_TOKEN_RE, NUMERIC_UNIT_RE, SIZE_RE, DIMENSION_RE]) {
    expression.lastIndex = 0;
    for (const match of query.matchAll(expression)) {
      const raw = normalizeProtectedTerm(match[0]);
      const value = raw.replace(/^(?:размер|size)\s+/u, 'eu ');
      if (value) terms.add(value);
    }
  }
  return [...terms].filter((term) => ![...terms].some((other) => other !== term && other.includes(term)));
}

function parseRubles(value: string): number | null {
  const multiplier = THOUSANDS_RE.test(value) ? 1000 : 1;
  const normalized = value.replace(/тыс(?:яч)?/gi, '')
    .replace(/(?<![A-Za-zА-Яа-яЁё0-9])к(?![A-Za-zА-Яа-яЁё0-9])/gi, '')
    .replace(/руб(?:лей|ля|ль)?\.?/gi, '')
    .replace(/[₽\s]/g, '').replace(/,/g, '.');
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return amount * multiplier;
}

export function parseIntent(input: string): SearchIntent {
  const query = input
    .replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu, '')
    .replace(/[\s\u00a0\u2000-\u200a\u202f\u205f\u3000]+/gu, ' ')
    .trim();
  const budgetMatch = query.match(/(?:до|не\s+дороже|максимум|бюджет(?:ом)?\s*(?:до|:)?|<=?)\s*([\d\s.,]+)\s*(тыс(?:яч)?|к(?![A-Za-zА-Яа-яЁё0-9])|₽|руб(?:лей|ля|ль)?\.?)(?:\s*(?:руб(?:лей|ля|ль)?\.?|₽))?/i)
    ?? query.match(/([\d\s.,]+)\s*(тыс(?:яч)?|к(?![A-Za-zА-Яа-яЁё0-9]))\s*(?:руб(?:лей|ля|ль)?\.?|₽)?/i);
  const legacyBudget = budgetMatch ? parseRubles(`${budgetMatch[1]} ${budgetMatch[2]}`) : null;
  const structuredBudget = parseNaturalLanguageBudget(query);
  const maxPriceRub = legacyBudget ?? structuredBudget.value;

  const lower = query.toLocaleLowerCase('ru-RU');
  const preferredBrands = Object.entries(BRAND_ALIASES)
    .filter(([, aliases]) => aliases.some((alias) => lower.includes(alias)))
    .map(([brand]) => brand);
  let searchQuery = query;
  const budgetText = budgetMatch?.[0] ?? structuredBudget.match;
  if (budgetText) searchQuery = searchQuery.replace(budgetText, ' ');
  searchQuery = searchQuery.replace(/(?:^|\s)(?:желательно|предпочтительно|в идеале|сравни цены|подбери|найди|покажи|самые выгодные предложения)(?=\s|$)/gi, ' ')
    .replace(/[\s,;]+/g, ' ').trim();

  const effectiveSearchQuery = searchQuery || query;
  return {
    query,
    searchQuery: effectiveSearchQuery,
    maxPriceRub,
    preferredBrands,
    protectedTerms: extractProtectedTerms(effectiveSearchQuery),
    newConditionOnly: NEW_CONDITION_RE.test(query),
  };
}
