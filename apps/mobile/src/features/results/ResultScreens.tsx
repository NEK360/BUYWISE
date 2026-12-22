import { useEffect, useMemo, useRef } from 'react';
import { FlatList, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ProductCard } from '../../components/ProductCard';
import { SkeletonCard } from '../../components/Skeleton';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Icon } from '../../components/Icon';
import { PriceLabel } from '../../components/PriceLabel';
import { FilterChip } from '../../components/FilterChip';
import { GlassContainer } from '../../components/GlassContainer';
import { useSearchStore } from '../../stores/useSearchStore';
import { useShopStore } from '../../stores/useShopStore';
import { useReduceMotion } from '../../hooks/useAccessibility';
import { httpsUrlOrNull } from '../../api/mappers';
import { formatRub } from '../../components/PriceLabel';
import { API_BASE_URL } from '../../api/client';
import type { Offer } from '../../types/offer';
import {
  applyFilters,
  availableStores,
  groupOffers,
  priceSpread,
  sortOffers,
  type SortKey,
} from './grouping';
import { featureEnabled } from '../../services/featureFlags';
import { useAdsEligibility } from '../../services/ads';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'relevance', label: 'Релевантность' },
  { key: 'priceAsc', label: 'Цена ↑' },
  { key: 'priceDesc', label: 'Цена ↓' },
  { key: 'rating', label: 'Рейтинг' },
  { key: 'reviews', label: 'Отзывы' },
];

const PROCESSING_TITLE = 'Ищем предложения';
const PROCESSING_SUBTITLE = 'Опрашиваем магазины и сравниваем цены';

export function ProcessingScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const request = useSearchStore((s) => s.request);
  const status = useSearchStore((s) => s.status);
  const result = useSearchStore((s) => s.result);
  const error = useSearchStore((s) => s.error);
  const execute = useSearchStore((s) => s.execute);
  const { colors, typography, spacing } = theme;

  useEffect(() => {
    if (!request) return;
    if (status === 'idle') void execute();
  }, [request, status, execute]);

  useEffect(() => {
    if (status === 'success' && result) {
      const target = request?.mode === 'photo' ? '/photo-results' : '/results';
      // Small delay so the waiting state is perceptible (never a fake progress claim).
      const t = setTimeout(() => router.replace(target as never), 350);
      return () => clearTimeout(t);
    }
    if (status === 'error') {
      const t = setTimeout(() => router.replace('/search-error'), 350);
      return () => clearTimeout(t);
    }
  }, [status, result, request, router]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
      <ScreenHeader title={PROCESSING_TITLE} onBack={() => router.back()} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.xl, paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[typography.headline, { marginBottom: spacing.md }]}>
          {requestQueryLabel(request)}
        </Text>
        {[0, 1, 2].map((i) => (
          <SkeletonCard key={i} />
        ))}
        <Text style={[typography.caption, { textAlign: 'center', marginTop: spacing.md }]}>
          Это может занять до пары минут, если магазин отвечает медленно. Не закрывайте приложение.
        </Text>
      </ScrollView>
    </View>
  );
}

function requestQueryLabel(request: ReturnType<typeof useSearchStore.getState>['request']): string {
  if (!request) return '';
  switch (request.mode) {
    case 'text':
      return request.query ?? '';
    case 'link':
      return 'Товар по ссылке';
    case 'sku':
      return request.code ?? '';
    case 'photo':
      return 'Поиск по фото';
  }
}

const GROUP_TITLES: Record<string, { title: string; subtitle: string }> = {
  exact: { title: 'Тот же товар', subtitle: 'Предложения с подтверждённой идентичностью товара' },
  similar: { title: 'Похожие товары', subtitle: 'Похожие по запросу, но не тот же товар' },
  alternatives: { title: 'Альтернативы', subtitle: 'Другие варианты из выборки' },
  others: { title: 'Другие предложения', subtitle: 'Остальные предложения выборки без подтверждённой идентичности товара' },
};

