export type SearchMode = 'text' | 'photo' | 'link' | 'sku';
export type ThemeMode = 'light' | 'dark' | 'system';
export type ViewKey = 'home' | 'favorites' | 'cart' | 'profile' | 'history';
export type MatchKind = 'exact' | 'similar' | 'alternative' | 'unknown';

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
}

export interface SearchResult {
  mode: SearchMode;
  query: string;
  offers: Offer[];
  cheapestComparable: Offer | null;
  sourceOutcomes: Array<{
    source: string;
    status: string;
    offersReturned?: number | null;
    elapsedMs?: number | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    observedAt?: string | null;
    [key: string]: unknown;
  }>;
  complete: boolean;
  totalOffers: number;
  warnings: string[];
  checkedAt: string;
  intent?: { maxPriceRub: number | null; preferredBrands: string[] };
  recognizedProduct?: { title: string; brand?: string | null; model?: string | null; category?: string | null; confidence?: string | null };
  sourceCard?: { source: string; title: string; priceRub: number | null; url: string | null; inStock: boolean | null };
  savingsRub?: number | null;
  savingsPct?: number | null;
}

export interface CartItem {
  offer: Offer;
  quantity: number;
  addedAt: string;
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
  items?: Array<{ query?: string; best_offer?: { source?: string; title?: string; price_rub?: number | null; url?: string }; sources_failed?: string[] }>;
  single_store_totals?: Array<{ source?: string; complete_coverage?: boolean; total_rub?: number | null; matched_items?: string[]; missing_items?: string[] }>;
  best_single_store?: string | null;
  best_single_store_total_rub?: number | null;
  split_basket_total_rub?: number | null;
  split_complete?: boolean;
  split_missing_items?: string[];
  split_savings_rub?: number | null;
  warnings?: string[];
}
