import { createMemoryAdapter } from '../adapter';
import { createRepositories, STORAGE_KEYS } from '../repositories';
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

  it('preserves valid local quantity and migrates an older row without qty to one', async () => {
    const adapter = createMemoryAdapter();
    const repos = createRepositories(adapter);
    await adapter.setItem(STORAGE_KEYS.cart, JSON.stringify([
      cartItem,
      { ...cartItem, id: 'legacy-no-qty', qty: undefined },
    ]));
    expect((await repos.cart.load()).map((item) => item.qty)).toEqual([2, 1]);
  });

  it('treats a non-array cart payload and malformed rows as an empty/filtered cart', async () => {
    const adapter = createMemoryAdapter({
      [STORAGE_KEYS.cart]: JSON.stringify({
        stableKey: 'not-an-array',
      }),
    });
    const repos = createRepositories(adapter);
    expect(await repos.cart.load()).toEqual([]);

    await adapter.setItem(STORAGE_KEYS.cart, JSON.stringify([
      cartItem,
      null,
      { stableKey: 'missing-required-fields' },
    ]));
    expect(await repos.cart.load()).toEqual([cartItem]);
  });

  it('serializes rapid cart saves in the same order as user actions', async () => {
    const memory = createMemoryAdapter();
    const releaseFirst: Array<() => void> = [];
    let firstStarted = false;
    const adapter = {
      getItem: memory.getItem,
      removeItem: memory.removeItem,
      setItem: async (key: string, value: string) => {
        if (key === STORAGE_KEYS.cart && value.includes('slow first write')) {
          firstStarted = true;
          await new Promise<void>((resolve) => { releaseFirst.push(resolve); });
        }
        await memory.setItem(key, value);
      },
    };
    const repos = createRepositories(adapter);
    const first = repos.cart.save([{ ...cartItem, title: 'slow first write' }]);
    // Wait until the deliberately slow write has entered the adapter.
    await Promise.resolve();
    await Promise.resolve();
    expect(firstStarted).toBe(true);
    const second = repos.cart.save([{ ...cartItem, title: 'latest user action' }]);
    releaseFirst[0]?.();
    await Promise.all([first, second]);
    expect((await repos.cart.load())[0]?.title).toBe('latest user action');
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
    });
    const reloaded = createRepositories(adapter);
    const settings = await reloaded.settings.load();
    expect(settings).toEqual({
      themeMode: 'dark',
      profile: { firstName: 'Анна', lastName: 'Соколова', city: 'Москва' },
      marketplaceKeys: ['wb', 'ozon'],
      adultOnly: true,
      searchIntroSeen: true,
    });
    expect(Object.keys(adapter.dump()).length).toBeGreaterThanOrEqual(4);
  });

  it('falls back to defaults on corrupted JSON', async () => {
    const repos = createRepositories(createMemoryAdapter({ 'buywise.favorites.v1': '{broken' }));
    expect(await repos.favorites.load()).toEqual([]);
  });
});