function ResultsHeader({ result }: { result: NonNullable<ReturnType<typeof useSearchStore.getState>['result']> }) {
  const theme = useTheme();
  const cheapest = result.cheapestComparable;
  const spread = priceSpread(groupOffers(result.offers).exact);
  return (
    <View
      style={{
        padding: theme.spacing.lg,
        borderRadius: theme.radii.lg,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.border,
        marginBottom: theme.spacing.lg,
      }}
    >
      <Text style={theme.typography.caption}>НАЙДЕНО ПРЕДЛОЖЕНИЙ</Text>
      <Text style={[theme.typography.display, { marginTop: 4 }]}>{result.offers.length}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, marginTop: spacingTop(theme) }}>
        {cheapest ? (
          <Text style={theme.typography.bodySm}>
            Самый доступный «тот же товар»: <PriceLabel value={cheapest.priceRub} size="md" /> · {cheapest.source}
          </Text>
        ) : (
          <Text style={theme.typography.bodySm}>Подтверждённых совпадений с ценой пока нет.</Text>
        )}
      </View>
      {result.recognizedProduct ? (
        <Text style={[theme.typography.bodySm, { marginTop: spacingTop(theme) }]}>
          На фото: {result.recognizedProduct.title}
          {result.recognizedProduct.confidence === 'low' ? ' · распознано приблизительно, сверьте результаты' : ''}
        </Text>
      ) : null}
      {result.sourceCard?.title ? (
        <Text style={[theme.typography.bodySm, { marginTop: spacingTop(theme) }]}>
          Товар по ссылке: {result.sourceCard.title} · {result.sourceCard.source}
          {result.sourceCard.priceRub !== null ? (
            <>
              {' · '}<PriceLabel value={result.sourceCard.priceRub} size="md" />
            </>
          ) : null}
        </Text>
      ) : null}
      {spread && cheapest ? (
        <Text style={[theme.typography.caption, { marginTop: theme.spacing.xs }]}>
          Разница цен между самым доступным и самым дорогим из подтверждённых: {formatRub(spread.spreadRub)}
        </Text>
      ) : null}
      <Text style={[theme.typography.caption, { marginTop: theme.spacing.sm }]}>
        {result.complete ? 'Проверены все доступные источники.' : 'Частичные результаты: не все источники ответили.'}
        {' '}Цены могут отличаться на странице магазина.
      </Text>
    </View>
  );
}

function spacingTop(theme: ReturnType<typeof useTheme>): number {
  return theme.spacing.sm;
}

