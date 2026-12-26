import type { CartItem, CartPriceTracking, Offer, PriceDropNotification } from './types';

const normalizedIdentity = (value: string | null | undefined) => (value ?? '').trim().toLocaleLowerCase('ru-RU');

/** Strict persistent UI key for a listing, aligned with the product identity used by price checks. */
export function offerKey(offer: Offer): string {
  const source = normalizedIdentity(offer.source);
  const url = normalizedIdentity(offer.url);
  if (url) return JSON.stringify([source, 'url', url]);
  const productId = normalizedIdentity(offer.productId ?? offer.identity?.nativeProductId);
  const variantId = normalizedIdentity(offer.variantId);
  if (productId) return JSON.stringify([source, 'product', productId, variantId, normalizedIdentity(offer.seller)]);
  return JSON.stringify([
    source,
    'listing',
    normalizedIdentity(offer.title),
    normalizedIdentity(offer.article),
    normalizedIdentity(offer.seller),
    offer.priceRub,
    normalizedIdentity(offer.id),
  ]);
}

const SOURCE_HOSTS: Record<string, string[]> = {
  wildberries: ['wildberries.ru', 'www.wildberries.ru'],
  ozon: ['ozon.ru', '.ozon.ru'],
  yandex_market: ['market.yandex.ru'],
  megamarket: ['megamarket.ru', '.megamarket.ru'],
  dns: ['dns-shop.ru', '.dns-shop.ru'],
  citilink: ['citilink.ru', '.citilink.ru'],
  mvideo: ['mvideo.ru', 'www.mvideo.ru'],
  eldorado: ['eldorado.ru', 'www.eldorado.ru'],
  lamoda: ['lamoda.ru', '.lamoda.ru'],
  aliexpress: ['aliexpress.ru', '.aliexpress.ru'],
  avito: ['avito.ru', '.avito.ru'],
  nix: ['nix.ru', 'www.nix.ru'],
  regard: ['regard.ru', 'www.regard.ru'],
  onlinetrade: ['onlinetrade.ru', 'www.onlinetrade.ru'],
};

export type PriceTrackability = { enabled: true; reason: null; canonicalUrl: string }
  | { enabled: false; reason: string; canonicalUrl: null };

export function canonicalProductUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    url.searchParams.sort();
    return url.toString();
  } catch {
    return null;
  }
}

function sourceHostMatches(source: string, hostname: string): boolean {
  const allowed = SOURCE_HOSTS[source.trim().toLocaleLowerCase('en-US')];
  return Boolean(allowed?.some((rule) => rule.startsWith('.')
    ? hostname.endsWith(rule) && hostname.length > rule.length
    : hostname === rule));
}

/** A baseline is eligible only with an ordinary confirmed RUB price and a route allowlisted by the existing link API. */
export function ordinaryConfirmedRubPrice(offer: Pick<Offer, 'priceRub' | 'currency' | 'priceKind' | 'currencyExplicit'>): number | null {
  const kind = offer.priceKind?.trim().toLocaleLowerCase('en-US');
  if (kind && kind !== 'regular') return null;
  if (offer.currencyExplicit === false) return null;
  if (!['rub', 'rur', '₽', 'руб', 'руб.', 'рубль', 'рубля', 'рублей'].includes((offer.currency ?? '').trim().toLocaleLowerCase('ru-RU'))) return null;
  return typeof offer.priceRub === 'number' && Number.isFinite(offer.priceRub) && offer.priceRub > 0
    ? offer.priceRub
    : null;
}

export function getPriceTrackability(offer: Offer): PriceTrackability {
  const url = canonicalProductUrl(offer.url);
  if (!url) return { enabled: false, reason: 'Нет безопасной HTTPS-ссылки на товар.', canonicalUrl: null };
  const parsed = new URL(url);
  if (!sourceHostMatches(offer.source, parsed.hostname)) {
    return { enabled: false, reason: 'Для этого источника проверка по ссылке не поддерживается.', canonicalUrl: null };
  }
  if (ordinaryConfirmedRubPrice(offer) === null) {
    return { enabled: false, reason: 'Нет подтверждённой обычной цены в RUB.', canonicalUrl: null };
  }
  return { enabled: true, reason: null, canonicalUrl: url };
}

