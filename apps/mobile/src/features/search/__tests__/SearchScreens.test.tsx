import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { TextSearchScreen, LinkSearchScreen, SkuSearchScreen, PhotoSearchScreen } from '../SearchScreens';
import { useShopStore } from '../../../stores/useShopStore';
import { useSearchStore } from '../../../stores/useSearchStore';
import { apiClient } from '../../../api/client';

function wrap(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function routerMock() {
  return useRouter() as unknown as { push: jest.Mock; replace: jest.Mock };
}

beforeEach(() => {
  jest.clearAllMocks();
  useShopStore.setState({
    favorites: [], cart: [], history: [], themeMode: 'light',
    profile: { firstName: '', lastName: '', city: 'Изобильный' },
    marketplaceKeys: [], adultOnly: false, hydrated: true,
  });
  useSearchStore.setState({ request: null, status: 'idle', result: null, error: null });
});

describe('TextSearchScreen', () => {
  it('shows mode segment and switches mode via router.replace', async () => {
    await wrap(<TextSearchScreen />);
    expect(screen.getByText('Текст')).toBeTruthy();
    expect(screen.getByText('Фото')).toBeTruthy();
    expect(screen.getByText('Ссылка')).toBeTruthy();
    expect(screen.getByText('Артикул')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Поиск: Фото'));
    expect(routerMock().replace).toHaveBeenCalledWith('/photo');
  });

  it('validates the minimum query length', async () => {
    await wrap(<TextSearchScreen />);
    await fireEvent.changeText(screen.getByLabelText('Поисковый запрос'), 'н');
    expect(screen.getByText('Минимум 2 символа.')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Найти'));
    expect(routerMock().push).not.toHaveBeenCalledWith('/processing');
  });

  it('does not silently drop an invalid budget and run an unrestricted search', async () => {
    await wrap(<TextSearchScreen />);
    await fireEvent.changeText(screen.getByLabelText('Поисковый запрос'), 'наушники');
    await fireEvent.changeText(screen.getByLabelText('Максимальный бюджет в рублях'), '0');
    expect(screen.getByText(/Укажите сумму от 1 до/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Найти'));
    expect(routerMock().push).not.toHaveBeenCalledWith('/processing');
    expect(useSearchStore.getState().request).toBeNull();
  });

  it('starts processing, saves history and stores the request on submit', async () => {
    await wrap(<TextSearchScreen />);
    await fireEvent.changeText(screen.getByLabelText('Поисковый запрос'), 'наушники');
    await fireEvent.press(screen.getByLabelText('Найти'));
    expect(routerMock().push).toHaveBeenCalledWith('/processing');
    const search = useSearchStore.getState();
    expect(search.request).toMatchObject({ mode: 'text', query: 'наушники' });
    expect(search.status).toBe('idle');
    expect(useShopStore.getState().history[0]?.label).toBe('наушники');
  });
});

describe('LinkSearchScreen', () => {
  it('validates https links and pastes from the clipboard', async () => {
    await wrap(<LinkSearchScreen />);
    const input = screen.getByLabelText('Ссылка на товар');
    await fireEvent.changeText(input, 'example.com/item');
    expect(screen.getByText(/Нужна полная ссылка/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Вставить из буфера обмена'));
    // Clipboard mock yields a valid https URL.
    expect(screen.queryByText(/Нужна полная ссылка/)).toBeNull();
    await fireEvent.press(screen.getByLabelText('Найти товар'));
    expect(routerMock().push).toHaveBeenCalledWith('/processing');
    expect(useSearchStore.getState().request).toMatchObject({ mode: 'link', url: 'https://example.com/item/1' });
  });
});

describe('SkuSearchScreen', () => {
  it('validates code length and submits', async () => {
    await wrap(<SkuSearchScreen />);
    const input = screen.getByLabelText('Артикул товара');
    await fireEvent.changeText(input, '12');
    expect(screen.getByText('Минимум 3 символа.')).toBeTruthy();
    await fireEvent.changeText(input, '123456');
    await fireEvent.press(screen.getByLabelText('Найти по артикулу'));
    expect(routerMock().push).toHaveBeenCalledWith('/processing');
    expect(useSearchStore.getState().request).toMatchObject({ mode: 'sku', code: '123456' });
  });
});

describe('PhotoSearchScreen', () => {
  it('fails closed when purchase access is unavailable and offers no fake payment action', async () => {
    jest.spyOn(apiClient, 'featureAccess').mockResolvedValue({
      features: {
        photo_search: { available: false, requiresSubscription: true, purchaseAvailable: false, reason: 'entitlements_not_configured' },
        link_search: { available: true, requiresSubscription: false, purchaseAvailable: false, reason: 'free' },
      },
    });
    await wrap(<PhotoSearchScreen />);
    expect(await screen.findByText('Поиск по фото доступен по подписке')).toBeTruthy();
    expect(screen.getByText(/Подписки и оформление покупки пока не подключены/)).toBeTruthy();
    expect(screen.queryByText('Сделать фото')).toBeNull();
    expect(screen.queryByText(/Оплатить|Купить подписку|Подписка оформлена/)).toBeNull();
    expect(screen.getByText('Поиск по названию и ссылке остаётся бесплатным.')).toBeTruthy();
    expect(useSearchStore.getState().request).toBeNull();
  });
});
