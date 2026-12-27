import type { Offer } from './types';

const normalized = (value: string | null | undefined) => (value ?? '').trim().toLocaleLowerCase('ru-RU');

/**
 * Persistent UI identity for an offer. Titles are not unique within a source:
 * keep seller, article and price in the fallback, and use the backend's stable
 * per-result id only to distinguish otherwise indistinguishable no-locator rows.
 */
export function offerKey(offer: Offer): string {
  const source = normalized(offer.source);
  const url = normalized(offer.url);
  if (url) return JSON.stringify([source, 'url', url]);

  const productId = normalized(offer.productId ?? offer.identity?.nativeProductId);
  const variantId = normalized(offer.variantId);
  if (productId) return JSON.stringify([source, 'product', productId, variantId, normalized(offer.seller)]);

  return JSON.stringify([
    source,
    'listing',
    normalized(offer.title),
    normalized(offer.article),
    normalized(offer.seller),
    offer.priceRub,
    normalized(offer.id),
  ]);
}
