import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { TextSearchScreen, LinkSearchScreen, SkuSearchScreen, PhotoSearchScreen } from '../SearchScreens';
import { useShopStore } from '../../../stores/useShopStore';
import { useSearchStore } from '../../../stores/useSearchStore';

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
  it('offers camera and gallery entry points with an honest explanation', async () => {
    await wrap(<PhotoSearchScreen />);
    expect(screen.getByText('Сделать фото')).toBeTruthy();
    expect(screen.getByText('Выбрать из галереи')).toBeTruthy();
    expect(screen.getByText(/Как проходит поиск по фото/)).toBeTruthy();
    expect(screen.getByText(/Сервер определит товар на снимке/)).toBeTruthy();
    // Picker mock cancels: no preview, no crash, no fake search start.
    await fireEvent.press(screen.getByLabelText('Выбрать фото из галереи'));
    expect(useSearchStore.getState().request).toBeNull();
  });
});
