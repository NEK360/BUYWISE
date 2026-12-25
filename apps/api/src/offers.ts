import { MAX_SEARCH_DIAGNOSTIC_RECORDS, diagnosticSource, type OfferDiagnosticRecord, type OfferIntentRejectionReason } from './search/diagnostics.js';

export type JsonObject = Record<string, unknown>;

export type ProductIdentityInfo = {
  brand: string;
  model: string;
  mpn: string;
  gtin: string;
  variantAttributes: Record<string, string>;
  nativeProductId: string;
  source: string;
};

export type NormalizedOffer = {
  id: string;
  source: string;
  title: string;
  priceRub: number | null;
  url: string | null;
  seller: string | null;
  inStock: boolean | null;
  observedAt: string | null;
  comparable: boolean;
  // Additive fields (Stage 3): surfaced only when the upstream offer actually
  // reports them; null means "not reported", never an invented value.
  imageUrl: string | null;
  /** Additional source-provided images; omitted when only one safe URL exists. */
  images?: string[];
  rating: number | null;
  ratingCount: number | null;
  brand: string | null;
  productId: string | null;
  variantId: string | null;
  article: string | null;
  currency: string | null;
  /** Upstream provenance signal; null for legacy or malformed payloads. */
  currencyExplicit: boolean | null;
  priceKind: string | null;
  priceNative: number | null;
  priceWithSubscriptionRub: number | null;
  customsDutyRub: number | null;
  landedPriceRub: number | null;
  customsRegime: string | null;
  unitPriceRub: number | null;
  unitPriceUnit: 'kg' | 'l' | 'pcs' | null;
  packageQuantity: number | null;
  identity: ProductIdentityInfo | null;
  evidence: {
    source: string;
    observedAt: string;
    nativeId: string;
    identity: ProductIdentityInfo;
    condition: string;
    availability: string;
    currency: string;
  } | null;
  // Set later by search/match.ts classification. Absent = not classified.
  matchKind?: 'exact' | 'similar' | 'alternative' | 'unknown';
  matchReason?: string | null;
  matchConfidence?: 'high' | 'medium' | 'low' | 'unknown';
};

