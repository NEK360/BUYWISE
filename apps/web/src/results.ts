import type { Offer, ResultFilters } from './types';

export interface OfferGroups {
  exact: Offer[];
  similar: Offer[];
  alternatives: Offer[];
  others: Offer[];
  classified: boolean;
}

export function applyResultFilters(offers: Offer[], filters: ResultFilters): Offer[] {
  const minimum = filters.minPrice.trim() ? Number(filters.minPrice) : null;
  const maximum = filters.maxPrice.trim() ? Number(filters.maxPrice) : null;
  return offers.filter((offer) => {
    if (minimum !== null && (!Number.isFinite(minimum) || offer.priceRub === null || offer.priceRub < minimum)) return false;
    if (maximum !== null && (!Number.isFinite(maximum) || offer.priceRub === null || offer.priceRub > maximum)) return false;
    if (filters.inStockOnly && offer.inStock !== true) return false;
    if (filters.stores.length > 0 && !filters.stores.includes(offer.source)) return false;
    return true;
  }).sort((a, b) => {
    if (filters.sort === 'price-asc') return (a.priceRub ?? Number.POSITIVE_INFINITY) - (b.priceRub ?? Number.POSITIVE_INFINITY);
    if (filters.sort === 'price-desc') return (b.priceRub ?? Number.NEGATIVE_INFINITY) - (a.priceRub ?? Number.NEGATIVE_INFINITY);
    return offers.indexOf(a) - offers.indexOf(b);
  });
}

/** Client UI never manufactures similarity labels; only backend classification is grouped. */
export function groupResultOffers(offers: Offer[]): OfferGroups {
  const classified = offers.some((offer) => offer.matchKind != null);
  return {
    exact: offers.filter((offer) => offer.matchKind === 'exact' || (offer.matchKind == null && offer.comparable)),
    similar: offers.filter((offer) => offer.matchKind === 'similar'),
    alternatives: offers.filter((offer) => offer.matchKind === 'alternative'),
    others: offers.filter((offer) => !offer.comparable && (offer.matchKind == null || offer.matchKind === 'unknown')),
    classified,
  };
}
