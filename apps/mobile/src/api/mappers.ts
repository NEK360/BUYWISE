import { stableOfferKey, type Offer, type OfferEvidence, type ProductIdentity, type RecognizedProduct, type SearchMode, type SearchResult, type SourceCardInfo, type SourceOutcome } from '../types/offer';
import type { RawOffer, RawSearchResponse, RawSourceOutcome } from './types';

type Rec = Record<string, unknown>;

const asRec = (v: unknown): Rec | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null;

const asStr = (...vals: unknown[]): string | null => {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
};

const asNum = (...vals: unknown[]): number | null => {
  for (const v of vals) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string') {
      const n = Number(v.replace(/[^\d.,-]/g, '').replace(',', '.'));
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
};

const asBool = (...vals: unknown[]): boolean | null => {
  for (const v of vals) if (typeof v === 'boolean') return v;
  return null;
};

const asStringArray = (...values: unknown[]): string[] => {
  for (const value of values) {
    if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === 'string');
  }
  return [];
};

const isRubleCurrency = (value: unknown): boolean => {
  if (typeof value !== 'string' || value.trim() === '') return false;
  return ['rub', 'rur', '₽', 'руб', 'руб.', 'рубль', 'рубля', 'рублей']
    .includes(value.trim().toLocaleLowerCase('ru-RU'));
};

const positiveAmount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

const nonNegativeAmount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

const mapIdentity = (value: unknown): ProductIdentity | null => {
  const item = asRec(value);
  if (!item) return null;
  const attributes = asRec(item.variantAttributes ?? item.variant_attributes);
  const variantAttributes = Object.fromEntries(Object.entries(attributes ?? {}).filter(([key, entry]) =>
    /^[a-z0-9_-]{1,40}$/i.test(key) && typeof entry === 'string' && entry.trim().length > 0,
  ).map(([key, entry]) => [key, (entry as string).trim().slice(0, 100)]));
  return {
    brand: asStr(item.brand) ?? '', model: asStr(item.model) ?? '', mpn: asStr(item.mpn) ?? '', gtin: asStr(item.gtin) ?? '',
    variantAttributes, nativeProductId: asStr(item.nativeProductId, item.native_product_id) ?? '', source: asStr(item.source) ?? '',
  };
};

const mapEvidence = (value: unknown): OfferEvidence | null => {
  const item = asRec(value);
  if (!item) return null;
  const identity = mapIdentity(item.identity);
  if (!identity) return null;
  return {
    source: asStr(item.source) ?? '', observedAt: asStr(item.observedAt, item.observed_at) ?? '',
    nativeId: asStr(item.nativeId, item.native_id) ?? '', identity, condition: asStr(item.condition) ?? '',
    availability: asStr(item.availability) ?? '', currency: asStr(item.currency) ?? '',
  };
};