const asObject = (value: unknown): JsonObject | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null;
const str = (...values: unknown[]): string | null => {
  for (const value of values) if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
};
const price = (...values: unknown[]): number | null => {
  for (const value of values) {
    if (typeof value === 'number') {
      if (Number.isFinite(value) && value > 0) return value;
      continue;
    }
    if (typeof value !== 'string') continue;
    // Accept explicit, unambiguous RUB display strings; do not strip arbitrary
    // characters (which turned values like "1.2K" into a plausible 12 ₽).
    const cleaned = value
      .trim()
      .replace(/(?:₽|руб(?:\.?|лей|ля)?|RUB)/giu, '')
      .replace(/[\s\u00a0\u202f]/gu, '');
    if (!/^\d+(?:[,.]\d{1,2})?$/.test(cleaned)) continue;
    const parsed = Number(cleaned.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
};

const rubleCurrency = (value: unknown): boolean => {
  if (typeof value !== 'string' || value.trim() === '') return false;
  return ['rub', 'rur', '₽', 'руб', 'руб.', 'рубль', 'рубля', 'рублей']
    .includes(value.trim().toLocaleLowerCase('ru-RU'));
};
const positiveAmount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
const nonNegativeAmount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const identityInfo = (value: unknown): ProductIdentityInfo | null => {
  const item = asObject(value);
  if (!item) return null;
  const rawVariants = asObject(item.variant_attributes);
  const variantAttributes = Object.fromEntries(
    Object.entries(rawVariants ?? {}).filter((entry): entry is [string, string] =>
      /^[a-z0-9_-]{1,40}$/i.test(entry[0]) && typeof entry[1] === 'string' && entry[1].trim().length > 0,
    ).map(([key, variant]) => [key, variant.trim().slice(0, 100)]),
  );
  return {
    brand: str(item.brand) ?? '',
    model: str(item.model) ?? '',
    mpn: str(item.mpn) ?? '',
    gtin: str(item.gtin) ?? '',
    variantAttributes,
    nativeProductId: str(item.native_product_id, item.nativeProductId) ?? '',
    source: str(item.source) ?? '',
  };
};

const httpsOnly = (value: string | null): string | null => {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.toString() : null;
  } catch {
    return null;
  }
};

/**
 * Image URLs are not product URLs: Yandex may expose the public image CDN as
 * HTTP in an otherwise valid marketplace payload. Upgrade only that verified
 * CDN host to HTTPS; reject every other HTTP host rather than allowing mixed
 * content or guessing that an arbitrary host supports TLS.
 */
const IMAGE_CONTAINER_KEYS = new Set([
  'image', 'imageurl', 'imageurls', 'images', 'picture', 'pictures', 'photo', 'photos',
  'thumbnail', 'thumbnails', 'thumb', 'preview', 'previews', 'gallery', 'tileimage',
]);
const IMAGE_VALUE_KEYS = new Set([
  'url', 'src', 'href', 'link', 'original', 'large', 'medium', 'small', 'full', 'highres',
  'imageurl', 'image_url', 'thumbnail', 'preview',
]);
const MAX_PRODUCT_IMAGES = 12;
const IMAGE_FIELD_PATTERN = /(?:^|[_-])(?:image|img|photo|picture|pic|thumbnail|thumb|preview|gallery|tileimage|coverimage)(?:$|[_-])/i;
const IMAGE_FIELD_TOKEN_PATTERN = /^(?:image|img|photo|picture|pic|thumbnail|thumb|preview|gallery|tileimage|coverimage)(?:url|urls|src|source|link|href|path|file|files|list|items|data)?$/i;
const IMAGE_EXCLUDED_FIELD_PATTERN = /(?:avatar|seller|merchant|shop|logo|icon|badge|author|review|video)/i;

/**
 * Extract only URLs nested under explicitly image-named fields. Marketplace
 * payloads differ in naming and nesting; accept common image/photo/media keys
 * while refusing seller branding, avatars, logos, descriptions and arbitrary
 * links. This is source-agnostic: no marketplace hostname is hard-coded.
 */
export function collectImageUrls(...values: unknown[]): string[] {
  const unique = new Set<string>();
  const addUrl = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim() || unique.size >= MAX_PRODUCT_IMAGES) return;
    const raw = value.trim().startsWith('//') ? `https:${value.trim()}` : value.trim();
    try {
      const parsed = new URL(raw);
      if (parsed.username || parsed.password) return;
      if (parsed.protocol === 'http:' && parsed.hostname.toLowerCase() === 'avatars.mds.yandex.net') {
        parsed.protocol = 'https:';
      }
      if (parsed.protocol !== 'https:') return;
      if (/\\.(?:mp4|webm|mov|m3u8)(?:$|[?#])/i.test(parsed.pathname + parsed.search)) return;
      unique.add(parsed.toString());
    } catch {
      // Invalid, relative, or unsupported image values are not exposed.
    }
  };
  const visit = (value: unknown, depth: number, imageContext: boolean): void => {
    if (depth > 5 || unique.size >= MAX_PRODUCT_IMAGES || value == null) return;
    if (typeof value === 'string') {
      if (imageContext) addUrl(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 30)) visit(item, depth + 1, imageContext);
      return;
    }
    if (typeof value !== 'object') return;
    for (const [rawKey, nested] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
      const key = rawKey.toLowerCase().replace(/[-_\\s]/g, '');
      const imageField = !IMAGE_EXCLUDED_FIELD_PATTERN.test(key)
        && (IMAGE_CONTAINER_KEYS.has(key) || IMAGE_FIELD_TOKEN_PATTERN.test(key) || IMAGE_FIELD_PATTERN.test(rawKey));
      if (imageField) visit(nested, depth + 1, true);
      else if (imageContext && (IMAGE_VALUE_KEYS.has(key) || key === 'items' || key === 'data' || key === 'content')) {
        visit(nested, depth + 1, true);
      }
    }
  };

  for (const value of values) visit(value, 0, true);
  return [...unique];
}

const ratingValue = (value: unknown): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 5) return null;
  return value;
};

const countValue = (value: unknown): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
};

