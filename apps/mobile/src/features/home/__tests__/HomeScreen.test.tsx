import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { HomeScreen } from '../HomeScreen';
import { searchService } from '../../../services/SearchService';
import { useShopStore } from '../../../stores/useShopStore';
import { useSearchStore } from '../../../stores/useSearchStore';

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(searchService, 'searchText').mockRejectedValue(new Error('offline'));
  useShopStore.setState({
    favorites: [], cart: [], history: [], viewedOffers: [], searchIntroSeen: true, themeMode: 'dark',
    profile: { firstName: '', lastName: '', city: 'Изобильный' },
    marketplaceKeys: [], adultOnly: false, hydrated: true,
  });
  useSearchStore.setState({ request: null, status: 'idle', result: null, error: null });
});

afterEach(() => jest.restoreAllMocks());

describe('HomeScreen reference layout', () => {
  it('shows the four live search modes and query ideas without inventing collection offers', async () => {
    useShopStore.setState({ searchIntroSeen: false, hydrated: true });
    await render(<ThemeProvider><HomeScreen /></ThemeProvider>);
    await waitFor(() => expect(screen.getByLabelText('Текст')).toBeTruthy());
    expect(screen.getByLabelText('BUYWISE')).toBeTruthy();
    expect(screen.getByLabelText('Город: Изобильный')).toBeTruthy();
    expect(screen.getByLabelText('Текст')).toBeTruthy();
    expect(screen.getByLabelText('Фото')).toBeTruthy();
    expect(screen.getByLabelText('Ссылка')).toBeTruthy();
    expect(screen.getByLabelText('Артикул')).toBeTruthy();
    expect(screen.getByText('Популярные запросы')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Подборки пока не загрузились/)).toBeTruthy());
    expect(screen.queryByText(/\d+\s?₽/)).toBeNull();
  });

  it('starts a real text search when a popular query is tapped', async () => {
    await render(<ThemeProvider><HomeScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByLabelText('Найти: Наушники Sony'));
    expect(useSearchStore.getState().request).toMatchObject({ mode: 'text', query: 'Наушники Sony' });
    expect((useRouter() as unknown as { push: jest.Mock }).push).toHaveBeenCalledWith('/processing');
    expect(useShopStore.getState().history[0]?.query).toBe('Наушники Sony');
  });
});
