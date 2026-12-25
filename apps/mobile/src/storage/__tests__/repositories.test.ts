import { createMemoryAdapter } from '../adapter';
import { createRepositories } from '../repositories';
import type { CartItem, FavoriteItem } from '../../types/offer';

const fav: FavoriteItem = {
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
  savedAt: '2026-12-22T10:00:00.000Z',
};

const cartItem: CartItem = {
  ...fav,
  stableKey: 'ozon|https://example.com/2',
  source: 'Ozon',
  qty: 2,
  addedAt: '2026-12-22T10:00:00.000Z',
};

describe('repositories (memory adapter)', () => {
  it('round-trips favorites, cart and history', async () => {
    const repos = createRepositories(createMemoryAdapter());
    await repos.favorites.save([fav]);
    await repos.cart.save([cartItem]);
    await repos.history.save([
      { id: 'h1', mode: 'text', label: 'наушники', query: 'наушники', createdAt: '2026-12-22T10:00:00.000Z' },
    ]);
    expect(await repos.favorites.load()).toEqual([fav]);
    expect(await repos.cart.load()).toEqual([cartItem]);
    expect((await repos.history.load())[0]?.label).toBe('наушники');
  });

  it('defaults settings to the approved dark theme, Изобильный and all marketplaces', async () => {
    const repos = createRepositories(createMemoryAdapter());
    const settings = await repos.settings.load();
    expect(settings.themeMode).toBe('dark');
    expect(settings.profile.city).toBe('Изобильный');
    expect(settings.marketplaceKeys).toEqual([]);
    expect(settings.adultOnly).toBe(false);
    expect(settings.searchIntroSeen).toBe(false);
  });

  it('persists theme, profile, marketplaces and adultOnly', async () => {
    const adapter = createMemoryAdapter();
    const repos = createRepositories(adapter);
    await repos.settings.save({
      themeMode: 'dark',
      profile: { firstName: 'Анна', lastName: 'Соколова', city: 'Москва' },
      marketplaceKeys: ['wb', 'ozon'],
      adultOnly: true,
      searchIntroSeen: true,
      searchIntroSeen: true,
    });
    const reloaded = createRepositories(adapter);
    const settings = await reloaded.settings.load();
    expect(settings).toEqual({
      themeMode: 'dark',
      profile: { firstName: 'Анна', lastName: 'Соколова', city: 'Москва' },
      marketplaceKeys: ['wb', 'ozon'],
      adultOnly: true,
    });
    expect(Object.keys(adapter.dump()).length).toBeGreaterThanOrEqual(4);
  });

  it('falls back to defaults on corrupted JSON', async () => {
    const repos = createRepositories(createMemoryAdapter({ 'buywise.favorites.v1': '{broken' }));
    expect(await repos.favorites.load()).toEqual([]);
  });
});
