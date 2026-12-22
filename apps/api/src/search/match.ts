import type { NormalizedOffer } from '../offers.js';
import type { MatchConfidence, MatchKind } from './types.js';
import { codeDigits } from './normalize.js';

/**
 * Evidence-based match classification. The only "exact" verdicts we ever emit:
 *  - the upstream comparer marked the offer comparable (`comparable === true`,
 *    i.e. cheapest_comparable semantics from compare-connector), or
 *  - a normalized product code matches a code-bearing offer field
 *    (productId / variantId / article / title).
 * Everything else stays `unknown`. We never invent similarity scores,
 * popularity, or confidence numbers — `similar`/`alternative` are reserved
 * for classifications a future upstream capability can actually justify.
 */
export interface MatchContext {
  code?: string | null;
}

const CODE_FIELDS: Array<keyof NormalizedOffer> = ['productId', 'variantId', 'article'];

function codeMatchesOffer(code: string, offer: NormalizedOffer): boolean {
  const wanted = code.toLowerCase();
  const wantedDigits = codeDigits(code);
  const candidates = [
    ...CODE_FIELDS.map((f) => offer[f]),
    offer.title,
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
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

  if (offer.comparable) {
    matchKind = 'exact';
    matchConfidence = 'high';
    matchReason = 'Сервис сравнения подтвердил, что это тот же товар';
  } else if (ctx.code && codeMatchesOffer(ctx.code, offer)) {
    matchKind = 'exact';
    matchConfidence = 'high';
    matchReason = 'Артикул совпал с идентификатором в карточке предложения';
  } else if (ctx.code) {
    // A code was requested but this offer carries no matching identifier.
    // Say exactly that — if the card *does* carry an article (the common
    // case), claiming it is "not specified" would be false.
    matchConfidence = 'low';
    matchReason = 'Артикул из карточки не совпал с запрошенным — совпадение не подтверждено';
  }

  return { ...offer, matchKind, matchReason, matchConfidence };
}

export function classifyOffers(offers: NormalizedOffer[], ctx: MatchContext): NormalizedOffer[] {
  return offers.map((offer) => classifyOffer(offer, ctx));
}