export function ResultsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const result = useSearchStore((s) => s.result);
  const filters = useSearchStore((s) => s.filters);
  const setFilters = useSearchStore((s) => s.setFilters);
  const request = useSearchStore((s) => s.request);
  const execute = useSearchStore((s) => s.execute);

  const storeLabels = useMemo(() => (result ? availableStores(result.offers) : []), [result]);
  const hasRating = useMemo(() => result?.offers.some((o) => o.rating != null) ?? false, [result]);
  const hasReviews = useMemo(() => result?.offers.some((o) => o.ratingCount != null) ?? false, [result]);
  const hasInStockField = useMemo(() => result?.offers.some((o) => o.inStock !== null) ?? false, [result]);
  const visible = useMemo(
    () => (result ? sortOffers(applyFilters(result.offers, filters), filters.sort) : []),
    [result, filters],
  );
  const groups = useMemo(() => {
    if (!result) return [];
    const g = groupOffers(visible);
    return [
      { key: 'exact', offers: g.exact },
      { key: 'similar', offers: g.similar },
      { key: 'alternatives', offers: g.alternatives },
      { key: 'others', offers: g.others },
    ].filter((x) => x.offers.length > 0);
  }, [visible, result]);

  const openOffer = (offer: Offer) => {
    router.push(`/product/${encodeURIComponent(offer.stableKey)}` as never);
  };

  const repeat = () => {
    if (request) {
      void execute();
    }
  };

  if (!result) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingTop: insets.top }}>
        <ScreenHeader title="Результаты" onBack={() => router.back()} />
        <EmptyState icon="search" title="Результаты не загружены" message="Запустите поиск, чтобы здесь появились предложения магазинов." actionLabel="Перейти к поиску" onAction={() => router.push('/search')} />
      </View>
    );
  }

  const sortVisible = SORT_OPTIONS.filter((o) => {
    if (o.key === 'rating') return hasRating;
    if (o.key === 'reviews') return hasReviews;
    return true;
  });

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <View style={{ paddingTop: insets.top }}>
        <ScreenHeader
          title="Результаты"
          subtitle={request?.query ? `По запросу: ${request.query}` : undefined}
          onBack={() => router.back()}
          right={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Повторить поиск"
              hitSlop={8}
              onPress={repeat}
              style={({ pressed }) => ({
                width: 48,
                height: 48,
                borderRadius: theme.radii.full,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Icon name="refresh" size={22} color={theme.colors.accent} />
            </Pressable>
          }
        />
      </View>

      <FlatList
        data={[]}
        renderItem={() => null}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: theme.spacing.screen }}>
            <ResultsHeader result={result} />
            {result.warnings.length ? (
              <View style={{ padding: theme.spacing.md, borderRadius: theme.radii.md, backgroundColor: theme.colors.surfaceSecondary, marginBottom: theme.spacing.lg }}>
                <Text style={theme.typography.caption}>{result.warnings.join(' ')}</Text>
              </View>
            ) : null}

            <View style={{ gap: theme.spacing.md }}>
              <View>
                <Text style={theme.typography.headline}>Сортировка</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.sm, paddingTop: theme.spacing.sm }}>
                  {sortVisible.map((o) => (
                    <FilterChip key={o.key} label={o.label} selected={filters.sort === o.key} onPress={() => setFilters({ sort: o.key })} />
                  ))}
                </ScrollView>
              </View>

              {storeLabels.length > 1 ? (
                <View>
                  <Text style={theme.typography.headline}>Магазины</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.sm, paddingTop: theme.spacing.sm }}>
                    <FilterChip label="Все" selected={filters.stores.length === 0} onPress={() => setFilters({ stores: [] })} />
                    {storeLabels.map((label) => {
                      const selected = filters.stores.includes(label);
                      return (
                        <FilterChip
                          key={label}
                          label={label}
                          selected={selected}
                          onPress={() =>
                            setFilters({
                              stores: selected ? filters.stores.filter((s) => s !== label) : [...filters.stores, label],
                            })
                          }
                        />
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}

              {filters.maxPriceRub ? (
                <View>
                  <Text style={theme.typography.headline}>Бюджет</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, marginTop: theme.spacing.sm }}>
                    <Text style={theme.typography.bodySm}>До {formatRub(filters.maxPriceRub)}</Text>
                    <FilterChip label="Сбросить" onPress={() => setFilters({ maxPriceRub: null })} />
                  </View>
                </View>
              ) : null}

              {hasInStockField ? (
                <FilterChip label="Только в наличии" selected={filters.inStockOnly} onPress={() => setFilters({ inStockOnly: !filters.inStockOnly })} />
              ) : null}
            </View>
          </View>
        }
        ListEmptyComponent={() => null}
        contentContainerStyle={{ paddingBottom: 130, paddingTop: theme.spacing.lg }}
        showsVerticalScrollIndicator={false}
        ListFooterComponent={
          <View style={{ paddingHorizontal: theme.spacing.screen, gap: theme.spacing.xl }}>
            {visible.length === 0 ? (
              <EmptyState
                icon="search"
                title="Ничего не нашлось по этим условиям"
                message="Попробуйте изменить фильтры или уточнить запрос."
                actionLabel="Изменить запрос"
                onAction={() => router.push('/search')}
              />
            ) : (
              groups.map((group) => (
                <View key={group.key}>
                  <Text style={theme.typography.title3}>{GROUP_TITLES[group.key]?.title ?? group.key}</Text>
                  <Text style={[theme.typography.caption, { marginTop: 2, marginBottom: theme.spacing.md }]}>
                    {GROUP_TITLES[group.key]?.subtitle}
                  </Text>
                  <View style={{ gap: theme.spacing.md }}>
                    {group.offers.map((offer, i) => (
                      <ProductCard key={offer.stableKey} offer={offer} index={i} onPressDetails={openOffer} />
                    ))}
                  </View>
                </View>
              ))
            )}
            <Text style={[theme.typography.caption, { textAlign: 'center', paddingBottom: theme.spacing.lg }]}>
              Данные получены {formatCheckedAt(result.checkedAt)}. Перед покупкой проверьте цену и наличие на странице магазина.
            </Text>
            <Pressable accessibilityRole="button" onPress={repeat} style={{ alignSelf: 'center' }}>
              <Text style={[theme.typography.buttonMd, { color: theme.colors.accent }]}>Повторить поиск</Text>
            </Pressable>
          </View>
        }
      />
    </View>
  );
}

function formatCheckedAt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function PhotoResultsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const result = useSearchStore((s) => s.result);
  const request = useSearchStore((s) => s.request);
  const error = useSearchStore((s) => s.error);
  const status = useSearchStore((s) => s.status);
  const { colors, typography, spacing } = theme;

  // Photo search runs as an async server job; errors land in the store and render below.
  if (!result && status !== 'running') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
        <ScreenHeader title="Поиск по фото" onBack={() => router.back()} />
        <EmptyState
          icon="camera"
          title="Поиск по фото пока не подключён"
          message="Серверный поиск по изображению появится на следующем этапе. Сейчас можно найти товар по названию, ссылке или артикулу."
          actionLabel="Найти по названию"
          onAction={() => router.replace('/search')}
        />
      </View>
    );
  }

  if (result) {
    // Reuse the standard results presentation for photo hits when the backend provides them.
    return <ResultsScreen />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
      <ScreenHeader title="Поиск по фото" onBack={() => router.back()} />
      <View style={{ paddingHorizontal: spacing.screen, paddingTop: spacing.xl }}>
        <Text style={[typography.headline, { marginBottom: spacing.md }]}>{request?.photoUri ? 'Обрабатываем фото…' : ''}</Text>
        {[0, 1].map((i) => (
          <SkeletonCard key={i} />
        ))}
      </View>
    </View>
  );
}

