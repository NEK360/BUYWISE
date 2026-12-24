import AsyncStorage from '@react-native-async-storage/async-storage';
import { useShopStore } from '../useShopStore';
import type { Offer } from '../../types/offer';

const offer: Offer = {
  id: '1',
  stableKey: 'wb|https://example.com/1',
  source: 'Wildberries',
  title: 'Наушники',
  priceRub: 1990,
  url: 'https://example.com/1',
  seller: null,
  inStock: true,
  observedAt: null,
  comparable: true, currencyExplicit: null,
};

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(async () => {
  useShopStore.setState({
    favorites: [],
    cart: [],
    history: [],
    themeMode: 'system',
    profile: { firstName: '', lastName: '', city: 'Изобильный' },
    marketplaceKeys: [],
    adultOnly: false,
    hydrated: false,
  });
  await (AsyncStorage as unknown as { clear: () => Promise<void> }).clear();
});

describe('useShopStore favorites/cart', () => {
  it('toggles favorites and persists them', async () => {
    useShopStore.getState().toggleFavorite(offer);
    expect(useShopStore.getState().favorites).toHaveLength(1);
    expect(useShopStore.getState().isFavorite(offer.stableKey)).toBe(true);
    await flush();
    const raw = await AsyncStorage.getItem('buywise.favorites.v1');
    expect(JSON.parse(raw ?? '[]')).toHaveLength(1);
    useShopStore.getState().toggleFavorite(offer);
    expect(useShopStore.getState().favorites).toHaveLength(0);
  });

  it('adds to cart, increments qty and clamps it', async () => {
    const s = useShopStore.getState();
    s.addToCart(offer);
    s.addToCart(offer);
    expect(useShopStore.getState().cart).toHaveLength(1);
    expect(useShopStore.getState().cart[0]?.qty).toBe(2);
    expect(useShopStore.getState().cartCount()).toBe(2);
    s.setCartQty(offer.stableKey, 500);
    expect(useShopStore.getState().cart[0]?.qty).toBe(99);
    s.setCartQty(offer.stableKey, 0);
    expect(useShopStore.getState().cart[0]?.qty).toBe(1);
    await flush();
    const raw = await AsyncStorage.getItem('buywise.cart.v1');
    expect(JSON.parse(raw ?? '[]')).toHaveLength(1);
    s.removeFromCart(offer.stableKey);
    expect(useShopStore.getState().cart).toHaveLength(0);
  });

  it('adds history with dedupe by mode+label and keeps newest first', () => {
    const s = useShopStore.getState();
    s.addHistory({ mode: 'text', label: 'наушники', query: 'наушники' });
    s.addHistory({ mode: 'text', label: 'часы', query: 'часы' });
    s.addHistory({ mode: 'text', label: 'наушники', query: 'наушники' });
    const h = useShopStore.getState().history;
    expect(h).toHaveLength(2);
    expect(h[0]?.label).toBe('наушники');
  });

  it('persists theme mode, profile and marketplaces', async () => {
    const s = useShopStore.getState();
    s.setThemeMode('dark');
    s.setProfile({ firstName: 'Анна', lastName: '', city: 'Казань' });
    s.setMarketplaces(['wb']);
    s.setAdultOnly(true);
    await flush();
    expect(await AsyncStorage.getItem('buywise.themeMode.v1')).toBe('dark');
    expect(await AsyncStorage.getItem('buywise.adultOnly.v1')).toBe('true');

    useShopStore.setState({
      themeMode: 'light',
      profile: { firstName: '', lastName: '', city: 'Изобильный' },
      marketplaceKeys: [],
      adultOnly: false,
      hydrated: false,
    });
    await useShopStore.getState().hydrate();
    const after = useShopStore.getState();
    expect(after.themeMode).toBe('dark');
    expect(after.profile.city).toBe('Казань');
    expect(after.marketplaceKeys).toEqual(['wb']);
    expect(after.adultOnly).toBe(true);
    expect(after.hydrated).toBe(true);
  });
});
