import type { Offer, ResultFilters } from './types';
import { sortOffersByPhotoAvailability, type ProductImageAvailabilityMap } from './productImages';

export interface OfferGroups {
  exact: Offer[];
  similar: Offer[];
  alternatives: Offer[];
  others: Offer[];
  classified: boolean;
}

export function applyResultFilters(offers: Offer[], filters: ResultFilters, imageAvailability: ProductImageAvailabilityMap = {}): Offer[] {
  const minimum = filters.minPrice.trim() ? Number(filters.minPrice) : null;
  const maximum = filters.maxPrice.trim() ? Number(filters.maxPrice) : null;
  const filtered = offers.filter((offer) => {
    if (minimum !== null && (!Number.isFinite(minimum) || offer.priceRub === null || offer.priceRub < minimum)) return false;
    if (maximum !== null && (!Number.isFinite(maximum) || offer.priceRub === null || offer.priceRub > maximum)) return false;
    if (offer.inStock === false) return false;
    if (filters.inStockOnly && offer.inStock !== true) return false;
    if (filters.stores.length > 0 && !filters.stores.includes(offer.source)) return false;
    return true;
  });
  if (filters.sort === 'price-asc' || filters.sort === 'price-desc') {
    const direction = filters.sort === 'price-asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      if (a.priceRub === null) return b.priceRub === null ? offers.indexOf(a) - offers.indexOf(b) : 1;
      if (b.priceRub === null) return -1;
      return (a.priceRub - b.priceRub) * direction || offers.indexOf(a) - offers.indexOf(b);
    });
  }
  return sortOffersByPhotoAvailability(filtered, imageAvailability);
}

/** Client UI never manufactures similarity labels; only backend classification is grouped. */
export function groupResultOffers(offers: Offer[]): OfferGroups {
  const classified = offers.some((offer) => offer.matchKind != null);
  return {
    exact: offers.filter((offer) => offer.matchKind === 'exact'),
    similar: offers.filter((offer) => offer.matchKind === 'similar'),
    alternatives: offers.filter((offer) => offer.matchKind === 'alternative'),
    others: offers.filter((offer) => offer.matchKind == null || offer.matchKind === 'unknown'),
    classified,
  };
}