export function PhotoProcessingScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const status = useSearchStore((s) => s.status);
  const result = useSearchStore((s) => s.result);
  const error = useSearchStore((s) => s.error);
  const execute = useSearchStore((s) => s.execute);
  const request = useSearchStore((s) => s.request);
  const { colors, typography, spacing } = theme;
  // Ad pause slot may render only while THIS search is still running, only
  // with the local flag on, and only when the server eligibility allows it.
  // Navigation to results happens immediately on success regardless.
  const eligibility = useAdsEligibility();
  const adsEnabled = featureEnabled('adsPhotoPause') && eligibility?.adsEnabled === true;

  useEffect(() => {
    if (request && status === 'idle') void execute();
  }, [request, status, execute]);

  useEffect(() => {
    if (status === 'success' && result) {
      const t = setTimeout(() => router.replace('/photo-results'), 400);
      return () => clearTimeout(t);
    }
    if (status === 'error') {
      const t = setTimeout(() => router.replace('/photo-results'), 400);
      return () => clearTimeout(t);
    }
  }, [status, result, router]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
      <ScreenHeader title="Поиск по фото" onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.xl, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <Text style={[typography.headline, { marginBottom: spacing.md }]}>Определяем товар на фото</Text>
        {[0, 1, 2].map((i) => (
          <SkeletonCard key={i} />
        ))}
        <Text style={[typography.caption, { textAlign: 'center', marginTop: spacing.md }]}>
          Загрузка может занять время. Покинуть экран можно кнопкой «Назад».
        </Text>

        {adsEnabled ? (
          <GlassContainer radius={theme.radii.lg} style={{ padding: theme.spacing.lg, marginTop: spacing.xl }}>
            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <Icon name="sparkles" size={22} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={typography.headline}>Реклама</Text>
                <Text style={[typography.bodySm, { marginTop: 4 }]}>
                  Пока идёт только этот поиск по фото, здесь может показываться реклама. Она не задерживает поиск и
                  исчезнет в Premium.
                </Text>
              </View>
            </View>
          </GlassContainer>
        ) : null}

        {error ? (
          <View style={{ marginTop: spacing.xl }}>
            <ErrorState icon="cloudOff" title="Не удалось выполнить поиск по фото" message={error.message} onRetry={() => void execute()} retryLabel="Повторить" secondaryLabel="Найти по названию" onSecondary={() => router.replace('/search')} />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

export function SearchErrorScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const error = useSearchStore((s) => s.error);
  const request = useSearchStore((s) => s.request);
  const execute = useSearchStore((s) => s.execute);
  const apiUrl = API_BASE_URL;

  const isNotConfigured = error?.code === 'mcp_not_configured' || error?.code === 'not_connected';
  const isTimeout = error?.kind === 'timeout';

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingTop: insets.top }}>
      <ScreenHeader title="Ошибка поиска" onBack={() => router.back()} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <ErrorState
          icon={isNotConfigured ? 'info' : 'cloudOff'}
          title={isNotConfigured ? 'Поиск временно недоступен' : isTimeout ? 'Магазины отвечают слишком долго' : 'Не удалось выполнить поиск'}
          message={
            error?.message ??
            'Не удалось получить результаты. Проверьте соединение и попробуйте ещё раз.'
          }
          retryLabel="Повторить"
          onRetry={() => {
            void execute().then(() => {
              const st = useSearchStore.getState();
              if (st.status === 'success') router.replace(request?.mode === 'photo' ? '/photo-results' : '/results');
            });
          }}
          secondaryLabel="На главный экран"
          onSecondary={() => router.replace('/')}
        />
        <View style={{ paddingHorizontal: theme.spacing.screen, gap: theme.spacing.sm }}>
          <Text style={theme.typography.caption}>
            {isNotConfigured
              ? 'Сейчас сервер работает без подключённых магазинов, поэтому поиск не может вернуть предложения.'
              : 'Если ошибка повторяется, сервер поиска может быть недоступен. Попробуйте позже.'}
          </Text>
          <Text style={theme.typography.caption}>Адрес API: {apiUrl ?? 'не задан (используется локальный адрес)'}</Text>
          {request ? (
            <Text style={theme.typography.caption}>
              Режим: {request.mode}
              {request.query ? ` · запрос: ${request.query}` : ''}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

export function distributeColumns<T>(items: T[], columns: number): T[][] {
  const cols: T[][] = Array.from({ length: columns }, () => []);
  items.forEach((item, i) => {
    cols[i % columns]!.push(item);
  });
  return cols;
}
