import type { NormalizedOffer } from '../offers.js';

/**
 * Unified search contract (Stage 3). One request shape per mode, one response
 * envelope for every mode. The pre-existing POST /api/search (text) keeps its
 * exact response keys; `mode` is the only additive field there.
 */
export type SearchMode = 'text' | 'photo' | 'link' | 'sku';

export type MatchKind = 'exact' | 'similar' | 'alternative' | 'unknown';
export type MatchConfidence = 'high' | 'medium' | 'low' | 'unknown';

/** Product hypothesis produced by the vision step of photo search. */
export interface RecognizedProduct {
  title: string;
  brand: string | null;
  model: string | null;
  category: string | null;
  visibleText: string | null;
  /** Self-reported by the provider; surfaced verbatim, never upgraded by us. */
  confidence: 'high' | 'medium' | 'low';
}

/** The product card read from the user-supplied URL (link mode). */
export interface SourceCardInfo {
  source: string;
  title: string;
  priceRub: number | null;
  priceNative: number | null;
  currency: string | null;
  priceKind: string | null;
  observedAt: string | null;
  url: string;
  inStock: boolean | null;
}

/** Canonical per-source upstream outcome (Stage 5.1 normalization). */
export interface SourceOutcomeInfo {
  source: string;
  /** Normalized upstream status: no_offers means the source responded but returned no product offers. */
  status: string;
  offersReturned: number | null;
  elapsedMs: number | null;
  errorCode: string | null;
  /** Stable public errorCode plus detailed internal MCP classification, when applicable. */
  reasonCode: string | null;
  errorMessage: string | null;
  retryAfterS: number | null;
  observedAt: string | null;
  detail: string | null;
  warnings: string[];
  region: string | null;
  retryable: boolean | null;
  retryableNow: boolean | null;
  retryWhen: string | null;
  userAction: string | null;
  requiresUserAction: boolean | null;
  challengeType: string | null;
  /** Opaque retained-browser handoff. Never treat this ID as a credential. */
  handoffId: string | null;
  handoffExpiresAt: string | null;
}

export interface SearchResponse {
  mode: SearchMode;
  query: string;
  offers: NormalizedOffer[];
  cheapest: NormalizedOffer | null;
  cheapestComparable: NormalizedOffer | null;
  priceSpreadRub: number | null;
  sourceOutcomes: SourceOutcomeInfo[];
  sourcesQueried: string[];
  sourcesOk: string[];
  complete: boolean;
  totalOffers: number;
  coverageStatus?: 'complete' | 'truncated' | 'errors' | 'truncated_and_errors';
  upstreamTotalOffers?: number;
  receivedOffers?: number;
  upstreamOmittedOffers?: number;
  normalizedOffers?: number;
  acceptedOffers?: number;
  rejectedOffers?: number;
  returnedOffers?: number;
  truncationRetries?: number;
  warnings: string[];
  serverVersion: string | null;
  checkedAt: string;
  /** Text mode only (legacy intent fields, unchanged since Stage 1). */
  intent?: { maxPriceRub: number | null; preferredBrands: string[] };
  /** Photo mode only: what the vision step thinks is in the picture. */
  recognizedProduct?: RecognizedProduct;
  /** Link mode only: the card behind the supplied URL. */
  sourceCard?: SourceCardInfo;
  /** Link mode only: upstream-computed savings vs the source card, when known. */
  savingsRub?: number | null;
  savingsPct?: number | null;
}

export interface CommonSearchOptions {
  sources?: string[];
  inStockOnly?: boolean;
}

export interface TextSearchRequest extends CommonSearchOptions {
  mode: 'text';
  query: string;
}

export interface LinkSearchRequest extends CommonSearchOptions {
  mode: 'link';
  url: string;
}

export interface CodeSearchRequest extends CommonSearchOptions {
  mode: 'sku';
  code: string;
  storeHint?: string | null;
}

export interface PhotoSearchRequest extends CommonSearchOptions {
  mode: 'photo';
  imageBase64: string;
  imageMimeType: string;
}

export type SearchRequest = TextSearchRequest | LinkSearchRequest | CodeSearchRequest | PhotoSearchRequest;

/** Machine-readable failure crossing the pipeline boundary into HTTP mapping. */
export class SearchPipelineError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'SearchPipelineError';
    this.status = status;
    this.code = code;
  }
}

export const notConfiguredError = (): SearchPipelineError =>
  new SearchPipelineError(503, 'mcp_not_configured', 'MCP-поиск не настроен. Добавьте конфигурацию ru-marketplace-mcp для получения реальных цен.');

export const unavailableError = (): SearchPipelineError =>
  new SearchPipelineError(502, 'marketplace_unavailable', 'Не удалось получить ответ от сервиса сравнения. Попробуйте ещё раз позже.');
