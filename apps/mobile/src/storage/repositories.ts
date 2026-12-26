import type { CartItem, FavoriteItem, HistoryEntry, Offer } from '../types/offer';
import type { ThemeMode } from '../theme/tokens';
import { asyncStorageAdapter, type StorageAdapter } from './adapter';

/**
 * Local persistence repositories (guest mode).
 * Interfaces are deliberately account-agnostic so a future backend sync can
 * implement the same contracts (see docs/architecture/MOBILE_ARCHITECTURE.md).
 * No secrets are ever stored here.
 */
export const STORAGE_KEYS = {
  favorites: 'buywise.favorites.v1',
  cart: 'buywise.cart.v1',
  history: 'buywise.history.v1',
  viewedOffers: 'buywise.viewedOffers.v1',
  searchIntroSeen: 'buywise.searchIntroSeen.v1',
  themeMode: 'buywise.themeMode.v1',
  profile: 'buywise.profile.v1',
  marketplaces: 'buywise.marketplaces.v1',
  adultOnly: 'buywise.adultOnly.v1',
} as const;

export interface LocalProfile {
  firstName: string;
  lastName: string;
  city: string;
}

export interface ShopSettings {
  themeMode: ThemeMode;
  profile: LocalProfile;
  /** Preferred marketplace keys; empty = all available sources (default). */
  marketplaceKeys: string[];
  /** Local filter preference: show adult-only categories where the shop supports it. */
  adultOnly?: boolean;
  searchIntroSeen?: boolean;
}

const DEFAULT_SETTINGS: ShopSettings = {
  themeMode: 'dark',
  profile: { firstName: '', lastName: '', city: 'Изобильный' },
  marketplaceKeys: [],
  adultOnly: false,
  searchIntroSeen: false,
};

async function readJson<T>(adapter: StorageAdapter, key: string, fallback: T): Promise<T> {
  try {
    const raw = await adapter.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson<T>(adapter: StorageAdapter, key: string, value: T): Promise<void> {
  await adapter.setItem(key, JSON.stringify(value));
}

function createQueuedJsonWriter<T>(adapter: StorageAdapter, key: string): (value: T) => Promise<void> {
  let queue: Promise<void> = Promise.resolve();
  return (value) => {
    // Capture the immutable snapshot at call time, then persist in call order.
    const serialized = JSON.stringify(value);
    const write = queue.then(() => adapter.setItem(key, serialized));
    queue = write.then(() => undefined, () => undefined);
    return write;
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStoredCartItem(value: unknown): value is CartItem {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string'
    && typeof value.stableKey === 'string' && value.stableKey.length > 0
    && typeof value.source === 'string' && value.source.length > 0
    && typeof value.title === 'string' && value.title.trim().length > 0
    && typeof value.addedAt === 'string';
}

export interface FavoritesRepository {
  load(): Promise<FavoriteItem[]>;
  save(items: FavoriteItem[]): Promise<void>;
}
export interface CartRepository {
  load(): Promise<CartItem[]>;
  save(items: CartItem[]): Promise<void>;
}
export interface ViewedOffersRepository {
  load(): Promise<Offer[]>;
  save(items: Offer[]): Promise<void>;
}
export interface HistoryRepository {
  load(): Promise<HistoryEntry[]>;
  save(entries: HistoryEntry[]): Promise<void>;
}
export interface SettingsRepository {
  load(): Promise<ShopSettings>;
  save(settings: ShopSettings): Promise<void>;
}

export function createRepositories(adapter: StorageAdapter = asyncStorageAdapter) {
  const favorites: FavoritesRepository = {
    load: () => readJson<FavoriteItem[]>(adapter, STORAGE_KEYS.favorites, []),
    save: (items) => writeJson(adapter, STORAGE_KEYS.favorites, items),
  };
  const saveCart = createQueuedJsonWriter<CartItem[]>(adapter, STORAGE_KEYS.cart);
  const cart: CartRepository = {
    load: async () => {
      const stored = await readJson<unknown>(adapter, STORAGE_KEYS.cart, []);
      if (!Array.isArray(stored)) return [];
      // Ignore malformed rows, migrate missing legacy quantities to one, and bound saved counts.
      return stored.filter(isStoredCartItem).map((item) => ({
        ...item,
        qty: Number.isInteger(item.qty) && item.qty > 0 ? Math.min(99, item.qty) : 1,
      }));
    },
    save: (items) => saveCart(items),
  };
  const viewedOffers: ViewedOffersRepository = {
    load: async () => (await readJson<Offer[]>(adapter, STORAGE_KEYS.viewedOffers, [])).slice(0, 64),
    save: (items) => writeJson(adapter, STORAGE_KEYS.viewedOffers, items.slice(0, 64)),
  };
  const history: HistoryRepository = {
    load: () => readJson<HistoryEntry[]>(adapter, STORAGE_KEYS.history, []),
    save: (entries) => writeJson(adapter, STORAGE_KEYS.history, entries),
  };
  const settings: SettingsRepository = {
    load: async () => {
      const themeMode = (await adapter.getItem(STORAGE_KEYS.themeMode)) as ThemeMode | null;
      const profile = await readJson<LocalProfile>(adapter, STORAGE_KEYS.profile, DEFAULT_SETTINGS.profile);
      const marketplaceKeys = await readJson<string[]>(adapter, STORAGE_KEYS.marketplaces, []);
      const adultOnlyRaw = await adapter.getItem(STORAGE_KEYS.adultOnly);
      const searchIntroSeenRaw = await adapter.getItem(STORAGE_KEYS.searchIntroSeen);
      return {
        themeMode: themeMode === 'light' || themeMode === 'dark' || themeMode === 'system' ? themeMode : 'dark',
        profile,
        marketplaceKeys,
        adultOnly: adultOnlyRaw === 'true',
        searchIntroSeen: searchIntroSeenRaw === 'true',
      };
    },
    save: async (next) => {
      await adapter.setItem(STORAGE_KEYS.themeMode, next.themeMode);
      await writeJson(adapter, STORAGE_KEYS.profile, next.profile);
      await writeJson(adapter, STORAGE_KEYS.marketplaces, next.marketplaceKeys);
      await adapter.setItem(STORAGE_KEYS.adultOnly, next.adultOnly ? 'true' : 'false');
      await adapter.setItem(STORAGE_KEYS.searchIntroSeen, next.searchIntroSeen ? 'true' : 'false');
    },
  };
  return { favorites, cart, history, viewedOffers, settings };
}

/** Default repositories bound to device AsyncStorage. */
export const repositories = createRepositories();
