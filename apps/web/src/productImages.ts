import type { Offer } from './types';
import { offerKey } from './priceTracking';

export type ProductImageAvailability = 'loaded' | 'unavailable';
export type ProductImageAvailabilityMap = Record<string, ProductImageAvailability | undefined>;

const YANDEX_IMAGE_HOSTS = new Set(['avatars.mds.yandex.net', 'avatars.mdst.yandex.net']);
const YANDEX_IMAGE_RENDITIONS = ['/orig', '/optimize', '/x1200', '/x300', '/x160'];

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

/** Canonical identity for Yandex CDN renditions of one underlying image. */
export function productImageIdentity(value: string): string {
  try {
    const url = new URL(value);
    if (!YANDEX_IMAGE_HOSTS.has(url.hostname.toLowerCase())) return value;
    const suffix = YANDEX_IMAGE_RENDITIONS.find((item) => url.pathname.endsWith(item));
    if (suffix) url.pathname = url.pathname.slice(0, -suffix.length);
    return url.toString();
  } catch {
    return value;
  }
}

/** Keep the supplied Yandex rendition first, then try progressively smaller/alternate CDN renditions. */
function yandexImageVariants(value: string): string[] {
  try {
    const url = new URL(value);
    if (!YANDEX_IMAGE_HOSTS.has(url.hostname.toLowerCase())) return [];
    const suffix = YANDEX_IMAGE_RENDITIONS.find((item) => url.pathname.endsWith(item));
    if (!suffix) return [];
    const basePath = url.pathname.slice(0, -suffix.length);
    return YANDEX_IMAGE_RENDITIONS
      .filter((rendition) => rendition !== suffix)
      .map((rendition) => {
        const candidate = new URL(url.toString());
        candidate.pathname = basePath + rendition;
        return candidate.toString();
      });
  } catch {
    return [];
  }
}

/** Candidate order is the reported primary URL followed by every reported image URL. */
export function productImageUrls(offer: Pick<Offer, 'imageUrl' | 'images'>): string[] {
  const raw: unknown[] = [offer.imageUrl, ...(Array.isArray(offer.images) ? offer.images : [])];
  const unique = new Set<string>();
  for (const value of raw) {
    const url = safeHttpsUrl(value);
    if (!url) continue;
    unique.add(url);
    for (const variant of yandexImageVariants(url)) unique.add(variant);
  }
  return [...unique];
}

/** One gallery entry per underlying image; rendition fallbacks never inflate the photo count. */
export function productImageGalleryUrls(offer: Pick<Offer, 'imageUrl' | 'images'>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const url of productImageUrls(offer)) {
    const identity = productImageIdentity(url);
    if (seen.has(identity)) continue;
    seen.add(identity);
    result.push(url);
  }
  return result;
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
