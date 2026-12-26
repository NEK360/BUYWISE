import { create } from 'zustand';
import { repositories, type LocalProfile, type ShopSettings } from '../storage/repositories';
import type { CartItem, FavoriteItem, HistoryEntry, Offer } from '../types/offer';

/**
 * Local-first shop state (guest mode): favorites, cart, history and settings.
 * Every mutation is persisted through repositories (AsyncStorage), so data
 * survives app restarts. A future account sync implements the same repository
 * contracts without changing these actions.
 */
export const MAX_CART_ITEMS = 15;
export const MAX_CART_QUANTITY = 99;

interface ShopState {
  favorites: FavoriteItem[];
  cart: CartItem[];
  history: HistoryEntry[];
  viewedOffers: Offer[];
  searchIntroSeen: boolean;
  themeMode: ShopSettings['themeMode'];
  profile: LocalProfile;
  marketplaceKeys: string[];
  adultOnly: boolean;
  hydrated: boolean;
  hydrate(): Promise<void>;
  toggleFavorite(offer: Offer): void;
  isFavorite(stableKey: string): boolean;
  addToCart(offer: Offer): void;
  setCartQuantity(stableKey: string, quantity: number): void;
  removeFromCart(stableKey: string): void;
  clearCart(): void;
  cartCount(): number;
  addHistory(entry: Omit<HistoryEntry, 'id' | 'createdAt'>): void;
  addViewedOffer(offer: Offer): void;
  markSearchIntroSeen(): void;
  removeHistoryEntry(id: string): void;
  clearHistory(): void;
  setThemeMode(mode: ShopSettings['themeMode']): void;
  setProfile(profile: LocalProfile): void;
  setMarketplaces(keys: string[]): void;
  setAdultOnly(adultOnly: boolean): void;
}

function persistSettings(get: () => ShopState): void {
  const s = get();
  void repositories.settings.save({
    themeMode: s.themeMode,
    profile: s.profile,
    marketplaceKeys: s.marketplaceKeys,
    adultOnly: s.adultOnly,
    searchIntroSeen: s.searchIntroSeen,
  }).catch(() => undefined);
}

export const useShopStore = create<ShopState>((set, get) => ({
  favorites: [],
  cart: [],
  history: [],
  viewedOffers: [],
  searchIntroSeen: false,
  themeMode: 'dark',
  profile: { firstName: '', lastName: '', city: 'Изобильный' },
  marketplaceKeys: [],
  adultOnly: false,
  hydrated: false,

  async hydrate() {
    try {
      const [favorites, cart, history, viewedOffers, settings] = await Promise.all([
        repositories.favorites.load(),
        repositories.cart.load(),
        repositories.history.load(),
        repositories.viewedOffers.load(),
        repositories.settings.load(),
      ]);
      const normalizedCart = cart.map((item) => {
        const qty = Number.isInteger(item.qty) && item.qty > 0 ? Math.min(MAX_CART_QUANTITY, item.qty) : 1;
        return item.qty === qty ? item : { ...item, qty };
      });
      set({
        favorites,
        cart: normalizedCart,
        history,
        viewedOffers: viewedOffers.slice(0, 64),
        searchIntroSeen: settings.searchIntroSeen ?? false,
        themeMode: settings.themeMode,
        profile: settings.profile,
        marketplaceKeys: settings.marketplaceKeys,
        adultOnly: settings.adultOnly ?? false,
      });
      if (normalizedCart.some((item, index) => item !== cart[index])) {
        void repositories.cart.save(normalizedCart).catch(() => undefined);
      }
    } catch {
      // Corrupted/unavailable local storage must never block app start:
      // fall back to in-memory defaults (repositories already guard JSON).
    } finally {
      set({ hydrated: true });
    }
  },

  toggleFavorite(offer) {
    const favorites = get().favorites;
    const exists = favorites.some((f) => f.stableKey === offer.stableKey);
    const next = exists
      ? favorites.filter((f) => f.stableKey !== offer.stableKey)
      : [{ ...offer, savedAt: new Date().toISOString() }, ...favorites];
    set({ favorites: next });
    void repositories.favorites.save(next).catch(() => undefined);
  },

  isFavorite(stableKey) {
    return get().favorites.some((f) => f.stableKey === stableKey);
  },

  addToCart(offer) {
    const cart = get().cart;
    if (cart.some((item) => item.stableKey === offer.stableKey) || cart.length >= MAX_CART_ITEMS) return;
    const next = [{ ...offer, qty: 1, addedAt: new Date().toISOString() }, ...cart];
    set({ cart: next });
    void repositories.cart.save(next).catch(() => undefined);
  },

  setCartQuantity(stableKey, requestedQuantity) {
    const quantity = Math.min(MAX_CART_QUANTITY, Math.max(1, Math.trunc(requestedQuantity)));
    const next = get().cart.map((item) => item.stableKey === stableKey ? { ...item, qty: quantity } : item);
    set({ cart: next });
    void repositories.cart.save(next).catch(() => undefined);
  },

  removeFromCart(stableKey) {
    const next = get().cart.filter((c) => c.stableKey !== stableKey);
    set({ cart: next });
    void repositories.cart.save(next).catch(() => undefined);
  },

  clearCart() {
    set({ cart: [] });
    void repositories.cart.save([]).catch(() => undefined);
  },

  cartCount() {
    return get().cart.length;
  },

  addHistory(entry) {
    const full: HistoryEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
    };
    const deduped = get().history.filter(
      (h) => !(h.mode === full.mode && h.label === full.label),
    );
    const next = [full, ...deduped].slice(0, 50);
    set({ history: next });
    void repositories.history.save(next).catch(() => undefined);
  },

  addViewedOffer(offer) {
    const next = [offer, ...get().viewedOffers.filter((item) => item.stableKey !== offer.stableKey)].slice(0, 64);
    set({ viewedOffers: next });
    void repositories.viewedOffers.save(next).catch(() => undefined);
  },

  markSearchIntroSeen() {
    set({ searchIntroSeen: true });
    persistSettings(get);
  },

  removeHistoryEntry(id) {
    const next = get().history.filter((h) => h.id !== id);
    set({ history: next });
    void repositories.history.save(next).catch(() => undefined);
  },

  clearHistory() {
    set({ history: [] });
    void repositories.history.save([]).catch(() => undefined);
  },

  setThemeMode(mode) {
    set({ themeMode: mode });
    persistSettings(get);
  },

  setProfile(profile) {
    set({ profile });
    persistSettings(get);
  },

  setMarketplaces(keys) {
    set({ marketplaceKeys: keys });
    persistSettings(get);
  },

  setAdultOnly(adultOnly) {
    set({ adultOnly });
    persistSettings(get);
  },
}));
