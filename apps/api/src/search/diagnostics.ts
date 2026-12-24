/** Internal offer-filter diagnostics. Never include queries, URLs, IDs, seller data, or credentials. */
export type OfferDiagnosticCode =
  | 'excluded_unknown_stock'
  | 'excluded_out_of_stock'
  | 'excluded_category_positive'
  | 'excluded_category_negative'
  | 'excluded_duplicate'
  | 'excluded_invalid_offer'
  | 'excluded_intent_filter'
  | 'accepted';

export type OfferIntentRejectionReason = 'budget_price_missing' | 'budget_price_invalid' | 'budget_price_not_rub' | 'budget_exceeded' | 'preferred_brand_mismatch';
export type OfferRejectionReason = OfferDiagnosticCode | OfferIntentRejectionReason;
export type DiagnosticStage = 'accepted' | 'rejected' | 'not_evaluated';

/** Bound per-request diagnostic volume independently of upstream payload size. */
export const MAX_SEARCH_DIAGNOSTIC_RECORDS = 250;

export interface OfferDiagnosticRecord {
  /** Source name only; sanitized before the record is created. */
  source: string;
  /** Position in the upstream offers array; not a product identifier. */
  index: number;
  /** Sanitized, bounded title for internal debugging; never sent in API DTOs. */
  originalTitle: string | null;
  normalizedTitle: string | null;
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
  /** Stable primary code for compatibility; rejectionReasons lists every failed gate. */
  code: OfferDiagnosticCode;
  rejectionReasons: OfferRejectionReason[];
}

export interface TextSearchDiagnostics {
  category: string | null;
  rawOfferCount: number;
  normalizedOfferCount: number;
  recordsTruncated: number;
  records: OfferDiagnosticRecord[];
}

export type TextSearchDiagnosticsSink = (diagnostics: TextSearchDiagnostics) => void;

/** Keep untrusted upstream source labels bounded and free of control characters. */
export function diagnosticSource(value: unknown): string {
  if (typeof value !== 'string') return 'unknown';
  const source = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{0,79}$/u.test(source)) return 'unknown';
  const credentialLike = /^(?:sk|pk|rk|ghp|github_pat|glpat|xox[baprs])[-_]/iu.test(source)
    || /^(?:akia|asia|aida|aroa)[a-z0-9]{16}$/iu.test(source)
    || /\b[a-z0-9_-]{20,}\.[a-z0-9_-]{20,}\.[a-z0-9_-]{10,}\b/iu.test(source)
    || /(?:^|[_.-])(?:api[_-]?key|access[_-]?(?:key|token)|auth|token|secret|password|passwd|credential|cookie|session(?:id|token)?)(?:$|[_.-])/iu.test(source)
    || /^[a-z0-9]{32,}$/iu.test(source);
  return credentialLike ? 'unknown' : source;
}

/**
 * Redact common PII and credential encodings before a marketplace title reaches
 * internal logs. Redactions replace whole matched values; no hashes or suffixes
 * are retained. URLs, seller fields, and raw payloads are never recorded.
 */
export function diagnosticTitle(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const title = value.slice(0, 2048).normalize('NFKC')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/giu, '[redacted-secret]')
    .replace(/\bBearer\s+[^\s,;]+/giu, '[redacted-secret]')
    .replace(/\b(?:AKIA|ASIA|AIDA|AROA)[A-Z0-9]{16}\b/giu, '[redacted-secret]')
    .replace(/(?:set[_ -]?cookie|cookie)\s*["']?\s*[:=]\s*[^|]*/giu, '[redacted-secret]')
    .replace(/(?:api[_ -]?key|access[_ -]?(?:key|token)|auth(?:[_ -]?token)?|client[_ -]?(?:secret|id)|secret[_ -]?key|private[_ -]?key|aws[_ -]?(?:access[_ -]?key(?:[_ -]?id)?|secret[_ -]?key)|account[_ -]?id|user[_ -]?id|session(?:[_ -]?(?:id|token))?|refresh[_ -]?token|id[_ -]?token|csrf|xsrf|password|passwd|credential|authorization|token|secret|key|парол\p{L}*|токен|ключ)\s*["']?\s*[:=]\s*["']?[^\s"',;}]+/giu, '[redacted-secret]')
    .replace(/\b(?:sk|pk|rk|ghp|github_pat|glpat|xox[baprs])[-_][A-Za-z0-9_-]{12,}\b/giu, '[redacted-secret]')
    .replace(/\b[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/gu, '[redacted-secret]')
    .replace(/(?:seller|продавец|contact|контакт|address|адрес|e-?mail|почта|email|telephone|phone|телефон|фио)\s*["']?\s*[:=]\s*[^;|]*/giu, '[redacted-personal]')
    .replace(/(?:listing[_ -]?id|product[_ -]?id|ad[_ -]?id|advert(?:isement)?[_ -]?id|sku|article[_ -]?id|артикул|номер\s+объявления)\s*["']?\s*[:=#-]?\s*[A-Za-z0-9_-]{3,}/giu, '[redacted-id]')
    .replace(/(?:https?|ftp):\/\/\S+|www\.\S+/giu, '[link]')
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[A-Z]{2,}/giu, '[redacted-email]')
    .replace(/(?<!\p{L})(?:\+?\d[\d\s().-]{7,}\d)(?!\p{L})/gu, '[redacted-phone]')
    // Long opaque tokens/identifiers are not useful for relevance diagnosis.
    .replace(/(?<![\p{L}\p{N}])[A-Za-z0-9_-]{24,}(?![\p{L}\p{N}])/gu, '[redacted-opaque]')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return title ? title.slice(0, 180) : null;
}

/** Deterministic title representation used only to explain normalization. */
export function diagnosticNormalizedTitle(value: unknown): string | null {
  return diagnosticTitle(value)?.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е') ?? null;
}
