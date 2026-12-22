/**
 * Domain types for marketplace offers.
 * Fields that the current backend contract does not provide yet
 * (imageUrl, rating, ratingCount, article, matchKind, deliveryText)
 * are optional: UI must render them only when present and never invent values.
 */
export interface Offer {
  /** Backend-provided id (may include array index upstream; do not rely on it alone). */
  id: string;
  /** Stable local identity derived from source + url/title (survives re-search). */
  stableKey: string;
  source: string;
  title: string;
  priceRub: number | null;
  url: string | null;
  seller: string | null;
  inStock: boolean | null;
  observedAt: string | null;
  comparable: boolean;
  imageUrl?: string | null;
  images?: string[];
  rating?: number | null;
  ratingCount?: number | null;
  article?: string | null;
  /** Future backend classification; absent in the current contract. */
  matchKind?: 'exact' | 'similar' | 'alternative' | null;
  matchReason?: string | null;
  /** Human-readable delivery info only when a source actually provides it. */
  deliveryText?: string | null;
}

export interface FavoriteItem extends Offer {
  savedAt: string;
}

export interface CartItem extends Offer {
  qty: number;
  addedAt: string;
}

export type SearchMode = 'text' | 'photo' | 'link' | 'sku';

export interface SourceOutcome {
  source: string;
  status: string | null;
  elapsedMs: number | null;
  observedAt: string | null;
  errorCode: string | null;
  retryAfterS: number | null;
}

export interface SearchResult {
  query: string;
  offers: Offer[];
  cheapestComparable: Offer | null;
  sourceOutcomes: SourceOutcome[];
  complete: boolean;
  warnings: string[];
  checkedAt: string | null;
  maxPriceRub: number | null;
  preferredBrands: string[];
}

export type HistoryMode = SearchMode;

export interface HistoryEntry {
  id: string;
  mode: HistoryMode;
  /** Human-readable label: query text, link host/path or short code. */
  label: string;
  /** Raw parameters to re-run the search. */
  query?: string;
  url?: string;
  code?: string;
  storeHint?: string | null;
  createdAt: string;
}

/** Stable identity for favorites/cart across repeated searches (backend id may embed index). */
export function stableOfferKey(offer: Pick<Offer, 'source' | 'url' | 'title'>): string {
  const source = offer.source.trim().toLowerCase();
  const locator = (offer.url ?? '').trim().toLowerCase() || offer.title.trim().toLowerCase();
  return `${source}|${locator}`;
}
