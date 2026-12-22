export type SearchIntent = {
  query: string;
  searchQuery: string;
  maxPriceRub: number | null;
  preferredBrands: string[];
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
  const query = input.trim().replace(/\s+/g, ' ');
  const budgetMatch = query.match(/(?:до|не\s+дороже|максимум|бюджет(?:ом)?\s*(?:до|:)?|<=?)\s*([\d\s.,]+)\s*(тыс(?:яч)?|к(?![A-Za-zА-Яа-яЁё0-9])|₽|руб(?:лей|ля|ль)?\.?)(?:\s*(?:руб(?:лей|ля|ль)?\.?|₽))?/i)
    ?? query.match(/([\d\s.,]+)\s*(тыс(?:яч)?|к(?![A-Za-zА-Яа-яЁё0-9]))\s*(?:руб(?:лей|ля|ль)?\.?|₽)?/i);
  const maxPriceRub = budgetMatch ? parseRubles(`${budgetMatch[1]} ${budgetMatch[2]}`) : null;

  const lower = query.toLocaleLowerCase('ru-RU');
  const preferredBrands = Object.entries(BRAND_ALIASES)
    .filter(([, aliases]) => aliases.some((alias) => lower.includes(alias)))
    .map(([brand]) => brand);
  let searchQuery = query;
  if (budgetMatch?.[0]) searchQuery = searchQuery.replace(budgetMatch[0], ' ');
  searchQuery = searchQuery.replace(/(?:^|\s)(?:желательно|предпочтительно|в идеале|сравни цены|подбери|найди|покажи|самые выгодные предложения)(?=\s|$)/gi, ' ')
    .replace(/[\s,;]+/g, ' ').trim();

  return { query, searchQuery: searchQuery || query, maxPriceRub, preferredBrands };
}