export function normalizeOffer(value: unknown, index = 0): NormalizedOffer | null {
  const item = asObject(value);
  if (!item) return null;
  const title = str(item.title, item.name, item.product_title, item.product_name, item.name_with_variant);
  if (!title) return null;
  const currency = str(item.currency);
  const priceKind = str(item.price_kind, item.priceKind);
  const everydayPrice = priceKind === null || priceKind.toLowerCase() === 'regular';
  const reportedPrice = everydayPrice
    ? [item.price_rub, item.everyday_price_rub, item.price, item.current_price_rub]
    : [item.price_rub, item.everyday_price_rub];
  const priceRub = rubleCurrency(item.currency) ? price(...reportedPrice) : null;
  const source = str(item.source, item.marketplace, item.store, item.source_name) ?? 'Магазин';
  // Only https product links leave the API (no http downgrade, no credentials,
  // no exotic schemes a client might open blindly).
  const url = httpsOnly(str(item.url, item.product_url, item.link, item.href));
  const seller = str(item.seller, item.seller_name, item.shop_name, item.merchant, item.supplier);
  const inStock = typeof item.in_stock === 'boolean' ? item.in_stock
    : typeof item.available === 'boolean' ? item.available
      : typeof item.stock === 'boolean' ? item.stock : null;
  const observedAt = str(item.observed_at, item.checked_at, item.fetched_at);
  const productId = str(item.product_id, item.productId);
  const variantId = str(item.variant_id, item.variantId);
  const identity = identityInfo(item.identity);
  const evidenceRaw = asObject(item.evidence);
  const evidenceIdentity = evidenceRaw ? identityInfo(evidenceRaw.identity) : null;
  const evidence = evidenceRaw && evidenceIdentity ? {
    source: str(evidenceRaw.source) ?? '',
    observedAt: str(evidenceRaw.observed_at, evidenceRaw.observedAt) ?? '',
    nativeId: str(evidenceRaw.native_id, evidenceRaw.nativeId) ?? '',
    identity: evidenceIdentity,
    condition: str(evidenceRaw.condition) ?? '',
    availability: str(evidenceRaw.availability) ?? '',
    currency: str(evidenceRaw.currency) ?? '',
  } : null;
  const unitPriceUnit = str(item.unit_price_unit, item.unitPriceUnit);
  const imageUrls = collectImageUrls(
    item.image_url, item.imageUrl, item.image, item.picture, item.tileImage, item.tile_image,
    item.image_urls, item.imageUrls, item.images, item.pictures, item.photo, item.photos,
    item.thumbnail, item.thumbnails, item.thumb, item.preview, item.previews, item.gallery,
  );
  return {
    id: [source.toLowerCase(), url ?? title.toLowerCase(), priceRub ?? 'unknown', index].join(':'),
    source,
    title,
    priceRub,
    url,
    seller,
    inStock,
    observedAt,
    comparable: item.is_comparable === true || item.comparable === true,
    imageUrl: imageUrls[0] ?? null,
    ...(imageUrls.length > 1 ? { images: imageUrls } : {}),
    rating: ratingValue(item.rating),
    ratingCount: countValue(item.rating_count ?? item.ratingCount),
    brand: str(item.brand),
    productId,
    variantId,
    article: str(item.article, item.sku) ?? productId,
    currency,
    currencyExplicit: typeof item.currency_explicit === 'boolean' ? item.currency_explicit : null,
    priceKind,
    priceNative: positiveAmount(item.price_native ?? item.priceNative),
    priceWithSubscriptionRub: positiveAmount(item.price_with_subscription_rub ?? item.priceWithSubscriptionRub),
    customsDutyRub: nonNegativeAmount(item.customs_duty_rub ?? item.customsDutyRub),
    landedPriceRub: positiveAmount(item.landed_price_rub ?? item.landedPriceRub),
    customsRegime: str(item.customs_regime, item.customsRegime),
    unitPriceRub: positiveAmount(item.unit_price_rub ?? item.unitPriceRub),
    unitPriceUnit: unitPriceUnit === 'kg' || unitPriceUnit === 'l' || unitPriceUnit === 'pcs' ? unitPriceUnit : null,
    packageQuantity: positiveAmount(item.package_quantity ?? item.packageQuantity),
    identity,
    evidence,
  };
}

export interface CollectedOffers {
  offers: NormalizedOffer[];
  /** Raw array position for each normalized offer; kept out of API DTOs. */
  rawIndexByOffer: Map<NormalizedOffer, number>;
  diagnostics: OfferDiagnosticRecord[];
  diagnosticsTruncated: number;
}

