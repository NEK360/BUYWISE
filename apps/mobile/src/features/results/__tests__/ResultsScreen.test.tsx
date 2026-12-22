import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../../theme/ThemeProvider';
import { ResultsScreen } from '../ResultScreens';
import { useSearchStore } from '../../../stores/useSearchStore';
import { DEFAULT_FILTERS } from '../grouping';
import type { Offer, SearchResult } from '../../../types/offer';

const exactWb: Offer = {
  id: '1', stableKey: 'wb|https://example.com/1', source: 'Wildberries', title: 'Наушники WB',
  priceRub: 1000, url: 'https://example.com/1', seller: null, inStock: true, observedAt: null, comparable: true, currencyExplicit: null, matchKind: 'exact',
};
const exactOzon: Offer = {
  id: '2', stableKey: 'ozon|https://example.com/2', source: 'Ozon', title: 'Наушники Ozon',
  priceRub: 1200, url: 'https://example.com/2', seller: null, inStock: true, observedAt: null, comparable: true, currencyExplicit: null, matchKind: 'exact',
};
const otherDns: Offer = {
  id: '3', stableKey: 'dns|https://example.com/3', source: 'DNS', title: 'Другие наушники',
  priceRub: 900, url: 'https://example.com/3', seller: null, inStock: false, observedAt: null, comparable: false, currencyExplicit: null,
};
const unknownPrice: Offer = {
  id: '4', stableKey: 'wb|https://example.com/4', source: 'Wildberries', title: 'Товар без цены',
  priceRub: null, url: 'https://example.com/4', seller: null, inStock: true, observedAt: null, comparable: false, currencyExplicit: null,
};

const result: SearchResult = {
  query: 'наушники',
  offers: [exactWb, exactOzon, otherDns, unknownPrice],
  cheapestComparable: exactWb,
  sourceOutcomes: [],
  complete: true,
  warnings: [],
  checkedAt: '2026-12-22T10:00:00Z',
  maxPriceRub: null,
  preferredBrands: [],
};

beforeEach(() => {
  useSearchStore.setState({
    request: { mode: 'text', query: 'наушники' },
    status: 'success',
    result,
    error: null,
    filters: { ...DEFAULT_FILTERS },
  });
});

describe('ResultsScreen', () => {
  it('groups exact offers, shows cheapest and real price spread', async () => {
    await render(
      <ThemeProvider>
        <ResultsScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Тот же товар')).toBeTruthy();
    expect(screen.getByText('Другие предложения')).toBeTruthy();
    expect(screen.getByText('Наушники WB')).toBeTruthy();
    expect(screen.getByText('Другие наушники')).toBeTruthy();
    expect(screen.getByText(/Самая низкая сопоставимая цена/)).toBeTruthy();
    expect(screen.getByText(/Разница цен/)).toBeTruthy();
    expect(screen.getAllByText(/200 ₽/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(1);
  });

  it('filters out-of-stock offers when the stock filter is on', async () => {
    await render(
      <ThemeProvider>
        <ResultsScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Другие наушники')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Фильтры и сортировка'));
    await fireEvent.press(screen.getByText('В наличии'));
    await fireEvent.press(screen.getByText(/Показать результаты/));
    expect(useSearchStore.getState().filters.inStockOnly).toBe(true);
    expect(screen.queryByText('Другие наушники')).toBeNull();
  });

  it('shows empty results and source failure warnings without substituting demo offers', async () => {
    useSearchStore.setState({
      result: {
        ...result,
        offers: [],
        cheapestComparable: null,
        sourceOutcomes: [{ source: 'wildberries', status: 'blocked', elapsedMs: 120, observedAt: null, errorCode: 'transport_down', retryAfterS: null, offersReturned: 0, errorMessage: null }],
        complete: false,
        warnings: ['Wildberries: источник временно недоступен.'],
      },
    });
    await render(
      <ThemeProvider>
        <ResultsScreen />
      </ThemeProvider>,
    );
    expect(await screen.findByText('Wildberries: источник временно недоступен.')).toBeTruthy();
    expect(screen.getByText('Частичные результаты: не все источники ответили. Цены могут измениться на странице магазина.')).toBeTruthy();
    expect(screen.getByText(/Ни один источник не подтвердил успешный ответ/)).toBeTruthy();
    await fireEvent.press(screen.getByText(/Статусы источников: 0 из 1 ответили/));
    expect(screen.getByText(/wildberries · 0 предложений · transport_down/)).toBeTruthy();
    expect(screen.getByText('заблокирован')).toBeTruthy();
    expect(screen.getByText('Ничего не нашлось по этим условиям')).toBeTruthy();
    expect(screen.queryByText('Наушники WB')).toBeNull();
  });
});
