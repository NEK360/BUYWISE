import type { CartItem, Offer, PriceDropNotification, SearchHistoryItem, ThemeMode } from './types';
import { normalizeCartItemTracking } from './priceTracking';

const KEYS = {
  cart: 'buywise-cart-v2',
  favorites: 'buywise-favorites-v1',
  history: 'buywise-history-v1',
  theme: 'buywise-theme-mode-v1',
  city: 'buywise-city-v1',
  sources: 'buywise-preferred-sources-v1',
  priceDrops: 'buywise-price-drop-notifications-v1',
  viewedOffers: 'buywise-viewed-offers-v1',
} as const;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* keep the in-memory UI usable if storage is unavailable */ }
}

export function loadCart(): CartItem[] {
  const current = readJson<unknown | null>(KEYS.cart, null);
  if (Array.isArray(current) && current.every((item) => item?.offer && typeof item.offer.title === 'string' && (item.quantity === undefined || (Number.isInteger(item.quantity) && item.quantity > 0)))) {
    return (current as CartItem[]).map((item) => normalizeCartItemTracking({ ...item, quantity: Number.isInteger(item.quantity) && item.quantity > 0 ? Math.min(99, item.quantity) : 1 }));
  }
  // Migrate the earlier web list without inventing prices or sources.
  const legacy = readJson<unknown>('buywise-cart', []);
  if (!Array.isArray(legacy)) return [];
  return legacy.filter((item): item is { title: string } => Boolean(item && typeof item.title === 'string' && item.title.trim())).map((item, index) => ({
    offer: {
      id: `legacy-${index}-${item.title}`,
      source: 'Источник не указан',
      title: item.title!,
      priceRub: null,
      url: null,
      seller: null,
      inStock: null,
      observedAt: null,
      comparable: false,
      currencyExplicit: null,
    },
    quantity: 1,
    addedAt: new Date(0).toISOString(),
  })).map(normalizeCartItemTracking);
}
export const saveCart = (value: CartItem[]) => writeJson(KEYS.cart, value);
export function loadFavorites(): Offer[] {
  const stored = readJson<unknown>(KEYS.favorites, []);
  return Array.isArray(stored) ? stored.filter((offer): offer is Offer => Boolean(offer && typeof offer.title === 'string' && typeof offer.source === 'string')) : [];
}
export const saveFavorites = (value: Offer[]) => writeJson(KEYS.favorites, value);
export function loadPriceDropNotifications(): PriceDropNotification[] {
  const stored = readJson<unknown>(KEYS.priceDrops, []);
  if (!Array.isArray(stored)) return [];
  return stored.filter((item): item is PriceDropNotification => Boolean(
    item && typeof item.id === 'string' && typeof item.offerKey === 'string' &&
    item.offer && typeof item.offer.title === 'string' && typeof item.source === 'string' &&
    Number.isFinite(item.previousPriceRub) && Number.isFinite(item.newPriceRub) &&
    Number.isFinite(item.dropRub) && typeof item.checkedAt === 'string',
  )).slice(0, 100);
}
export const savePriceDropNotifications = (value: PriceDropNotification[]) => writeJson(KEYS.priceDrops, value.slice(0, 100));
export function loadHistory(): SearchHistoryItem[] {
  const stored = readJson<unknown>(KEYS.history, []);
  return Array.isArray(stored) ? stored.filter((item): item is SearchHistoryItem => Boolean(
    item && typeof item.id === 'string' && typeof item.label === 'string' &&
    ['text', 'photo', 'link', 'sku'].includes(item.mode) && typeof item.checkedAt === 'string',
  )) : [];
}
export const saveHistory = (value: SearchHistoryItem[]) => writeJson(KEYS.history, value.slice(0, 50));
export const loadThemeMode = (): ThemeMode => {
  const mode = readJson<ThemeMode>(KEYS.theme, 'system');
  return mode === 'dark' || mode === 'light' || mode === 'system' ? mode : 'system';
};
export const saveThemeMode = (mode: ThemeMode) => writeJson(KEYS.theme, mode);
export function loadCity(): string {
  const city = readJson<unknown>(KEYS.city, 'Москва');
  return typeof city === 'string' && city.trim() ? city.slice(0, 80) : 'Москва';
}
export const saveCity = (city: string) => writeJson(KEYS.city, city);
export function loadPreferredSources(): string[] {
  const sources = readJson<unknown>(KEYS.sources, []);
  return Array.isArray(sources) ? sources.filter((source): source is string => typeof source === 'string') : [];
}
export const savePreferredSources = (sources: string[]) => writeJson(KEYS.sources, sources);

export function recordSearch(item: SearchHistoryItem, current: SearchHistoryItem[]): SearchHistoryItem[] {
  return [item, ...current.filter((entry) => !(entry.mode === item.mode && entry.label.toLocaleLowerCase() === item.label.toLocaleLowerCase()))].slice(0, 50);
}

export function loadViewedOffers(): Offer[] {
  const stored = readJson<unknown>(KEYS.viewedOffers, []);
  return Array.isArray(stored)
    ? stored.filter((offer): offer is Offer => Boolean(offer && typeof offer.title === 'string' && typeof offer.source === 'string')).slice(0, 64)
    : [];
}
export const saveViewedOffers = (value: Offer[]) => writeJson(KEYS.viewedOffers, value.slice(0, 64));
export function recordViewedOffer(offer: Offer, current: Offer[]): Offer[] {
  const key = (item: Offer) => item.source.trim().toLocaleLowerCase('ru-RU') + '|' + ((item.url ?? '').trim().toLocaleLowerCase('ru-RU') || item.title.trim().toLocaleLowerCase('ru-RU'));
  return [offer, ...current.filter((item) => key(item) !== key(offer))].slice(0, 64);
}
