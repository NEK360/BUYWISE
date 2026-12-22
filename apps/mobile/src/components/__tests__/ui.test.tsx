import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { PriceLabel, formatRub } from '../PriceLabel';
import { Rating } from '../Rating';
import { FilterChip } from '../FilterChip';
import { FavoriteButton } from '../FavoriteButton';
import { ProductCard } from '../ProductCard';
import { SearchBar } from '../SearchBar';
import { useShopStore } from '../../stores/useShopStore';
import type { Offer } from '../../types/offer';

async function wrap(ui: React.ReactElement) {
  const utils = await render(<ThemeProvider>{ui}</ThemeProvider>);
  return { ...utils, ...screen };
}

const offer: Offer = {
  id: '1',
  stableKey: 'wb|https://example.com/1',
  source: 'Wildberries',
  title: 'Беспроводные наушники X200',
  priceRub: 1234567,
  url: 'https://example.com/1',
  seller: 'SellerCo',
  inStock: true,
  observedAt: null,
  comparable: true, currencyExplicit: null,
};

beforeEach(() => {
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

describe('PriceLabel', () => {
  it('formats rubles with thousand separators', async () => {
    expect(formatRub(999)).toBe('999 ₽');
    expect(formatRub(1234567)).toBe('1\u00A0234\u00A0567 ₽');
    const { getByText } = await wrap(<PriceLabel value={1234567} />);
    expect(getByText('1\u00A0234\u00A0567 ₽')).toBeTruthy();
  });

  it('renders an em dash for unknown price (never 0 ₽)', async () => {
    const { getByText } = await wrap(<PriceLabel value={null} />);
    expect(getByText('—')).toBeTruthy();
  });
});

describe('Rating', () => {
  it('renders nothing without source data', async () => {
    const { queryByText } = await wrap(<Rating />);
    expect(queryByText(/отзывов/)).toBeNull();
  });

  it('renders rating and review count when provided', async () => {
    const { getByText } = await wrap(<Rating rating={4.8} count={123} />);
    expect(getByText('4,8 · 123 отзывов')).toBeTruthy();
  });
});

describe('FilterChip', () => {
  it('reports selected state and handles presses', async () => {
    const onPress = jest.fn();
    const { getByRole } = await wrap(<FilterChip label="Ozon" selected onPress={onPress} />);
    const chip = getByRole('button', { name: 'Ozon' });
    expect(chip.props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(chip);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('FavoriteButton', () => {
  it('toggles favorite state in the store', async () => {
    const { getByLabelText } = await wrap(
      <FavoriteButton active={false} onPress={() => useShopStore.getState().toggleFavorite(offer)} />,
    );
    fireEvent.press(getByLabelText('В избранное'));
    expect(useShopStore.getState().favorites).toHaveLength(1);
  });
});

describe('ProductCard', () => {
  it('shows only source-provided fields and adds to cart', async () => {
    const { getByText, getByLabelText, queryByText } = await wrap(<ProductCard offer={offer} />);
    expect(getByText('Беспроводные наушники X200')).toBeTruthy();
    expect(getByText('1\u00A0234\u00A0567 ₽')).toBeTruthy();
    expect(getByText('Wildberries')).toBeTruthy();
    expect(queryByText(/отзывов/)).toBeNull();
    fireEvent.press(getByLabelText('В корзину'));
    expect(useShopStore.getState().cart).toHaveLength(1);
    expect(useShopStore.getState().cart[0]?.qty).toBe(1);
  });

  it('renders an em-dash price for unknown prices', async () => {
    const { getByText } = await wrap(<ProductCard offer={{ ...offer, priceRub: null }} />);
    expect(getByText('—')).toBeTruthy();
  });
});

describe('SearchBar', () => {
  it('acts as a pressable display field in display mode', async () => {
    const onPress = jest.fn();
    const { getByLabelText } = await wrap(<SearchBar placeholder="Что ищите?" onPress={onPress} />);
    fireEvent.press(getByLabelText('Что ищите?'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('emits text changes and submit in input mode', async () => {
    const onChangeText = jest.fn();
    const onSubmit = jest.fn();
    const { getByLabelText } = await wrap(
      <SearchBar value="науш" onChangeText={onChangeText} onSubmit={onSubmit} testID="q" />,
    );
    const input = getByLabelText('Поисковый запрос');
    fireEvent.changeText(input, 'наушники');
    expect(onChangeText).toHaveBeenCalledWith('наушники');
    await fireEvent(input, 'onSubmitEditing');
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
