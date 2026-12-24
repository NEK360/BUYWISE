import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { GlassTabBar } from '../../components/GlassTabBar';
import { TABS } from '../tabs';
import { useShopStore } from '../../stores/useShopStore';

describe('tab model', () => {
  it('defines the four master tabs in order', () => {
    expect(TABS.map((t) => t.name)).toEqual(['index', 'favorites', 'cart', 'profile']);
    expect(TABS.map((t) => t.title)).toEqual(['Главная', 'Избранное', 'Корзина', 'Профиль']);
  });
});

describe('GlassTabBar', () => {
  const routes = [
    { name: 'index', key: 'k-index', params: undefined },
    { name: 'favorites', key: 'k-favorites', params: undefined },
    { name: 'cart', key: 'k-cart', params: undefined },
    { name: 'profile', key: 'k-profile', params: undefined },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    useShopStore.setState({
      favorites: [], cart: [], history: [], themeMode: 'light',
      profile: { firstName: '', lastName: '', city: 'Изобильный' },
      marketplaceKeys: [], adultOnly: false, hydrated: true,
    });
  });

  it('navigates on tab press and shows the cart badge', async () => {
    useShopStore.setState({
      cart: [
        { id: '1', stableKey: 'a', source: 'WB', title: 'A', priceRub: 1, url: null, seller: null, inStock: null, observedAt: null, comparable: false, currencyExplicit: null, qty: 2, addedAt: '' },
        { id: '2', stableKey: 'b', source: 'WB', title: 'B', priceRub: 1, url: null, seller: null, inStock: null, observedAt: null, comparable: false, currencyExplicit: null, qty: 1, addedAt: '' },
      ],
    });
    const navigation = {
      emit: jest.fn(() => ({ defaultPrevented: false })),
      navigate: jest.fn(),
    };
    await render(
      <ThemeProvider>
        <GlassTabBar state={{ routes, index: 0 }} navigation={navigation} />
      </ThemeProvider>,
    );
    expect(screen.getByText('3')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Избранное'));
    expect(navigation.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'tabPress', target: 'k-favorites' }),
    );
    expect(navigation.navigate).toHaveBeenCalledWith('favorites', undefined);
  });

  it('uses Expo Router SDK tab-bar emitter and navigateToTab route-key contract', async () => {
    const emitter = { emit: jest.fn(() => ({ defaultPrevented: false })) };
    const navigateToTab = jest.fn();
    await render(
      <ThemeProvider>
        <GlassTabBar state={{ routes, index: 0 }} emitter={emitter} navigateToTab={navigateToTab} insets={{ bottom: 7 }} />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByLabelText('Корзина'));
    expect(emitter.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'k-cart', canPreventDefault: true });
    expect(navigateToTab).toHaveBeenCalledWith('k-cart');
  });

  it('falls back to Expo Router when navigation is missing from tab-bar props', async () => {
    const router = require('expo-router').useRouter();
    await render(
      <ThemeProvider>
        <GlassTabBar state={{ routes, index: 0 }} />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByLabelText('Корзина'));
    expect(router.navigate).toHaveBeenCalledWith('/(tabs)/cart');
  });

  it('does not navigate when the focused tab is pressed', async () => {
    const navigation = {
      emit: jest.fn(() => ({ defaultPrevented: false })),
      navigate: jest.fn(),
    };
    await render(
      <ThemeProvider>
        <GlassTabBar state={{ routes, index: 0 }} navigation={navigation} />
      </ThemeProvider>,
    );
    await fireEvent.press(screen.getByLabelText('Главная'));
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});
