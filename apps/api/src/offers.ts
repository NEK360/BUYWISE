export type JsonObject = Record<string, unknown>;

export type NormalizedOffer = {
  id: string;
  source: string;
  title: string;
  priceRub: number | null;
  url: string | null;
  seller: string | null;
  inStock: boolean | null;
  observedAt: string | null;
  comparable: boolean;
};

const asObject = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
const str = (...values: unknown[]): string | null => {
  for (const value of values) if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
};
const price = (...values: unknown[]): number | null => {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    if (typeof value === 'string') {
      const parsed = Number(value.replace(/[^\d.,]/g, '').replace(',', '.'));
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  }
  return null;
};

export function normalizeOffer(value: unknown, index = 0): NormalizedOffer | null {
  const item = asObject(value);
  if (!item) return null;
  const title = str(item.title, item.name, item.product_title, item.product_name, item.name_with_variant);
  if (!title) return null;
  const priceRub = price(item.price_rub, item.everyday_price_rub, item.price, item.current_price_rub);
  const source = str(item.source, item.marketplace, item.store, item.source_name) ?? 'Магазин';
  const url = str(item.url, item.product_url, item.link, item.href);
  const seller = str(item.seller, item.seller_name, item.shop_name, item.merchant, item.supplier);
  const inStock = typeof item.in_stock === 'boolean' ? item.in_stock
    : typeof item.available === 'boolean' ? item.available
      : typeof item.stock === 'boolean' ? item.stock : null;
  const observedAt = str(item.observed_at, item.checked_at, item.fetched_at);
  return {
    id: [source.toLowerCase(), url ?? title.toLowerCase(), priceRub ?? 'unknown', index].join(':'),
    source,
    title,
    priceRub,
    url,
    seller,
    inStock,
    observedAt,
    comparable: item.is_comparable === true || item.comparable === true,
  };
}

export function collectOffers(payload: unknown): NormalizedOffer[] {
  const root = asObject(payload);
  if (!root) return [];
  const items = Array.isArray(root.offers) ? root.offers : [];
  const normalized = items.map((offer, index) => normalizeOffer(offer, index)).filter((offer): offer is NormalizedOffer => offer !== null);
  const seen = new Set<string>();
  return normalized.filter((offer) => {
    const key = `${offer.source.toLocaleLowerCase('ru-RU')}|${offer.url ?? offer.title.toLocaleLowerCase('ru-RU')}|${offer.priceRub ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function promoteComparableOffer(offers: NormalizedOffer[], candidate: NormalizedOffer | null): NormalizedOffer[] {
  if (!candidate) return offers;
  const comparable = { ...candidate, comparable: true };
  return [comparable, ...offers.filter((offer) => !(
    offer.source === candidate.source
    && offer.priceRub === candidate.priceRub
    && (offer.url ?? offer.title) === (candidate.url ?? candidate.title)
  ))];
}

export function filterOffers(
  offers: NormalizedOffer[],
  maxPriceRub: number | null,
  preferredBrands: string[],
): NormalizedOffer[] {
  const brandTokens: Record<string, string[]> = {
    Apple: ['apple', 'iphone', 'айфон'], Samsung: ['samsung', 'самсунг', 'galaxy', 'галакси'],
    Xiaomi: ['xiaomi', 'сяоми', 'ксиоми', 'redmi', 'poco'], Huawei: ['huawei', 'хуавей'],
    Honor: ['honor', 'хонор'], Google: ['google', 'pixel', 'пиксель'], Sony: ['sony', 'сони'],
    Lenovo: ['lenovo', 'леново'], ASUS: ['asus', 'асус'], Bosch: ['bosch', 'бош'], LG: ['lg'],
  };
  return offers.filter((offer) => {
    if (maxPriceRub !== null && offer.priceRub !== null && offer.priceRub > maxPriceRub) return false;
    if (maxPriceRub !== null && offer.priceRub === null) return false;
    if (!preferredBrands.length) return true;
    const title = offer.title.toLocaleLowerCase('ru-RU');
    return preferredBrands.some((brand) => (brandTokens[brand] ?? [brand.toLowerCase()]).some((token) => title.includes(token)));
  });
}

export function findField(payload: unknown, ...keys: string[]): unknown {
  const object = asObject(payload);
  if (!object) return undefined;
  for (const key of keys) if (key in object) return object[key];
  return undefined;
}
