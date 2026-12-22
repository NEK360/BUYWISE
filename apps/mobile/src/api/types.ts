/** Raw shapes of the existing BUYWISE Fastify API (apps/api). Defensive: unknown fields tolerated. */
export interface RawOffer {
  id?: unknown;
  source?: unknown;
  marketplace?: unknown;
  store?: unknown;
  title?: unknown;
  name?: unknown;
  priceRub?: unknown;
  price_rub?: unknown;
  price?: unknown;
  url?: unknown;
  product_url?: unknown;
  link?: unknown;
  seller?: unknown;
  seller_name?: unknown;
  inStock?: unknown;
  in_stock?: unknown;
  available?: unknown;
  observedAt?: unknown;
  observed_at?: unknown;
  checked_at?: unknown;
  comparable?: unknown;
  is_comparable?: unknown;
  // Optional future fields (not in the current backend contract):
  imageUrl?: unknown;
  image_url?: unknown;
  images?: unknown;
  rating?: unknown;
  rating_count?: unknown;
  reviews?: unknown;
  ratingCount?: unknown;
  article?: unknown;
  sku?: unknown;
  matchKind?: unknown;
  match_kind?: unknown;
  matchReason?: unknown;
  match_reason?: unknown;
  deliveryText?: unknown;
  delivery?: unknown;
  brand?: unknown;
}

export interface RawSourceOutcome {
  source?: unknown;
  status?: unknown;
  elapsed_ms?: unknown;
  elapsedMs?: unknown;
  observed_at?: unknown;
  observedAt?: unknown;
  error_code?: unknown;
  errorCode?: unknown;
  retry_after_s?: unknown;
  retryAfterS?: unknown;
  [key: string]: unknown;
}

export interface RawSearchResponse {
  query?: unknown;
  offers?: unknown;
  cheapestComparable?: unknown;
  sourceOutcomes?: unknown;
  complete?: unknown;
  warnings?: unknown;
  checkedAt?: unknown;
  totalOffers?: unknown;
  intent?: { maxPriceRub?: unknown; preferredBrands?: unknown } | null;
}

export interface TextSearchRequest {
  query: string;
  sources?: string[];
  inStockOnly?: boolean;
}