export function collectOffersWithDiagnostics(payload: unknown): CollectedOffers {
  const root = asObject(payload);
  if (!root) return { offers: [], rawIndexByOffer: new Map(), diagnostics: [], diagnosticsTruncated: 0 };
  const items = Array.isArray(root.offers) ? root.offers : [];
  const offers: NormalizedOffer[] = [];
  const rawIndexByOffer = new Map<NormalizedOffer, number>();
  const diagnostics: OfferDiagnosticRecord[] = [];
  let diagnosticsSeen = 0;
  const seen = new Set<string>();
  const pushDiagnostic = (record: OfferDiagnosticRecord): void => {
    diagnosticsSeen += 1;
    if (diagnostics.length < MAX_SEARCH_DIAGNOSTIC_RECORDS) diagnostics.push(record);
  };
  items.forEach((item, index) => {
    const raw = asObject(item);
    const rawTitle = raw ? str(raw.title, raw.name, raw.product_title, raw.product_name, raw.name_with_variant) : null;
    const rawSource = raw
      ? [raw.source, raw.marketplace, raw.store, raw.source_name].find((value) => typeof value === 'string' && value.trim().length > 0)
      : null;
    const rawCurrency = raw ? str(raw.currency) : null;
    const rawPriceKind = raw ? str(raw.price_kind, raw.priceKind) : null;
    const rawPriceValues = raw ? rawPriceKind !== null && rawPriceKind.toLowerCase() !== 'regular'
      ? [raw.price_rub, raw.everyday_price_rub]
      : [raw.price_rub, raw.everyday_price_rub, raw.price, raw.current_price_rub] : [];
    const hasReportedPrice = !rawPriceValues.every((value) => value === undefined || value === null || value === '');
    const priceOutcome: OfferDiagnosticRecord['priceOutcome'] = !hasReportedPrice ? 'missing'
      : rawCurrency && !rubleCurrency(rawCurrency) ? 'not_rub'
        : !rubleCurrency(rawCurrency) ? 'invalid'
          : rawPriceValues.some((value) => price(value) !== null) ? 'valid_rub' : 'invalid';
    const rawLink = raw ? str(raw.url, raw.product_url, raw.link, raw.href) : null;
    const linkOutcome: OfferDiagnosticRecord['linkOutcome'] = !rawLink ? 'missing'
      : httpsOnly(rawLink) ? 'valid_https' : 'rejected_non_https_or_credentialed';
    const stock = raw ? (typeof raw.in_stock === 'boolean' ? raw.in_stock
      : typeof raw.available === 'boolean' ? raw.available
        : typeof raw.stock === 'boolean' ? raw.stock : null) : null;
    const baseRecord = (code: OfferDiagnosticRecord['code'], stages: OfferDiagnosticRecord['stages'], priceRub: number | null = null): OfferDiagnosticRecord => ({
      source: diagnosticSource(rawSource), index, category: null, stock, priceRub, priceOutcome, linkOutcome,
      stages, code, rejectionReasons: code === 'accepted' ? [] : [code],
    });
    const offer = normalizeOffer(item, index);
    if (!offer) {
      pushDiagnostic(baseRecord('excluded_invalid_offer', {
        title: rawTitle ? 'accepted' : 'rejected', offer: 'rejected', duplicate: 'not_evaluated',
        intent: 'not_evaluated', stock: 'not_evaluated', category: 'not_evaluated',
        price: priceOutcome, link: linkOutcome, final: 'rejected',
      }));
      return;
    }
    const source = offer.source.toLocaleLowerCase('ru-RU');
    // Only collapse duplicates when the source supplies a listing URL or a
    // stable product/variant identifier. Equal titles and prices alone do not
    // establish that two marketplace listings are the same offer.
    const listing = offer.url
      ? `url:${offer.url.toLocaleLowerCase('ru-RU')}|${offer.priceRub ?? ''}`
      : offer.productId
        ? `id:${offer.productId}|${offer.variantId ?? ''}|${offer.priceRub ?? ''}`
        : null;
    if (listing !== null) {
      const key = `${source}|${listing}`;
      if (seen.has(key)) {
        const duplicate = baseRecord('excluded_duplicate', {
          title: 'accepted', offer: 'accepted', duplicate: 'rejected', intent: 'not_evaluated',
          stock: 'not_evaluated', category: 'not_evaluated', price: priceOutcome, link: linkOutcome, final: 'rejected',
        }, offer.priceRub);
        pushDiagnostic(duplicate);
        return;
      }
      seen.add(key);
    }
    offers.push(offer);
    rawIndexByOffer.set(offer, index);
    const accepted = baseRecord('accepted', {
      title: rawTitle ? 'accepted' : 'rejected', offer: 'accepted', duplicate: 'accepted', intent: 'not_evaluated',
      stock: 'not_evaluated', category: 'not_evaluated', price: priceOutcome, link: linkOutcome, final: 'not_evaluated',
    }, offer.priceRub);
    if (offer.priceRub === null) accepted.priceCode = 'excluded_invalid_price';
    pushDiagnostic(accepted);
  });
  return { offers, rawIndexByOffer, diagnostics, diagnosticsTruncated: Math.max(0, diagnosticsSeen - diagnostics.length) };
}