const positiveRublePrice = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const cleaned = value
    .trim()
    .replace(/(?:₽|руб(?:\.?|лей|ля)?|RUB)/giu, '')
    .replace(/[\s\u00a0\u202f]/gu, '');
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(cleaned)) return null;
  const parsed = Number(cleaned.replace(',', '.'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

/** Only https store links are ever opened from the app (no credentials, no http downgrade). */
export function httpsUrlOrNull(value: unknown): string | null {
  const s = asStr(value);
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function mapOffer(raw: unknown, index = 0): Offer | null {
  const item = asRec(raw) as RawOffer | null;
  if (!item) return null;
  const title = asStr(item.title, item.name);
  if (!title) return null;
  const priceKind = asStr(item.priceKind, item.price_kind);
  const everydayPrice = priceKind === null || priceKind.toLowerCase() === 'regular';
  const rawPrice = everydayPrice
    ? item.priceRub ?? item.price_rub ?? item.everyday_price_rub ?? item.price
    : item.priceRub ?? item.price_rub ?? item.everyday_price_rub;
  const priceRub = isRubleCurrency(item.currency) ? positiveRublePrice(rawPrice) : null;
  const source = asStr(item.source, item.marketplace, item.store) ?? 'Магазин';
  const url = httpsUrlOrNull(item.url ?? item.product_url ?? item.link);
  const imageUrl = httpsUrlOrNull(item.imageUrl ?? item.image_url);
  const imagesArr = Array.isArray(item.images)
    ? item.images.map((i) => httpsUrlOrNull(i)).filter((i): i is string => Boolean(i))
    : [];
  const images = imageUrl ? [imageUrl, ...imagesArr.filter((i) => i !== imageUrl)] : imagesArr;
  const matchKindRaw = asStr(item.matchKind, item.match_kind);
  const matchKind =
    matchKindRaw === 'exact' || matchKindRaw === 'similar' || matchKindRaw === 'alternative' || matchKindRaw === 'unknown'
      ? (matchKindRaw as Offer['matchKind'])
      : null;
  const matchConfidenceRaw = asStr(item.matchConfidence, item.match_confidence);
  const matchConfidence =
    matchConfidenceRaw === 'high' || matchConfidenceRaw === 'medium' || matchConfidenceRaw === 'low' || matchConfidenceRaw === 'unknown'
      ? (matchConfidenceRaw as Offer['matchConfidence'])
      : null;
  const offer: Offer = {
    id: asStr(item.id) ?? `${source}|${url ?? title}|${index}`,
    stableKey: '',
    source,
    title,
    priceRub,
    url,
    seller: asStr(item.seller, item.seller_name),
    inStock: asBool(item.inStock, item.in_stock, item.available),
    observedAt: asStr(item.observedAt, item.observed_at, item.checked_at),
    comparable: item.comparable === true || item.is_comparable === true,
    imageUrl: images[0] ?? null,
    images,
    rating: asNum(item.rating),
    ratingCount: asNum(item.ratingCount, item.rating_count, item.reviews),
    article: asStr(item.article, item.sku),
    matchKind,
    matchConfidence,
    matchReason: asStr(item.matchReason, item.match_reason),
    deliveryText: asStr(item.deliveryText, item.delivery),
    priceKind,
    currency: asStr(item.currency),
    currencyExplicit: typeof item.currency_explicit === 'boolean' ? item.currency_explicit
      : typeof item.currencyExplicit === 'boolean' ? item.currencyExplicit : null,
    priceNative: positiveAmount(item.priceNative ?? item.price_native),
    priceWithSubscriptionRub: positiveAmount(item.priceWithSubscriptionRub ?? item.price_with_subscription_rub),
    customsDutyRub: nonNegativeAmount(item.customsDutyRub ?? item.customs_duty_rub),
    landedPriceRub: positiveAmount(item.landedPriceRub ?? item.landed_price_rub),
    customsRegime: asStr(item.customsRegime, item.customs_regime),
    unitPriceRub: positiveAmount(item.unitPriceRub ?? item.unit_price_rub),
    unitPriceUnit: ['kg', 'l', 'pcs'].includes(String(item.unitPriceUnit ?? item.unit_price_unit))
      ? (String(item.unitPriceUnit ?? item.unit_price_unit) as 'kg' | 'l' | 'pcs') : null,
    packageQuantity: positiveAmount(item.packageQuantity ?? item.package_quantity),
    brand: asStr(item.brand),
    productId: asStr(item.productId, item.product_id),
    variantId: asStr(item.variantId, item.variant_id),
    identity: mapIdentity(item.identity),
    evidence: mapEvidence(item.evidence),
  };
  offer.stableKey = stableOfferKey(offer);
  return offer;
}

export function mapSourceOutcome(raw: unknown): SourceOutcome | null {
  const item = asRec(raw) as RawSourceOutcome | null;
  if (!item) return null;
  const source = asStr(item.source);
  if (!source) return null;
  return {
    source,
    status: asStr(item.status),
    elapsedMs: asNum(item.elapsedMs, item.elapsed_ms),
    observedAt: asStr(item.observedAt, item.observed_at),
    errorCode: asStr(item.errorCode, item.error_code),
    reasonCode: asStr(item.reasonCode, item.reason_code),
    retryAfterS: asNum(item.retryAfterS, item.retry_after_s),
    offersReturned: asNum(item.offersReturned, item.offers_returned),
    errorMessage: asStr(item.errorMessage, item.error_message, item.message),
    detail: asStr(item.detail),
    warnings: Array.isArray(item.warnings) ? item.warnings.filter((warning): warning is string => typeof warning === 'string') : [],
    region: asStr(item.region),
    retryable: asBool(item.retryable),
    retryableNow: asBool(item.retryableNow, item.retryable_now),
    retryWhen: asStr(item.retryWhen, item.retry_when),
    userAction: asStr(item.userAction, item.user_action),
    requiresUserAction: asBool(item.requiresUserAction, item.requires_user_action),
    challengeType: asStr(item.challengeType, item.challenge_type),
  };
}

export function mapSearchResponse(raw: unknown): SearchResult {
  const body = (asRec(raw) ?? {}) as RawSearchResponse;
  const offersRaw = Array.isArray(body.offers) ? body.offers : [];
  const offers = offersRaw
    .map((o, i) => mapOffer(o, i))
    .filter((o): o is Offer => o !== null);
  const cheapest = mapOffer(body.cheapestComparable ?? null);
  if (cheapest) cheapest.comparable = true;
  const outcomes = Array.isArray(body.sourceOutcomes)
    ? body.sourceOutcomes.map(mapSourceOutcome).filter((o): o is SourceOutcome => o !== null)
    : [];
  const warnings = Array.isArray(body.warnings)
    ? body.warnings.filter((w): w is string => typeof w === 'string')
    : [];
  const brandsRaw = body.intent?.preferredBrands;
  const modeRaw = asStr(body.mode);
  const mode: SearchMode | null =
    modeRaw === 'text' || modeRaw === 'photo' || modeRaw === 'link' || modeRaw === 'sku' ? modeRaw : null;
  return {
    mode,
    recognizedProduct: mapRecognizedProduct(body.recognizedProduct),
    sourceCard: mapSourceCard(body.sourceCard),
    query: asStr(body.query) ?? '',
    offers,
    cheapest: mapOffer(body.cheapest),
    cheapestComparable: cheapest,
    priceSpreadRub: nonNegativeAmount(body.priceSpreadRub ?? body.price_spread_rub),
    sourcesQueried: asStringArray(body.sourcesQueried, body.sources_queried),
    sourcesOk: asStringArray(body.sourcesOk, body.sources_ok),
    serverVersion: asStr(body.serverVersion, body.server_version),
    sourceOutcomes: outcomes,
    complete: body.complete === true,
    warnings,
    checkedAt: asStr(body.checkedAt),
    maxPriceRub: asNum(body.intent?.maxPriceRub),
    preferredBrands: Array.isArray(brandsRaw)
      ? brandsRaw.filter((b): b is string => typeof b === 'string')
      : [],
  };
}

export function mapRecognizedProduct(raw: unknown): RecognizedProduct | null {
  const item = asRec(raw);
  if (!item) return null;
  const title = asStr(item.title);
  if (!title) return null;
  const confidenceRaw = asStr(item.confidence);
  return {
    title,
    brand: asStr(item.brand),
    model: asStr(item.model),
    category: asStr(item.category),
    visibleText: asStr(item.visibleText),
    confidence: confidenceRaw === 'high' || confidenceRaw === 'medium' || confidenceRaw === 'low' ? confidenceRaw : null,
  };
}

export function mapSourceCard(raw: unknown): SourceCardInfo | null {
  const item = asRec(raw);
  if (!item) return null;
  const source = asStr(item.source) ?? '';
  const title = asStr(item.title) ?? '';
  if (!source && !title) return null;
  const currency = asStr(item.currency);
  const priceRubRaw = isRubleCurrency(currency) ? positiveAmount(item.priceRub) : null;
  return {
    source,
    title,
    priceRub: priceRubRaw,
    priceNative: positiveAmount(item.priceNative),
    currency,
    priceKind: asStr(item.priceKind),
    observedAt: asStr(item.observedAt),
    url: httpsUrlOrNull(item.url),
    inStock: asBool(item.inStock),
  };
}
