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
