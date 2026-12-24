import type { NormalizedOffer } from '../offers.js';
import type { MatchConfidence, MatchKind } from './types.js';
import { codeDigits } from './normalize.js';

/**
 * Evidence-based match classification. Exact is emitted only when a normalized
 * product code matches a code-bearing offer field (productId / variantId /
 * article / title). Upstream `cheapest_comparable` is a ranking and variant-
 * exclusion signal, not manufacturer-identity proof, so it never upgrades an
 * offer to `exact`. Everything else stays `unknown`. We never invent similarity scores,
 * popularity, or confidence numbers — `similar`/`alternative` are reserved
 * for classifications a future upstream capability can actually justify.
 */
export interface MatchContext {
  code?: string | null;
}

function codeMatchesOffer(code: string, offer: NormalizedOffer): boolean {
  const wanted = code.toLowerCase();
  const wantedDigits = codeDigits(code);
  const candidates = [
    offer.productId,
    offer.variantId,
    offer.article,
    offer.identity?.mpn,
    offer.identity?.gtin,
    offer.identity?.model,
    offer.identity?.nativeProductId,
  ].filter((value): value is string => typeof value === 'string' && value.length > 0);
  for (const candidate of candidates) {
    if (candidate.toLowerCase() === wanted) return true;
    if (wantedDigits.length >= 8 && codeDigits(candidate) === wantedDigits) return true;
  }
  return false;
}

export function classifyOffer(offer: NormalizedOffer, ctx: MatchContext): NormalizedOffer {
  let matchKind: MatchKind = 'unknown';
  let matchConfidence: MatchConfidence = 'unknown';
  let matchReason: string | null = null;

  if (ctx.code && codeMatchesOffer(ctx.code, offer)) {
    matchKind = 'exact';
    matchConfidence = 'high';
    matchReason = 'Артикул совпал с идентификатором в карточке предложения';
  } else if (ctx.code) {
    // A code was requested but this offer carries no matching identifier.
    // Say exactly that — if the card *does* carry an article (the common
    // case), claiming it is "not specified" would be false.
    matchConfidence = 'low';
    matchReason = 'Артикул из карточки не совпал с запрошенным — совпадение не подтверждено';
  } else if (offer.comparable) {
    // Upstream comparable is a ranking/variant-exclusion signal, not a full
    // manufacturer-identity proof. Keep it for cheapestComparable, but never
    // upgrade it to an exact same-product match.
    matchReason = 'Сопоставимо для ценового ранжирования по правилам источника; точная модель и комплектность не подтверждены';
  }

  return { ...offer, matchKind, matchReason, matchConfidence };
}

export function classifyOffers(offers: NormalizedOffer[], ctx: MatchContext): NormalizedOffer[] {
  return offers.map((offer) => classifyOffer(offer, ctx));
}

function comparableSearchText(value: string): string {
  return value.toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .replace(/ддр/g, 'ddr').replace(/ссд/g, 'ssd').replace(/хдд/g, 'hdd')
    .replace(/гб/g, 'gb').replace(/тб/g, 'tb').replace(/мб/g, 'mb')
    .replace(/ггц/g, 'ghz').replace(/мгц/g, 'mhz').replace(/гц/g, 'hz')
    .replace(/мач/g, 'mah').replace(/ме/g, 'iu').replace(/кг/g, 'kg').replace(/мл/g, 'ml')
    .replace(/капсул(?:а|ы)?/g, 'capsules').replace(/шт\.?/g, 'pcs').replace(/вт/g, 'w').replace(/квт/g, 'kw')
    .replace(/(\d)\s*(gb|tb|mb|kb|ghz|mhz|khz|hz|mah|iu|kg|mg|ml|cm|mm|w|kw|pcs|capsules)\b/gu, '$1 $2')
    .replace(/[-/.]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function hasUsedOrRefurbishedCondition(value: string): boolean {
  const text = comparableSearchText(value);
  const marker = /(?:^| )(?:восстановлен\p{L}*|витринн\p{L}*|уцененн?\p{L}*|б у|бывший в употреблении|после ремонт\p{L}*|refurbished|renewed|pre owned|used|open box)(?= |$)/u;
  for (const match of text.matchAll(new RegExp(marker.source, 'gu'))) {
    const before = text.slice(0, match.index ?? 0).trimEnd();
    if (!/(?:^| )не$/u.test(before)) return true;
  }
  return false;
}

/**
 * Prefer offers that actually state the model/SKU and numeric-unit constraints
 * present in the user's query. This is ranking evidence only: it never upgrades
 * matchKind or creates an exact/similar label. Ties retain source order.
 */
export function rankOffersByProtectedTerms<T extends NormalizedOffer>(
  offers: T[],
  terms: string[],
  options: { newConditionOnly?: boolean } = {},
): T[] {
  if ((terms.length === 0 && !options.newConditionOnly) || offers.length < 2) return offers;
  const normalizedTerms = terms.map(comparableSearchText).filter(Boolean);
  if (normalizedTerms.length === 0 && !options.newConditionOnly) return offers;
  return offers.map((offer, index) => {
    const evidence = comparableSearchText([
      offer.title,
      offer.brand ?? '',
      offer.identity?.brand ?? '',
      offer.identity?.model ?? '',
      offer.identity?.mpn ?? '',
      offer.identity?.gtin ?? '',
      offer.identity?.nativeProductId ?? '',
      offer.article ?? '',
      offer.productId ?? '',
      offer.variantId ?? '',
    ].join(' '));
    const matchesTerm = (term: string): boolean => {
      const needle = ` ${term} `;
      const start = ` ${evidence} `.indexOf(needle);
      if (start < 0) return false;
      const suffix = ` ${evidence} `.slice(start + needle.length);
      // If the requested model omits a known variant suffix, do not count a
      // different named variant (S24 vs S24 FE, Pro vs Pro Max) as evidence.
      return !/^(?:fe|lite|se|neo|fold|flip|pro|max|ultra|plus|mini|r)\s/u.test(suffix);
    };
    const matched = normalizedTerms.reduce((count, term) => count + (matchesTerm(term) ? 1 : 0), 0);
    const conditionConflict = options.newConditionOnly && hasUsedOrRefurbishedCondition(`${offer.title} ${offer.evidence?.condition ?? ''}`) ? 1 : 0;
    return { offer, index, matched, conditionConflict };
  }).sort((a, b) => a.conditionConflict - b.conditionConflict || b.matched - a.matched || a.index - b.index).map(({ offer }) => offer);
}
