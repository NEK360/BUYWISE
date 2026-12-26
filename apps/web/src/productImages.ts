import type { Offer } from './types';
import { offerKey } from './priceTracking';

export type ProductImageAvailability = 'loaded' | 'unavailable';
export type ProductImageAvailabilityMap = Record<string, ProductImageAvailability | undefined>;

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function yandexOptimizeVariant(value: string): string | null {
  try {
    const url = new URL(value);
    const yandexHosts = ['avatars.mds.yandex.net', 'avatars.mdst.yandex.net'];
    const suffix = '/orig';
    if (!yandexHosts.includes(url.hostname.toLowerCase()) || !url.pathname.endsWith(suffix)) return null;
    url.pathname = url.pathname.slice(0, -suffix.length) + '/optimize';
    return url.toString();
  } catch {
    return null;
  }
}

/** Candidate order is the reported primary URL followed by every reported image URL. */
export function productImageUrls(offer: Pick<Offer, 'imageUrl' | 'images'>): string[] {
  const raw: unknown[] = [offer.imageUrl, ...(Array.isArray(offer.images) ? offer.images : [])];
  const unique = new Set<string>();
  for (const value of raw) {
    const url = safeHttpsUrl(value);
    if (url) {
      unique.add(url);
      const optimized = yandexOptimizeVariant(url);
      if (optimized) unique.add(optimized);
    }
  }
  return [...unique];
}

/** Hide a Yandex optimize URL from gallery navigation when its original URL is present. */
export function productImageGalleryUrls(offer: Pick<Offer, 'imageUrl' | 'images'>): string[] {
  const urls = productImageUrls(offer);
  const available = new Set(urls);
  const yandexHosts = ['avatars.mds.yandex.net', 'avatars.mdst.yandex.net'];
  const suffix = '/optimize';
  return urls.filter((value) => {
    const url = new URL(value);
    if (!yandexHosts.includes(url.hostname.toLowerCase()) || !url.pathname.endsWith(suffix)) return true;
    url.pathname = url.pathname.slice(0, -suffix.length) + '/orig';
    return !available.has(url.toString());
  });
}

/** Includes the listing identity and image set so stale load state cannot affect a changed offer. */
export function productImageStateKey(offer: Offer): string {
  return JSON.stringify([offerKey(offer), productImageUrls(offer)]);
}

/**
 * Stable, per-match-group photo ordering. Loaded photos lead, candidates still loading
 * keep their server order next, and absent/failed photos remain at the end. An explicit
 * price sort is handled by the caller and must not use this helper.
 */
export function sortOffersByPhotoAvailability(
  offers: Offer[],
  availability: ProductImageAvailabilityMap = {},
): Offer[] {
  return offers.map((offer, index) => ({ offer, index })).sort((left, right) => {
    const leftKey = productImageStateKey(left.offer);
    const rightKey = productImageStateKey(right.offer);
    const rank = (offer: Offer, key: string) => {
      const state = availability[key];
      if (state === 'loaded') return 0;
      if (productImageUrls(offer).length > 0 && state !== 'unavailable') return 1;
      return 2;
    };
    return rank(left.offer, leftKey) - rank(right.offer, rightKey) || left.index - right.index;
  }).map(({ offer }) => offer);
}