export function collectOffers(payload: unknown): NormalizedOffer[] {
  return collectOffersWithDiagnostics(payload).offers;
}

function sameListing(left: NormalizedOffer, right: NormalizedOffer): boolean {
  if (left.source.toLocaleLowerCase('ru-RU') !== right.source.toLocaleLowerCase('ru-RU') || left.priceRub !== right.priceRub) return false;
  if (left.url && right.url) return left.url.toLocaleLowerCase('ru-RU') === right.url.toLocaleLowerCase('ru-RU');
  return Boolean(left.productId && right.productId
    && left.productId === right.productId
    && (left.variantId ?? '') === (right.variantId ?? ''));
}

export function promoteComparableOffer(offers: NormalizedOffer[], candidate: NormalizedOffer | null): NormalizedOffer[] {
  if (!candidate) return offers;
  const comparable = { ...candidate, comparable: true };
  const rest = offers.filter((offer) => !sameListing(offer, candidate));
  if (rest.length === offers.length && !candidate.url && !candidate.productId) {
    // Without a URL or ID sameListing cannot match the candidate to its own
    // copy in `offers`. Drop exactly one field-for-field twin, never several.
    const twin = rest.findIndex((offer) => !offer.url && !offer.productId
      && offer.source === candidate.source && offer.title === candidate.title && offer.priceRub === candidate.priceRub
      && offer.seller === candidate.seller && offer.variantId === candidate.variantId);
    if (twin >= 0) rest.splice(twin, 1);
  }
  return [comparable, ...rest];
}

const PREFERRED_BRAND_TOKENS: Record<string, string[]> = {
  Apple: ['apple', 'iphone', 'айфон'], Samsung: ['samsung', 'самсунг', 'galaxy', 'галакси'],
  Xiaomi: ['xiaomi', 'сяоми', 'ксиоми', 'redmi', 'poco'], Huawei: ['huawei', 'хуавей'],
  Honor: ['honor', 'хонор'], Google: ['google', 'pixel', 'пиксель'], Sony: ['sony', 'сони'],
  Lenovo: ['lenovo', 'леново'], ASUS: ['asus', 'асус'], Bosch: ['bosch', 'бош'], LG: ['lg'],
};

/** Explain existing price/brand intent gates without recording requested values. */
export function offerIntentRejectionReasons(
  offer: NormalizedOffer,
  maxPriceRub: number | null,
  preferredBrands: string[],
): OfferIntentRejectionReason[] {
  const reasons: OfferIntentRejectionReason[] = [];
  if (maxPriceRub !== null) {
    if (offer.priceRub === null) reasons.push('budget_price_missing');
    else if (offer.priceRub > maxPriceRub) reasons.push('budget_exceeded');
  }
  if (preferredBrands.length) {
    const title = offer.title.toLocaleLowerCase('ru-RU');
    const matchesPreferredBrand = preferredBrands.some((brand) =>
      (PREFERRED_BRAND_TOKENS[brand] ?? [brand.toLowerCase()]).some((token) => title.includes(token)),
    );
    if (!matchesPreferredBrand) reasons.push('preferred_brand_mismatch');
  }
  return reasons;
}

export function filterOffers(
  offers: NormalizedOffer[],
  maxPriceRub: number | null,
  preferredBrands: string[],
): NormalizedOffer[] {
  return offers.filter((offer) => offerIntentRejectionReasons(offer, maxPriceRub, preferredBrands).length === 0);
}

export function findField(payload: unknown, ...keys: string[]): unknown {
  const object = asObject(payload);
  if (!object) return undefined;
  for (const key of keys) if (key in object) return object[key];
  return undefined;
}
