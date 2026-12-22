import type { Offer } from '../../types/offer';

/**
 * Pure results logic: grouping, filtering, sorting.
 * Grouping is honest: it uses only backend-provided classification
 * (`comparable` flag today, `matchKind` when the backend provides it).
 * No similarity is invented on the client.
 */
export type SortKey = 'relevance' | 'priceAsc' | 'priceDesc' | 'rating' | 'reviews';

export type MatchCategoryFilter = 'all' | 'exact' | 'similar' | 'alternative' | 'unknown';

export interface ResultFilters {
  minPriceRub: number | null;
  maxPriceRub: number | null;
  minRating: number | null;
  matchCategory: MatchCategoryFilter;
  stores: string[];
  inStockOnly: boolean;
  sort: SortKey;
}

export const DEFAULT_FILTERS: ResultFilters = {
  minPriceRub: null,
  maxPriceRub: null,
  minRating: null,
  matchCategory: 'all',
  stores: [],
  inStockOnly: false,
  sort: 'relevance',
};

export interface OfferGroups {
  exact: Offer[];
  similar: Offer[];
  alternatives: Offer[];
  /** Unclassified remainder when the backend provides no matchKind. */
  others: Offer[];
  /** True when backend classification (matchKind) is present on any offer. */
  classified: boolean;
}

export function groupOffers(offers: Offer[]): OfferGroups {
  const classified = offers.some((o) => o.matchKind != null);
  if (classified) {
    return {
      exact: offers.filter((o) => o.matchKind === 'exact' || (o.matchKind == null && o.comparable)),
      similar: offers.filter((o) => o.matchKind === 'similar'),
      alternatives: offers.filter((o) => o.matchKind === 'alternative'),
      others: offers.filter((o) => (o.matchKind == null || o.matchKind === 'unknown') && !o.comparable),
      classified: true,
    };
  }
  return {
    exact: offers.filter((o) => o.comparable),
    similar: [],
    alternatives: [],
    others: offers.filter((o) => !o.comparable),
    classified: false,
  };
}

export function applyFilters(offers: Offer[], filters: ResultFilters): Offer[] {
  return offers.filter((o) => {
    if (filters.minPriceRub !== null && (o.priceRub === null || o.priceRub < filters.minPriceRub)) return false;
    if (filters.minRating !== null && (o.rating === null || o.rating === undefined || o.rating < filters.minRating)) return false;
    if (filters.matchCategory !== 'all') {
      const effectiveKind = o.matchKind ?? (o.comparable ? 'exact' : 'unknown');
      if (effectiveKind !== filters.matchCategory) return false;
    }
    if (filters.maxPriceRub !== null) {
      if (o.priceRub === null || o.priceRub > filters.maxPriceRub) return false;
    }
    if (filters.stores.length > 0 && !filters.stores.includes(o.source)) return false;
    if (filters.inStockOnly && o.inStock !== true) return false;
    return true;
  });
}

function priceKey(o: Offer): number {
  return o.priceRub ?? Number.POSITIVE_INFINITY;
}

export function sortOffers(offers: Offer[], sort: SortKey): Offer[] {
  const copy = [...offers];
  switch (sort) {
    case 'priceAsc':
      return copy.sort((a, b) => priceKey(a) - priceKey(b));
    case 'priceDesc':
      return [...copy].sort((a, b) => {
        if (a.priceRub === null && b.priceRub === null) return 0;
        if (a.priceRub === null) return 1;
        if (b.priceRub === null) return -1;
        return b.priceRub - a.priceRub;
      });
    case 'rating':
      return [...copy].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    case 'reviews':
      return [...copy].sort((a, b) => (b.ratingCount ?? -1) - (a.ratingCount ?? -1));
    case 'relevance':
    default:
      return copy;
  }
}

/** Sort options the UI may offer for a concrete result set (unsupported criteria are hidden). */
export function visibleSortOptions(offers: Offer[]): SortKey[] {
  const opts: SortKey[] = ['relevance', 'priceAsc', 'priceDesc'];
  if (offers.some((o) => o.rating != null)) opts.push('rating');
  if (offers.some((o) => o.ratingCount != null)) opts.push('reviews');
  // Popularity/delivery sorts require source fields the current contract lacks; omitted on purpose.
  return opts;
}

export function availableStores(offers: Offer[]): string[] {
  return Array.from(new Set(offers.map((o) => o.source))).sort((a, b) => a.localeCompare(b, 'ru'));
}

export interface PriceSpread {
  minRub: number;
  maxRub: number;
  spreadRub: number;
}

/** Real price spread for exact offers only; null when fewer than two priced offers. */
export function priceSpread(offers: Offer[]): PriceSpread | null {
  const prices = offers
    .map((o) => o.priceRub)
    .filter((p): p is number => p !== null)
    .sort((a, b) => a - b);
  if (prices.length < 2) return null;
  const minRub = prices[0];
  const maxRub = prices[prices.length - 1];
  return { minRub, maxRub, spreadRub: maxRub - minRub };
}
