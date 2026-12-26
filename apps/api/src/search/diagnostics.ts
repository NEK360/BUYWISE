import { UPSTREAM_CANONICAL_SOURCES, UPSTREAM_SOURCE_ALIASES } from './source-aliases.js';

/** Internal offer-filter diagnostics. Never include titles, URLs, IDs, or queries. */
export type OfferDiagnosticCode =
  | 'excluded_unknown_stock'
  | 'excluded_out_of_stock'
  | 'excluded_category_positive'
  | 'excluded_category_negative'
  | 'excluded_duplicate'
  | 'excluded_invalid_price'
  | 'excluded_invalid_offer'
  | 'excluded_intent_filter'
  | 'accepted';

export type OfferIntentRejectionReason =
  | 'budget_price_missing'
  | 'budget_price_invalid'
  | 'budget_price_not_rub'
  | 'budget_exceeded'
  | 'preferred_brand_mismatch';
export type OfferRejectionReason = OfferDiagnosticCode | OfferIntentRejectionReason;
export type DiagnosticStage = 'accepted' | 'rejected' | 'not_evaluated';

/** Bound per-request diagnostic volume independently of upstream payload size. */
export const MAX_SEARCH_DIAGNOSTIC_RECORDS = 250;

export interface OfferDiagnosticRecord {
  /** Source name only; sanitized before the record is created. */
  source: string;
  /** Position in the upstream offers array; not a product identifier. */
  index: number;
  /** Eligibility for the returned offer list. */
  code: OfferDiagnosticCode;
  /** A listing can be accepted without a comparable RUB price. */
  priceCode?: 'excluded_invalid_price';
  category: string | null;
  stock: boolean | null;
  priceRub: number | null;
  priceOutcome: 'valid_rub' | 'missing' | 'invalid' | 'not_rub';
  linkOutcome: 'valid_https' | 'missing' | 'rejected_non_https_or_credentialed';
  stages: {
    title: DiagnosticStage;
    offer: DiagnosticStage;
    duplicate: DiagnosticStage;
    intent: DiagnosticStage;
    stock: DiagnosticStage | 'unknown';
    category: DiagnosticStage;
    price: 'valid_rub' | 'missing' | 'invalid' | 'not_rub';
    link: 'valid_https' | 'missing' | 'rejected_non_https_or_credentialed';
    final: DiagnosticStage;
  };
  rejectionReasons: OfferRejectionReason[];
}

export interface TextSearchDiagnostics {
  category: string | null;
  rawOfferCount: number;
  normalizedOfferCount: number;
  recordsTruncated: number;
  coverageStatus?: 'complete' | 'truncated' | 'errors' | 'truncated_and_errors';
  upstreamTotalOffers?: number;
  receivedOffers?: number;
  upstreamOmittedOffers?: number;
  normalizedOffers?: number;
  acceptedOffers?: number;
  rejectedOffers?: number;
  returnedOffers?: number;
  truncationRetries?: number;
  sourceGroups?: Array<{ size: number; depth: number; split: boolean; omitted: number; received: number; failed?: boolean }>;
  records: OfferDiagnosticRecord[];
}

export type TextSearchDiagnosticsSink = (diagnostics: TextSearchDiagnostics) => void;

const DIAGNOSTIC_SOURCE_ALIASES = new Map(Object.entries(UPSTREAM_SOURCE_ALIASES).map(([alias, canonical]) => [
  alias.trim().toLocaleLowerCase('en-US').replace(/-/g, '_'), canonical,
]));

/**
 * Convert a diagnostic source label to a registered canonical ID. Unknown and
 * suspicious values are replaced wholesale; no fragment of an untrusted label
 * is retained. This affects logging only, never source routing or API results.
 */
export function diagnosticSource(value: unknown): string {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/u.test(value)) return 'unknown_source';
  const token = value.trim().toLocaleLowerCase('en-US').replace(/-/g, '_');
  if (!token || token.length > 80) return 'unknown_source';
  if (UPSTREAM_CANONICAL_SOURCES.has(token)) return token;
  const canonical = DIAGNOSTIC_SOURCE_ALIASES.get(token);
  return canonical && UPSTREAM_CANONICAL_SOURCES.has(canonical) ? canonical : 'unknown_source';
}
