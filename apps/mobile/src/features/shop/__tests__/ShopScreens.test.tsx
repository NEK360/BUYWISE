import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { FavoritesScreen, CartScreen } from '../ShopScreens';
import { useShopStore } from '../../../stores/useShopStore';
import type { CartItem, FavoriteItem } from '../../../types/offer';

function wrap(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const fav: FavoriteItem = {
  id: '1',
  stableKey: 'wb|https://example.com/1',
  source: 'Wildberries',
  title: 'Наушники X200',
  priceRub: 1000,
  url: 'https://example.com/1',
  seller: null,
  inStock: true,
  observedAt: null,
  comparable: true, currencyExplicit: null,
  savedAt: '2026-12-22T10:00:00.000Z',
};

const wbPriced: CartItem = { ...fav, qty: 2, addedAt: '2026-12-22T10:00:00.000Z' };
const wbUnknown: CartItem = {
  ...fav,
  id: '2',
  stableKey: 'wb|https://example.com/2',
  title: 'Товар без цены',
  priceRub: null,
  url: 'https://example.com/2',
  qty: 1,
  addedAt: '2026-12-22T10:00:00.000Z',
};
const ozonPriced: CartItem = {
  ...fav,
  id: '3',
  stableKey: 'ozon|https://example.com/3',
  source: 'Ozon',
  title: 'Часы',
  priceRub: 500,
  url: 'https://example.com/3',
  qty: 1,
  addedAt: '2026-12-22T10:00:00.000Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  useShopStore.setState({
    favorites: [],
    cart: [],
    history: [],
    themeMode: 'light',
    profile: { firstName: '', lastName: '', city: 'Изобильный' },
    marketplaceKeys: [],
    adultOnly: false,
    hydrated: true,
  });
});

describe('FavoritesScreen', () => {
  it('shows an honest empty state', async () => {
    await wrap(<FavoritesScreen />);
    expect(screen.getByText('Пока пусто')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Перейти к поиску'));
    expect((useRouter() as unknown as { push: jest.Mock }).push).toHaveBeenCalledWith('/search');
  });

  it('lists saved offers as rows with a heart and an add-to-cart action', async () => {
    useShopStore.setState({ favorites: [fav] });
    await wrap(<FavoritesScreen />);
    expect(await screen.findByText('Наушники X200')).toBeTruthy();
    expect(screen.getByText('1 товар')).toBeTruthy();
    expect(screen.getByLabelText('Убрать из избранного')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Добавить из избранного в корзину'));
    expect(useShopStore.getState().cart).toHaveLength(1);
    expect(useShopStore.getState().cart[0]?.stableKey).toBe(fav.stableKey);
  });
});

describe('CartScreen', () => {
  it('store refuses to exceed the 15-position comparison API limit', () => {
    const fullCart = Array.from({ length: 15 }, (_, index) => ({
      ...fav,
      id: String(index),
      stableKey: `wb|https://example.com/${index}`,
      title: `Товар ${index}`,
      qty: 1,
      addedAt: '2026-12-22T10:00:00.000Z',
    }));
    useShopStore.setState({ cart: fullCart });
    useShopStore.getState().addToCart({ ...fav, id: 'new', stableKey: 'wb|https://example.com/new', title: 'Новый товар' });
    expect(useShopStore.getState().cart).toHaveLength(15);
  });

  it('shows an honest empty state', async () => {
    await wrap(<CartScreen />);
    expect(screen.getByText('Корзина пуста')).toBeTruthy();
  });

  it('groups by store, sums known prices only and explains unknowns', async () => {
    useShopStore.setState({ cart: [wbPriced, wbUnknown, ozonPriced] });
    await wrap(<CartScreen />);
    expect((await screen.findAllByText('Wildberries')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Ozon').length).toBeGreaterThanOrEqual(1);
    // Each cart row counts once even if old local data had qty > 1. Unknown price is never 0.
    expect(screen.getAllByText(/итого/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Товары с известной ценой: 1\s?500/)).toBeTruthy();
    expect(screen.getByText(/цена не указана/)).toBeTruthy();
    expect(screen.getByText('Товар без цены')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('shows a centered buy action without quantity controls and keeps removal', async () => {
    useShopStore.setState({ cart: [wbPriced] });
    await wrap(<CartScreen />);
    expect(await screen.findByText('Наушники X200')).toBeTruthy();
    expect(screen.getByLabelText('Купить в магазине')).toBeTruthy();
    expect(screen.queryByLabelText('Увеличить количество')).toBeNull();
    expect(screen.queryByLabelText('Уменьшить количество')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Удалить из корзины'));
    expect(useShopStore.getState().cart).toHaveLength(0);
  });
});
