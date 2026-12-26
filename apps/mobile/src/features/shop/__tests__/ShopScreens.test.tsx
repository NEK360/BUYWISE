import React from 'react';
import { Alert } from 'react-native';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { FavoritesScreen, CartScreen } from '../ShopScreens';
import { useShopStore } from '../../../stores/useShopStore';
import { apiClient } from '../../../api/client';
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
      ...fav, id: String(index), stableKey: `wb|https://example.com/${index}`, title: `Товар ${index}`,
      qty: 1, addedAt: '2026-12-22T10:00:00.000Z',
    }));
    useShopStore.setState({ cart: fullCart });
    useShopStore.getState().addToCart({ ...fav, id: 'new', stableKey: 'wb|https://example.com/new', title: 'Новый товар' });
    expect(useShopStore.getState().cart).toHaveLength(15);
  });

  it('requires confirmation before clearing all cart items', async () => {
    useShopStore.setState({ cart: [{ ...wbPriced, qty: 1 }, ozonPriced] });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'destructive')?.onPress?.();
    });
    try {
      await wrap(<CartScreen />);
      await fireEvent.press(screen.getByLabelText('Очистить корзину'));
      expect(alert).toHaveBeenCalledWith(
        'Очистить корзину?',
        'Все сохранённые в этой корзине товары будут удалены с этого устройства.',
        expect.arrayContaining([expect.objectContaining({ text: 'Отмена', style: 'cancel' })]),
      );
      expect(useShopStore.getState().cart).toHaveLength(0);
    } finally { alert.mockRestore(); }
  });

  it('shows an honest empty state', async () => {
    await wrap(<CartScreen />);
    expect(screen.getByText('Корзина пуста')).toBeTruthy();
  });

  it('groups by store, sums one unit per item, and explains unknown prices', async () => {
    useShopStore.setState({ cart: [wbPriced, wbUnknown, ozonPriced] });
    await wrap(<CartScreen />);
    expect((await screen.findAllByText('Wildberries')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Ozon').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/итого/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Товары с известной ценой: 1\s?500/)).toBeTruthy();
    expect(screen.getByText(/цена не указана/)).toBeTruthy();
    expect(screen.getByText('Товар без цены')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('compares only selected items and loads selected marketplace offers on demand', async () => {
    useShopStore.setState({ cart: [{ ...wbPriced, qty: 1 }, ozonPriced, wbUnknown] });
    const compare = jest.spyOn(apiClient, 'compareBasket').mockResolvedValue({
      split_basket_total_rub: 1500, split_complete: false, split_missing_items: ['Часы'],
      items: [
        { query: wbPriced.title, best_offer: { source: 'Wildberries', title: wbPriced.title, price_rub: 1000, in_stock: true } },
        { query: ozonPriced.title, best_offer: null },
      ],
      single_store_totals: [{ source: 'Wildberries', complete_coverage: false, total_rub: 1000, matched_items: [wbPriced.title], missing_items: [ozonPriced.title] }],
    });
    const comparisonOffer = {
      ...wbPriced,
      imageUrl: 'https://cdn.example/shoes/wb-1.jpg',
      images: ['https://cdn.example/shoes/wb-1.jpg'],
    };
    const sourceOffers = jest.spyOn(apiClient, 'basketSourceOffers').mockResolvedValue({
      source: 'Wildberries', checkedAt: '2026-12-26T14:00:00.000Z',
      items: [
        { query: wbPriced.title, offers: [comparisonOffer], sourceOutcome: null },
        { query: ozonPriced.title, offers: [], sourceOutcome: null },
      ],
    });
    try {
      await wrap(<CartScreen />);
      await fireEvent.press(screen.getByLabelText('Выбрать все товары для сравнения'));
      await fireEvent.press(screen.getAllByLabelText('Убрать товар из сравнения')[2]!);
      await fireEvent.press(screen.getByLabelText('Сравнить на BUYWISE'));
      expect(compare).toHaveBeenCalledWith(
        [wbPriced.title, ozonPriced.title],
        undefined,
        expect.objectContaining({ signal: expect.any(AbortSignal), timeoutMs: 155_000 }),
      );
      expect(await screen.findByText('Результаты сравнения')).toBeTruthy();
      expect(screen.getByText('Часть выбранных позиций не найдена.')).toBeTruthy();
      expect(screen.getByText('Не найдены: Часы')).toBeTruthy();
      await fireEvent.press(screen.getByLabelText('Показать предложения Wildberries'));
      expect(sourceOffers).toHaveBeenCalledWith(
        'Wildberries',
        [wbPriced.title, ozonPriced.title],
        expect.objectContaining({ signal: expect.any(AbortSignal), timeoutMs: 155_000 }),
      );
      expect(await screen.findByText('Предложения по площадкам')).toBeTruthy();
      const router = useRouter() as unknown as { push: jest.Mock };
      const comparisonPhoto = await screen.findByLabelText('Открыть товар');
      await fireEvent.press(comparisonPhoto);
      await fireEvent.press(screen.getByTestId(`basket-comparison-offer-title-${wbPriced.stableKey}`));
      expect(router.push).toHaveBeenCalledTimes(2);
      expect(router.push).toHaveBeenLastCalledWith(`/product/${encodeURIComponent(wbPriced.stableKey)}`);
      expect(useShopStore.getState().viewedOffers.some((offer) => offer.stableKey === wbPriced.stableKey)).toBe(true);
    } finally {
      compare.mockRestore();
      sourceOffers.mockRestore();
    }
  });

  it('blocks comparison when selected offers have duplicate product titles', async () => {
    const duplicate = { ...ozonPriced, id: '4', stableKey: 'ozon|https://example.com/4', title: wbPriced.title };
    useShopStore.setState({ cart: [{ ...wbPriced, qty: 1 }, duplicate] });
    const compare = jest.spyOn(apiClient, 'compareBasket').mockResolvedValue({ items: [] });
    try {
      await wrap(<CartScreen />);
      await fireEvent.press(screen.getByLabelText('Выбрать все товары для сравнения'));
      expect(screen.getByLabelText('Сравнить на BUYWISE').props.accessibilityState?.disabled).toBe(true);
      expect(compare).not.toHaveBeenCalled();
    } finally { compare.mockRestore(); }
  });

  it('keeps one unit per row and separates selection, delete and buy controls', async () => {
    useShopStore.setState({ cart: [{ ...wbPriced, qty: 1 }] });
    await wrap(<CartScreen />);
    expect(await screen.findByText('Наушники X200')).toBeTruthy();
    expect(screen.getByLabelText('Открыть в магазине')).toBeTruthy();
    expect(screen.getByLabelText('Выбрать товар для сравнения')).toBeTruthy();
    expect(screen.getByLabelText('Удалить Наушники X200 из корзины')).toBeTruthy();
    expect(screen.queryByLabelText(/Увеличить количество/)).toBeNull();
    expect(screen.queryByLabelText(/Уменьшить количество/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Удалить Наушники X200 из корзины'));
    expect(useShopStore.getState().cart).toHaveLength(0);
  });
});
