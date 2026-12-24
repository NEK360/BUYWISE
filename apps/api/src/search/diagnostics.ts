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

export interface OfferDiagnosticRecord {
  /** Source name only; sanitized before the record is created. */
  source: string;
  /** Position in the upstream offers array; not a product identifier. */
  index: number;
  /** Eligibility for the returned offer list. */
  code: OfferDiagnosticCode;
  /** A listing can be accepted without a comparable RUB price. */
  priceCode?: 'excluded_invalid_price';
}

export interface TextSearchDiagnostics {
  category: string | null;
  rawOfferCount: number;
  normalizedOfferCount: number;
  records: OfferDiagnosticRecord[];
}

export type TextSearchDiagnosticsSink = (diagnostics: TextSearchDiagnostics) => void;

/** Keep untrusted upstream source labels bounded and free of control characters. */
export function diagnosticSource(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const source = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_.-]{0,79}$/u.test(source) ? source : 'unknown';
}
