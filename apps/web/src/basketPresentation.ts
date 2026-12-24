import type { BasketResult } from './types';

export interface BasketDisplayItem {
  query: string;
  source: string | null;
  title: string | null;
  priceRub: number | null;
  inStock: boolean | null;
}

export interface BasketDisplayMarketplace {
  source: string;
  completeCoverage: boolean;
  totalRub: number | null;
  matchedItems: string[];
  missingItems: string[];
}

export interface BasketPresentation {
  splitKnownItemTotalRub: number | null;
  splitComplete: boolean;
  splitMissingItems: string[];
  splitItems: BasketDisplayItem[];
  marketplaces: BasketDisplayMarketplace[];
  /** Upstream basket response has no delivery/fee fields; do not imply zero or a final order total. */
  deliveryRub: null;
  additionalFeesRub: null;
  finalOrderTotalRub: null;
}

const amountOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function getBasketCompareIssue(items: Array<{ title: string; quantity: number }>): string | null {
  if (items.some((item) => item.quantity !== 1)) {
    return 'Сравнение пока не поддерживает количество больше одной единицы. Измените количество или сравните список товаров без повторов.';
  }
  const keys = items.map((item) => item.title.trim().toLocaleLowerCase('ru-RU'));
  if (new Set(keys).size !== keys.length) {
    return 'Сравнение пока принимает только разные названия позиций. Повторяющиеся товары нельзя посчитать как количество.';
  }
  return null;
}

export function presentBasketResult(result: BasketResult): BasketPresentation {
  const missing = Array.isArray(result.split_missing_items)
    ? result.split_missing_items.filter((item): item is string => typeof item === 'string')
    : [];
  const rows = Array.isArray(result.items) ? result.items.filter(isRecord) : [];
  const splitItems = rows.map((item, index) => {
    const offer = isRecord(item.best_offer) ? item.best_offer : null;
    return {
      query: typeof item.query === 'string' && item.query.trim() ? item.query.trim() : `Позиция ${index + 1}`,
      source: typeof offer?.source === 'string' && offer.source.trim() ? offer.source.trim() : null,
      title: typeof offer?.title === 'string' && offer.title.trim() ? offer.title.trim() : null,
      priceRub: amountOrNull(offer?.price_rub),
      inStock: typeof offer?.in_stock === 'boolean' ? offer.in_stock : null,
    };
  });
  const storeRows = Array.isArray(result.single_store_totals) ? result.single_store_totals.filter(isRecord) : [];
  const marketplaces = storeRows.map((row) => {
    const matchedItems = Array.isArray(row.matched_items) ? row.matched_items.filter((item): item is string => typeof item === 'string') : [];
    const missingItems = Array.isArray(row.missing_items) ? row.missing_items.filter((item): item is string => typeof item === 'string') : [];
    return {
      source: typeof row.source === 'string' && row.source.trim() ? row.source.trim() : 'Площадка не указана',
      completeCoverage: row.complete_coverage === true && missingItems.length === 0,
      totalRub: amountOrNull(row.total_rub),
      matchedItems,
      missingItems,
    };
  });
  return {
    splitKnownItemTotalRub: amountOrNull(result.split_basket_total_rub),
    splitComplete: result.split_complete === true && missing.length === 0,
    splitMissingItems: missing,
    splitItems,
    marketplaces,
    deliveryRub: null,
    additionalFeesRub: null,
    finalOrderTotalRub: null,
  };
}
