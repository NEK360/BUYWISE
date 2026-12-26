import type { CommonSearchOptions } from './types.js';

/** Raised for client-correctable input problems; routes map it to HTTP 400. */
export class SearchValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SearchValidationError';
    this.code = code;
  }
}

/** Collapse whitespace exactly like the legacy text path (parseIntent). */
export function normalizeSearchText(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

/**
 * Validate/normalize a user-supplied product code (article, SKU, GTIN, ISBN...).
 * We only remove whitespace that cannot be part of a code and bound the length;
 * checksum validation stays upstream (compare-connector code_lookup) so there
 * is exactly one authority for identifier math.
 */
export function normalizeProductCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[\s\u00A0]/g, '');
  if (cleaned.length < 3 || cleaned.length > 64) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_/]*$/.test(cleaned)) return null;
  return cleaned;
}

/** Digit-only projection used for code-equality evidence (e.g. "1 234 567" vs "1234567"). */
export function codeDigits(code: string): string {
  return code.replace(/\D/g, '');
}

/**
 * Shared `sources`/`inStockOnly` validation. Messages intentionally match the
 * pre-Stage-3 /api/search errors so existing clients see no change.
 */
export function parseCommonOptions(body: Record<string, unknown>): CommonSearchOptions {
  const { sources, inStockOnly } = body;
  if (sources !== undefined && (!Array.isArray(sources) || sources.length === 0 || sources.some((s) => typeof s !== 'string' || s.length > 80))) {
    throw new SearchValidationError('invalid_sources', 'Выберите хотя бы один источник или не ограничивайте поиск источниками.');
  }
  if (inStockOnly !== undefined && typeof inStockOnly !== 'boolean') {
    throw new SearchValidationError('invalid_filter', 'Некорректный фильтр наличия.');
  }
  return {
    ...(Array.isArray(sources) && sources.length ? { sources: sources as string[] } : {}),
    // Unknown availability remains visible by default; only an explicit user filter narrows upstream results.
    inStockOnly: inStockOnly === true,
  };
}

/** Upstream compare_prices caps `query` at 200 chars; truncate instead of failing. */
export function capUpstreamQuery(query: string): string {
  const trimmed = query.trim();
  if (trimmed.length <= 200) return trimmed;
  // Slice by code points: a UTF-16 slice can split a surrogate pair and emit
  // a lone surrogate into the upstream JSON query.
  return [...trimmed].slice(0, 200).join('').trim();
}
