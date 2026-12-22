import React from 'react';
import { Linking } from 'react-native';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { ProductDetailsScreen } from '../ProductDetailsScreen';
import { useShopStore } from '../../../stores/useShopStore';
import { useSearchStore } from '../../../stores/useSearchStore';
import { DEFAULT_FILTERS } from '../../results/grouping';
import type { Offer } from '../../../types/offer';

const offer: Offer = {
  id: '1', stableKey: 'wb|https://example.com/item/1', source: 'Wildberries', title: 'Наушники X200',
  priceRub: 4990, url: 'https://example.com/item/1', seller: 'SellerCo', inStock: true,
  observedAt: '2026-12-22T10:00:00Z', comparable: true, currencyExplicit: null, matchKind: 'exact', article: 'SKU-9', rating: 4.8, ratingCount: 120,
};
const sameExact: Offer = {
  ...offer, id: '2', stableKey: 'ozon|https://example.com/item/2', source: 'Ozon', title: 'Наушники X200 (Ozon)', priceRub: 4790,
  url: 'https://example.com/item/2',
};

beforeEach(() => {
  jest.clearAllMocks();
  (globalThis as unknown as { __BUYWISE_PARAMS__: unknown }).__BUYWISE_PARAMS__ = {
    id: encodeURIComponent(offer.stableKey),
  };
  useShopStore.setState({
    favorites: [], cart: [], history: [], themeMode: 'light',
    profile: { firstName: '', lastName: '', city: 'Изобильный' },
    marketplaceKeys: [], adultOnly: false, hydrated: true,
  });
  useSearchStore.setState({
    request: { mode: 'text', query: 'наушники' },
    status: 'success',
    result: {
      query: 'наушники', offers: [offer, sameExact], cheapestComparable: sameExact,
      sourceOutcomes: [], complete: true, warnings: [], checkedAt: null, maxPriceRub: null, preferredBrands: [],
    },
    error: null,
    filters: { ...DEFAULT_FILTERS },
  });
});

afterAll(() => {
  (globalThis as unknown as { __BUYWISE_PARAMS__: unknown }).__BUYWISE_PARAMS__ = {};
});

describe('ProductDetailsScreen', () => {
  it('shows source facts, adds to BUYWISE cart and opens the store page', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    await render(
      <ThemeProvider>
        <ProductDetailsScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Наушники X200')).toBeTruthy();
    expect(screen.getByText('Продавец')).toBeTruthy();
    expect(screen.getByText('SellerCo')).toBeTruthy();
    expect(screen.getByText('Артикул')).toBeTruthy();
    expect(screen.getByText('SKU-9')).toBeTruthy();
    expect(screen.getByText('Этот же товар в других магазинах')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('В корзину BUYWISE'));
    expect(useShopStore.getState().cart).toHaveLength(1);

    await fireEvent.press(screen.getByLabelText('Купить в магазине'));
    expect(openSpy).toHaveBeenCalledWith('https://example.com/item/1');
    openSpy.mockRestore();
  });

  it('shows a not-found state for unknown ids', async () => {
    (globalThis as unknown as { __BUYWISE_PARAMS__: unknown }).__BUYWISE_PARAMS__ = { id: 'missing' };
    await render(
      <ThemeProvider>
        <ProductDetailsScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Товар не найден')).toBeTruthy();
  });
});
