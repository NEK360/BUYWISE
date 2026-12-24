import type { CartItem, FavoriteItem, Offer, SearchResult } from '../types/offer';
import { DEFAULT_FILTERS } from '../features/results/grouping';
import { useSearchStore } from '../stores/useSearchStore';
import { useShopStore } from '../stores/useShopStore';

/**
 * Вымышленные значения используются только в закрытом локальном маршруте
 * предварительного просмотра. Источники и названия явно помечены как ДЕМО;
 * ссылки и изображения продавцов отсутствуют. Модуль загружается только при
 * включённом __DEV__ и локальном флаге предварительного просмотра.
 */
const DEMO_OFFERS: Offer[] = [
  {
    id: 'demo-exact-a', stableKey: 'demo|exact-a', source: 'ДЕМО · Пример A',
    title: 'ДЕМО · Наушники беспроводные X1', priceRub: 24_990, url: null,
    seller: 'Локальный просмотр интерфейса', inStock: true, observedAt: '2026-12-22T12:00:00.000Z',
    comparable: true, currencyExplicit: null, matchKind: 'exact', matchConfidence: 'high', matchReason: 'Демонстрационные данные',
    article: 'ДЕМО-X1', rating: 4.8, ratingCount: 120,
  },
  {
    id: 'demo-exact-b', stableKey: 'demo|exact-b', source: 'ДЕМО · Пример B',
    title: 'ДЕМО · Наушники X1, версия B', priceRub: 26_490, url: null,
    seller: 'Локальный просмотр интерфейса', inStock: true, observedAt: '2026-12-22T12:00:00.000Z',
    comparable: true, currencyExplicit: null, matchKind: 'exact', matchConfidence: 'medium', matchReason: 'Демонстрационные данные',
    article: 'ДЕМО-X1', rating: 4.6, ratingCount: 85,
  },
  {
    id: 'demo-similar', stableKey: 'demo|similar', source: 'ДЕМО · Пример C',
    title: 'ДЕМО · Наушники похожей категории Y2', priceRub: 19_990, url: null,
    seller: 'Локальный просмотр интерфейса', inStock: false, observedAt: '2026-12-22T12:00:00.000Z',
    comparable: false, currencyExplicit: null, matchKind: 'similar', matchConfidence: 'low', matchReason: 'Демонстрационные данные',
    article: 'ДЕМО-Y2', rating: 4.4, ratingCount: 47,
  },
  {
    id: 'demo-alternative', stableKey: 'demo|alternative', source: 'ДЕМО · Пример D',
    title: 'ДЕМО · Альтернативная модель Z3', priceRub: 17_500, url: null,
    seller: 'Локальный просмотр интерфейса', inStock: null, observedAt: '2026-12-22T12:00:00.000Z',
    comparable: false, currencyExplicit: null, matchKind: 'alternative', matchConfidence: 'low', matchReason: 'Демонстрационные данные',
    article: 'ДЕМО-Z3', rating: null, ratingCount: null,
  },
];

export function seedLocalVisualPreview(): void {
  const offers = DEMO_OFFERS.map((offer) => ({ ...offer }));
  const cheapestComparable = offers.filter((offer) => offer.comparable).sort((a, b) => (a.priceRub ?? Infinity) - (b.priceRub ?? Infinity))[0] ?? null;
  const result: SearchResult = {
    mode: 'text',
    query: 'ДЕМО · Наушники X1',
    offers,
    cheapestComparable,
    sourceOutcomes: offers.map((offer) => ({ source: offer.source, status: 'demo', elapsedMs: 0, observedAt: offer.observedAt, errorCode: null, retryAfterS: null })),
    complete: false,
    warnings: ['Локальные демонстрационные значения для UI-проверки; это не предложения магазинов.'],
    checkedAt: '2026-12-22T12:00:00.000Z',
    maxPriceRub: null,
    preferredBrands: [],
  };

  useSearchStore.setState({
    request: { mode: 'text', query: result.query },
    status: 'success',
    result,
    error: null,
    filters: { ...DEFAULT_FILTERS },
  });
  useShopStore.setState({
    profile: { firstName: 'ДЕМО', lastName: 'Предпросмотр', city: 'Изобильный' },
    favorites: [
      { ...offers[0]!, savedAt: result.checkedAt! },
      { ...offers[2]!, savedAt: result.checkedAt! },
    ] satisfies FavoriteItem[],
    cart: [
      { ...offers[0]!, qty: 1, addedAt: result.checkedAt! },
      { ...offers[1]!, qty: 2, addedAt: result.checkedAt! },
    ] satisfies CartItem[],
    themeMode: 'dark',
  });
}
