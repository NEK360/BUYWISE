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
  everyday_price_rub?: unknown;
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
  matchConfidence?: unknown;
  match_confidence?: unknown;
  matchReason?: unknown;
  match_reason?: unknown;
  deliveryText?: unknown;
  delivery?: unknown;
  brand?: unknown;
  currency?: unknown;
  currency_explicit?: unknown;
  currencyExplicit?: unknown;
  priceKind?: unknown;
  price_kind?: unknown;
  priceNative?: unknown;
  price_native?: unknown;
  priceWithSubscriptionRub?: unknown;
  price_with_subscription_rub?: unknown;
  customsDutyRub?: unknown;
  customs_duty_rub?: unknown;
  landedPriceRub?: unknown;
  landed_price_rub?: unknown;
  customsRegime?: unknown;
  customs_regime?: unknown;
  unitPriceRub?: unknown;
  unit_price_rub?: unknown;
  unitPriceUnit?: unknown;
  unit_price_unit?: unknown;
  packageQuantity?: unknown;
  package_quantity?: unknown;
  productId?: unknown;
  product_id?: unknown;
  variantId?: unknown;
  variant_id?: unknown;
  identity?: unknown;
  evidence?: unknown;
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
  reason_code?: unknown;
  reasonCode?: unknown;
  retry_after_s?: unknown;
  retryAfterS?: unknown;
  offers_returned?: unknown;
  offersReturned?: unknown;
  message?: unknown;
  error_message?: unknown;
  detail?: unknown;
  warnings?: unknown;
  region?: unknown;
  retryable?: unknown;
  retryable_now?: unknown;
  retryableNow?: unknown;
  retry_when?: unknown;
  retryWhen?: unknown;
  user_action?: unknown;
  userAction?: unknown;
  requires_user_action?: unknown;
  requiresUserAction?: unknown;
  challenge_type?: unknown;
  challengeType?: unknown;
  [key: string]: unknown;
}

export interface RawRecognizedProduct {
  title?: unknown;
  brand?: unknown;
  model?: unknown;
  category?: unknown;
  visibleText?: unknown;
  confidence?: unknown;
}

export interface RawSourceCard {
  source?: unknown;
  title?: unknown;
  priceRub?: unknown;
  priceNative?: unknown;
  currency?: unknown;
  priceKind?: unknown;
  observedAt?: unknown;
  url?: unknown;
  inStock?: unknown;
}

export interface RawSearchResponse {
  mode?: unknown;
  recognizedProduct?: unknown;
  sourceCard?: unknown;
  savingsRub?: unknown;
  savingsPct?: unknown;
  query?: unknown;
  offers?: unknown;
  cheapest?: unknown;
  cheapestComparable?: unknown;
  priceSpreadRub?: unknown;
  price_spread_rub?: unknown;
  sourcesQueried?: unknown;
  sources_queried?: unknown;
  sourcesOk?: unknown;
  sources_ok?: unknown;
  serverVersion?: unknown;
  server_version?: unknown;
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

export interface LinkSearchRequest {
  url: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface CodeSearchRequest {
  code: string;
  storeHint?: string | null;
  sources?: string[];
  inStockOnly?: boolean;
}

export interface PhotoJobRequest {
  mode: 'photo';
  imageBase64: string;
  imageMimeType: string;
  sources?: string[];
  inStockOnly?: boolean;
}

export type JobSearchRequest =
  | { mode: 'text'; query: string; sources?: string[]; inStockOnly?: boolean }
  | LinkSearchRequest & { mode: 'link' }
  | CodeSearchRequest & { mode: 'sku' }
  | PhotoJobRequest;

export interface RawSearchJob {
  id?: unknown;
  mode?: unknown;
  status?: unknown;
  stage?: unknown;
  createdAt?: unknown;
  result?: unknown;
  error?: { code?: unknown; reasonCode?: unknown; message?: unknown } | null;
}

export interface FeatureAccessInfo {
  available: boolean;
  requiresSubscription: boolean;
  purchaseAvailable: boolean;
  reason: 'free' | 'entitled' | 'subscription_required' | 'entitlements_not_configured';
}

export interface FeatureAccessSnapshot {
  features: {
    photo_search: FeatureAccessInfo;
    link_search: FeatureAccessInfo;
  };
}
