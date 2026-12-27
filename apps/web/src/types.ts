export type SearchMode = 'text' | 'photo' | 'link' | 'sku';
export type ThemeMode = 'light' | 'dark' | 'system';
export type ViewKey = 'home' | 'favorites' | 'cart' | 'profile' | 'history';
export type MatchKind = 'exact' | 'similar' | 'alternative' | 'unknown';
export type SearchCoverageStatus = 'complete' | 'truncated' | 'errors' | 'truncated_and_errors';

/** Fields are taken from the current API response. Optional upstream fields stay optional. */
export interface Offer {
  id: string;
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
  matchKind?: MatchKind | null;
  matchReason?: string | null;
  deliveryText?: string | null;
  priceKind?: string | null;
  currency?: string | null;
  /** Null when the API payload is legacy or provenance is malformed/unknown. */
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
  identity?: { brand: string; model: string; mpn: string; gtin: string; variantAttributes: Record<string, string>; nativeProductId: string; source: string } | null;
  evidence?: { source: string; observedAt: string; nativeId: string; identity: NonNullable<Offer['identity']>; condition: string; availability: string; currency: string } | null;
}

export interface SearchResult {
  mode: SearchMode;
  query: string;
  offers: Offer[];
  cheapest?: Offer | null;
  cheapestComparable: Offer | null;
  priceSpreadRub?: number | null;
  sourcesQueried?: string[];
  sourcesOk?: string[];
  serverVersion?: string | null;
  /** Internal async-job identifier; present only for searches created through the job API. */
  jobId?: string;
  sourceOutcomes: Array<{
    source: string;
    status: string;
    offersReturned?: number | null;
    elapsedMs?: number | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    observedAt?: string | null;
    retryAfterS?: number | null;
    detail?: string | null;
    warnings?: string[];
    region?: string | null;
    retryable?: boolean | null;
    retryableNow?: boolean | null;
    retryWhen?: string | null;
    userAction?: string | null;
    requiresUserAction?: boolean | null;
    challengeType?: string | null;
    handoffId?: string | null;
    handoffExpiresAt?: string | null;
    [key: string]: unknown;
  }>;
  complete: boolean;
  totalOffers: number;
  coverageStatus?: SearchCoverageStatus;
  upstreamTotalOffers?: number;
  receivedOffers?: number;
  upstreamOmittedOffers?: number;
  normalizedOffers?: number;
  acceptedOffers?: number;
  rejectedOffers?: number;
  returnedOffers?: number;
  truncationRetries?: number;
  warnings: string[];
  checkedAt: string;
  intent?: { maxPriceRub: number | null; preferredBrands: string[] };
  recognizedProduct?: { title: string; brand?: string | null; model?: string | null; category?: string | null; confidence?: string | null };
  sourceCard?: { source: string; title: string; priceRub: number | null; priceNative?: number | null; currency?: string | null; priceKind?: string | null; observedAt?: string | null; url: string | null; inStock: boolean | null };
  savingsRub?: number | null;
  savingsPct?: number | null;
}

export interface PriceDropNotification {
  id: string;
  offerKey: string;
  offer: Offer;
  source: string;
  previousPriceRub: number;
  newPriceRub: number;
  dropRub: number;
  checkedAt: string;
}

export interface CartPriceTracking {
  enabled: boolean;
  reason: string | null;
  /** Initial normal RUB price captured when tracking was enabled. */
  baselinePriceRub: number | null;
  /** Last unconditionally confirmed normal RUB price. */
  latestConfirmedPriceRub: number | null;
  lastCheckedAt: string | null;
  /** Also throttles failed attempts so unavailable sources are not hammered. */
  lastAttemptAt: string | null;
  lastError: string | null;
  notifications: PriceDropNotification[];
}

export interface CartItem {
  offer: Offer;
  quantity: number;
  addedAt: string;
  priceTracking?: CartPriceTracking;
}

export interface SearchHistoryItem {
  id: string;
  mode: SearchMode;
  label: string;
  submitted: string;
  checkedAt: string;
  /** Actual source labels observed in the API response; no catalogue is invented. */
  stores?: string[];
}

export interface ResultFilters {
  minPrice: string;
  maxPrice: string;
  inStockOnly: boolean;
  sort: 'relevance' | 'price-asc' | 'price-desc';
  stores: string[];
}

export interface BasketResult {
  items?: Array<{
    query?: string;
    best_offer?: { source?: string; title?: string; price_rub?: number | null; in_stock?: boolean | null; url?: string } | null;
    store_prices_rub?: Record<string, number>;
    sources_failed?: string[];
    warnings?: string[];
  }>;
  single_store_totals?: Array<{
    source?: string;
    complete_coverage?: boolean;
    total_rub?: number | null;
    item_prices_rub?: Record<string, number>;
    matched_items?: string[];
    missing_items?: string[];
  }>;
  best_single_store?: string | null;
  best_single_store_total_rub?: number | null;
  split_basket_total_rub?: number | null;
  split_complete?: boolean;
  split_missing_items?: string[];
  split_savings_rub?: number | null;
  warnings?: string[];
}


/** Live offers returned for one selected marketplace in the cart view. */
export interface BasketSourceOffersResponse {
  source: string;
  checkedAt: string;
  items: Array<{
    query: string;
    offers: Offer[];
    sourceOutcome?: SearchResult['sourceOutcomes'][number] | null;
    error?: string;
  }>;
}
