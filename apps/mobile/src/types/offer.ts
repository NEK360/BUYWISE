/**
 * Domain types for marketplace offers.
 * Fields that the current backend contract does not provide yet
 * (imageUrl, rating, ratingCount, article, matchKind, deliveryText)
 * are optional: UI must render them only when present and never invent values.
 */
export interface ProductIdentity {
  brand: string;
  model: string;
  mpn: string;
  gtin: string;
  variantAttributes: Record<string, string>;
  nativeProductId: string;
  source: string;
}

export interface OfferEvidence {
  source: string;
  observedAt: string;
  nativeId: string;
  identity: ProductIdentity;
  condition: string;
  availability: string;
  currency: string;
}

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
  /** Backend evidence-based classification; absent/`unknown` = not confirmed by the server. */
  matchKind?: 'exact' | 'similar' | 'alternative' | 'unknown' | null;
  matchConfidence?: 'high' | 'medium' | 'low' | 'unknown' | null;
  matchReason?: string | null;
  /** Human-readable delivery info only when a source actually provides it. */
  deliveryText?: string | null;
  /** Non-ordinary price condition as reported by the source; never treated as everyday RUB. */
  priceKind?: string | null;
  currency?: string | null;
  /** Null for legacy payloads and unrecognized upstream values. */
  currencyExplicit: boolean | null;
  priceNative?: number | null;
  priceWithSubscriptionRub?: number | null;
  customsDutyRub?: number | null;
  landedPriceRub?: number | null;
  customsRegime?: string | null;
  unitPriceRub?: number | null;
  unitPriceUnit?: 'kg' | 'l' | 'pcs' | null;
  packageQuantity?: number | null;
  brand?: string | null;
  productId?: string | null;
  variantId?: string | null;
  identity?: ProductIdentity | null;
  evidence?: OfferEvidence | null;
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
  /** Detailed MCP error classification; optional for legacy payloads. */
  reasonCode?: string | null;
  retryAfterS: number | null;
  offersReturned?: number | null;
  errorMessage?: string | null;
  detail?: string | null;
  warnings?: string[];
  region?: string | null;
  retryable?: boolean | null;
  retryableNow?: boolean | null;
  retryWhen?: string | null;
  userAction?: string | null;
  requiresUserAction?: boolean | null;
  challengeType?: string | null;
}

/** What the server-side vision step believes is in the user's photo. */
export interface RecognizedProduct {
  title: string;
  brand: string | null;
  model: string | null;
  category: string | null;
  visibleText: string | null;
  confidence: 'high' | 'medium' | 'low' | null;
}

/** The product card behind a user-supplied link, as read by the server. */
export interface SourceCardInfo {
  source: string;
  title: string;
  priceRub: number | null;
  priceNative?: number | null;
  currency?: string | null;
  priceKind?: string | null;
  observedAt?: string | null;
  url: string | null;
  inStock: boolean | null;
}

export interface SearchResult {
  /** Search mode that produced this result; null for legacy payloads. */
  mode?: SearchMode | null;
  recognizedProduct?: RecognizedProduct | null;
  sourceCard?: SourceCardInfo | null;
  query: string;
  offers: Offer[];
  cheapest?: Offer | null;
  cheapestComparable: Offer | null;
  priceSpreadRub?: number | null;
  sourcesQueried?: string[];
  sourcesOk?: string[];
  serverVersion?: string | null;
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