export function createCartPriceTracking(offer: Offer): CartPriceTracking {
  const eligibility = getPriceTrackability(offer);
  const baseline = ordinaryConfirmedRubPrice(offer);
  return {
    enabled: eligibility.enabled,
    reason: eligibility.reason,
    baselinePriceRub: baseline,
    latestConfirmedPriceRub: eligibility.enabled ? baseline : null,
    lastCheckedAt: null,
    lastAttemptAt: null,
    lastError: null,
    notifications: [],
  };
}

export function normalizeCartItemTracking(item: CartItem): CartItem {
  const tracking = item.priceTracking;
  const amount = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value) && value > 0);
  const timestamp = (value: unknown) => value === null || typeof value === 'string';
  if (tracking && typeof tracking.enabled === 'boolean' &&
      (tracking.reason === null || typeof tracking.reason === 'string') &&
      amount(tracking.baselinePriceRub) && amount(tracking.latestConfirmedPriceRub) &&
      timestamp(tracking.lastCheckedAt) && timestamp(tracking.lastAttemptAt) &&
      (tracking.lastError === null || typeof tracking.lastError === 'string') &&
      Array.isArray(tracking.notifications)) return item;
  return { ...item, priceTracking: createCartPriceTracking(item.offer) };
}

function nonEmpty(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().toLocaleLowerCase('ru-RU') : null;
}

/** Strict listing identity: same API source, same normalized URL, plus every stable identifier we already know. */
export function isSameTrackedOffer(original: Offer, candidate: Offer): boolean {
  if (!nonEmpty(original.source) || nonEmpty(original.source) !== nonEmpty(candidate.source)) return false;
  const originalUrl = canonicalProductUrl(original.url);
  const candidateUrl = canonicalProductUrl(candidate.url);
  if (!originalUrl || originalUrl !== candidateUrl) return false;

  const originalProduct = nonEmpty(original.productId ?? original.identity?.nativeProductId);
  const candidateProduct = nonEmpty(candidate.productId ?? candidate.identity?.nativeProductId);
  if (originalProduct && candidateProduct !== originalProduct) return false;
  const originalVariant = nonEmpty(original.variantId);
  if (originalVariant && nonEmpty(candidate.variantId) !== originalVariant) return false;
  const originalSeller = nonEmpty(original.seller);
  if (originalSeller && nonEmpty(candidate.seller) !== originalSeller) return false;
  return true;
}

export interface PriceCheckEvaluation {
  tracking: CartPriceTracking;
  notification: PriceDropNotification | null;
}

export function evaluatePriceCheck(
  item: CartItem,
  candidates: Offer[],
  checkedAt: string,
  attemptAt = checkedAt,
): PriceCheckEvaluation {
  const current = item.priceTracking ?? createCartPriceTracking(item.offer);
  const attemptOnly = (lastError: string): PriceCheckEvaluation => ({
    tracking: { ...current, lastAttemptAt: attemptAt, lastError },
    notification: null,
  });
  if (!current.enabled) return attemptOnly(current.reason ?? 'Отслеживание недоступно.');

  const sameOffers = candidates.filter((candidate) => isSameTrackedOffer(item.offer, candidate));
  if (sameOffers.length !== 1) {
    return attemptOnly(sameOffers.length > 1
      ? 'Найдено несколько подходящих карточек; цена не обновлена.'
      : 'Источник не подтвердил ту же карточку товара; цена не обновлена.');
  }
  const nextPrice = ordinaryConfirmedRubPrice(sameOffers[0]!);
  if (nextPrice === null) return attemptOnly('Источник не подтвердил обычную цену в RUB; сохранённая цена не изменена.');

  const previousPrice = current.latestConfirmedPriceRub ?? current.baselinePriceRub;
  let notification: PriceDropNotification | null = null;
  if (previousPrice !== null && nextPrice < previousPrice) {
    notification = {
      id: `${offerKey(item.offer)}:${attemptAt}:${previousPrice}:${nextPrice}`,
      offerKey: offerKey(item.offer),
      offer: item.offer,
      source: item.offer.source,
      previousPriceRub: previousPrice,
      newPriceRub: nextPrice,
      dropRub: previousPrice - nextPrice,
      checkedAt,
    };
  }
  return {
    tracking: {
      ...current,
      enabled: true,
      reason: null,
      latestConfirmedPriceRub: nextPrice,
      lastCheckedAt: checkedAt,
      lastAttemptAt: attemptAt,
      lastError: null,
      notifications: notification ? [...current.notifications, notification] : current.notifications,
    },
    notification,
  };
}
