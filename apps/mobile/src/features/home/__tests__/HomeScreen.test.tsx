import React from 'react';
import { act, render, fireEvent, screen, waitFor } from '@testing-library/react-native';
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
  it('shows one unified search entry, a photo action and query ideas without inventing collection offers', async () => {
    useShopStore.setState({ searchIntroSeen: true, hydrated: true });
    await render(<ThemeProvider><HomeScreen /></ThemeProvider>);
    await waitFor(() => expect(screen.getByLabelText('Поиск')).toBeTruthy());
    expect(screen.getByLabelText('BUYWISE')).toBeTruthy();
    expect(screen.getByLabelText('Город: Изобильный')).toBeTruthy();
    expect(screen.getByLabelText('Найти товары по фото')).toBeTruthy();
    expect(screen.queryByLabelText('Текст')).toBeNull();
    expect(screen.queryByLabelText('Фото')).toBeNull();
    expect(screen.queryByLabelText('Ссылка')).toBeNull();
    expect(screen.queryByLabelText('Артикул')).toBeNull();
    expect(screen.getByText('Популярные запросы')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Подборки пока не загрузились/)).toBeTruthy());
    expect(screen.queryByText(/\d+\s?₽/)).toBeNull();
  });

  it('shows the four search modes in the first-run guide after local settings hydrate', async () => {
    useShopStore.setState({ searchIntroSeen: false, hydrated: false });
    await render(<ThemeProvider><HomeScreen /></ThemeProvider>);
    expect(screen.queryByText('Один поиск — четыре способа')).toBeNull();
    await act(async () => { useShopStore.setState({ hydrated: true }); });
    await waitFor(() => expect(screen.getByText('Один поиск — четыре способа')).toBeTruthy());
    expect(screen.getByText('Текст')).toBeTruthy();
    expect(screen.getByText('Фото')).toBeTruthy();
    expect(screen.getByText('Ссылка')).toBeTruthy();
    expect(screen.getByText('Артикул')).toBeTruthy();
  });

  it('starts a real text search when a popular query is tapped', async () => {
    await render(<ThemeProvider><HomeScreen /></ThemeProvider>);
    await fireEvent.press(screen.getByLabelText('Найти: Наушники Sony'));
    expect(useSearchStore.getState().request).toMatchObject({ mode: 'text', query: 'Наушники Sony' });
    expect((useRouter() as unknown as { push: jest.Mock }).push).toHaveBeenCalledWith('/processing');
    expect(useShopStore.getState().history[0]?.query).toBe('Наушники Sony');
  });
});
