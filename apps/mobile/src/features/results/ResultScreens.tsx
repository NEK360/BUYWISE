import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ProductCard } from '../../components/ProductCard';
import { CatLoader } from '../../components/CatLoader';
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
  type ResultFilters,
  type MatchCategoryFilter,
} from './grouping';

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
      router.replace(target as never);
    }
    if (status === 'error') router.replace('/search-error');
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
        <View style={{ alignItems: 'center', paddingVertical: theme.spacing.lg }}><CatLoader size={220} /></View>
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
  const [showSourceOutcomes, setShowSourceOutcomes] = useState(false);
  const successfulSources = result.sourceOutcomes.filter((outcome) => ['ok', 'success'].includes((outcome.status ?? '').toLowerCase())).length;
  const spread = priceSpread(groupOffers(result.offers).exact);
  const storeCount = availableStores(result.offers).length;
  return (
    <View style={{ marginBottom: theme.spacing.lg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: theme.spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
          <Icon name="store" size={18} color={theme.colors.accent} />
          <Text style={theme.typography.headline}>Найдено в {storeCount} {storeWord(storeCount)}</Text>
        </View>
        <Text style={theme.typography.caption}>{result.offers.length} предл.</Text>
      </View>
      <View style={{ padding: theme.spacing.md, borderRadius: theme.radii.lg, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border }}>
        {cheapest ? (
          <Text style={theme.typography.bodySm}>Самая низкая сопоставимая цена: <PriceLabel value={cheapest.priceRub} size="md" /> · {cheapest.source}</Text>
        ) : <Text style={theme.typography.bodySm}>Сопоставимых предложений с ценой пока нет.</Text>}
        {cheapest ? <Text style={[theme.typography.caption, { marginTop: theme.spacing.xs }]}>Сопоставимость по правилам источника не подтверждает точную модель или комплектность.</Text> : null}
        {spread && cheapest ? <Text style={[theme.typography.caption, { marginTop: theme.spacing.xs }]}>Разница цен между подтверждённо идентичными артикулами: {formatRub(spread.spreadRub)}</Text> : null}
        <Text style={[theme.typography.caption, { marginTop: theme.spacing.xs }]}>{result.complete ? 'Проверены все доступные источники.' : 'Частичные результаты: не все источники ответили.'} Цены могут измениться на странице магазина.</Text>
        {result.recognizedProduct ? <Text style={[theme.typography.bodySm, { marginTop: theme.spacing.xs }]}>На фото: {result.recognizedProduct.title}{result.recognizedProduct.confidence === 'low' ? ' · распознано приблизительно, сверьте результаты' : ''}</Text> : null}
        {result.sourceCard?.title ? <Text style={[theme.typography.bodySm, { marginTop: theme.spacing.xs }]}>Товар по ссылке: {result.sourceCard.title} · {result.sourceCard.source}{result.sourceCard.priceRub != null ? <> · <PriceLabel value={result.sourceCard.priceRub} size="md" /></> : result.sourceCard.priceNative != null && result.sourceCard.currency ? ` · ${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(result.sourceCard.priceNative)} ${result.sourceCard.currency.toUpperCase()} (не сравнивается с ₽)` : null}</Text> : null}
      </View>
      {result.sourceOutcomes.length > 0 ? (
        <View style={{ marginTop: theme.spacing.sm, padding: theme.spacing.md, borderRadius: theme.radii.md, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.border }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showSourceOutcomes }} onPress={() => setShowSourceOutcomes((visible) => !visible)}>
            <Text style={[theme.typography.bodySm, { color: theme.colors.accent }]}>Статусы источников: {successfulSources} из {result.sourceOutcomes.length} ответили · {showSourceOutcomes ? 'скрыть' : 'подробности'}</Text>
          </Pressable>
          {showSourceOutcomes ? <View style={{ marginTop: theme.spacing.sm, gap: theme.spacing.xs }}>
            {result.sourceOutcomes.map((outcome, index) => {
              const status = (outcome.status ?? 'unknown').toLowerCase();
              const labels: Record<string, string> = { ok: 'ответил', success: 'ответил', blocked: 'заблокирован', rate_limited: 'лимит запросов', timeout: 'тайм-аут', parser_drift: 'изменился формат', unavailable: 'недоступен', challenge_required: 'нужна проверка', error: 'ошибка', skipped: 'пропущен' };
              const description = [
                outcome.offersReturned === null ? null : `${outcome.offersReturned} предложений`,
                outcome.errorCode,
                typeof outcome.retryAfterS === 'number' ? `повторить не раньше чем через ${Math.ceil(outcome.retryAfterS)} с` : null,
                outcome.requiresUserAction ? 'нужно действие пользователя' : null,
                !outcome.requiresUserAction && outcome.retryable === true && outcome.retryableNow === false ? 'повтор сейчас бесполезен' : null,
                outcome.challengeType ? `проверка: ${outcome.challengeType}` : null,
              ].filter(Boolean).join(' · ');
              return <View key={`${outcome.source}-${index}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.sm }}>
                <Text style={[theme.typography.caption, { flex: 1 }]}>{outcome.source}{description ? ` · ${description}` : ''}</Text>
                <Text style={theme.typography.caption}>{labels[status] ?? status}</Text>
              </View>;
            })}
          </View> : null}
        </View>
      ) : null}
      {result.sourceOutcomes.length > 0 && successfulSources === 0 ? (
        <View accessibilityRole="alert" style={{ marginTop: theme.spacing.sm, padding: theme.spacing.md, borderRadius: theme.radii.md, backgroundColor: theme.colors.surfaceSecondary }}>
          <Text style={theme.typography.bodySm}>Ни один источник не подтвердил успешный ответ. Пустая выдача не означает, что товара нет в магазинах.</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ResultsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const result = useSearchStore((s) => s.result);
  const filters = useSearchStore((s) => s.filters);
  const setFilters = useSearchStore((s) => s.setFilters);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draftFilters, setDraftFilters] = useState<ResultFilters>(filters);
  const request = useSearchStore((s) => s.request);
  const execute = useSearchStore((s) => s.execute);

  const storeLabels = useMemo(() => (result ? availableStores(result.offers) : []), [result]);
  const hasRating = useMemo(() => result?.offers.some((o) => o.rating != null) ?? false, [result]);
  const hasReviews = useMemo(() => result?.offers.some((o) => o.ratingCount != null) ?? false, [result]);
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
          title={request?.query || 'Результаты'}
          subtitle={`Найдено в ${storeLabels.length} ${storeWord(storeLabels.length)}`}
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

            <View style={{ flexDirection: 'row', gap: theme.spacing.sm, marginBottom: theme.spacing.lg }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Фильтры и сортировка" onPress={() => { setDraftFilters(filters); setSheetOpen(true); }} style={{ flex: 1 }}>
                <GlassContainer radius={theme.radii.full} style={{ minHeight: 46, paddingHorizontal: theme.spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                    <Icon name="sliders" size={18} color={theme.colors.accent} />
                    <Text style={[theme.typography.buttonMd, { fontSize: 14 }]}>Фильтры</Text>
                  </View>
                </GlassContainer>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Выбрать магазины" onPress={() => { setDraftFilters(filters); setSheetOpen(true); }} style={{ flex: 1 }}>
                <GlassContainer radius={theme.radii.full} style={{ minHeight: 46, paddingHorizontal: theme.spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                    <Icon name="store" size={18} color={theme.colors.textSecondary} />
                    <Text style={[theme.typography.buttonMd, { fontSize: 14 }]}>Магазины</Text>
                  </View>
                </GlassContainer>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Сортировка" onPress={() => { setDraftFilters(filters); setSheetOpen(true); }} style={{ flex: 1 }}>
                <GlassContainer radius={theme.radii.full} style={{ minHeight: 46, paddingHorizontal: theme.spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 }}>
                    <Icon name="sliders" size={18} color={theme.colors.textSecondary} />
                    <Text style={[theme.typography.buttonMd, { fontSize: 14 }]}>Сорт.</Text>
                  </View>
                </GlassContainer>
              </Pressable>
            </View>
            {filters.maxPriceRub || filters.minPriceRub || filters.inStockOnly || filters.stores.length ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.xs, marginBottom: theme.spacing.md }}>
                <Text style={theme.typography.caption}>Фильтры применены</Text>
                <Pressable onPress={() => setFilters({ minPriceRub: null, maxPriceRub: null, minRating: null, matchCategory: 'all', stores: [], inStockOnly: true })}>
                  <Text style={[theme.typography.caption, { color: theme.colors.accent }]}>Сбросить</Text>
                </Pressable>
              </View>
            ) : null}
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
            {visible.length >= 4 ? (
              <View style={{ marginTop: theme.spacing.lg, gap: theme.spacing.sm }}>
                <View style={{ padding: theme.spacing.md, minHeight: 116, justifyContent: 'center', borderRadius: theme.radii.lg, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface }}>
                  <Text style={[theme.typography.caption, { color: theme.colors.accent, fontWeight: '700' }]}>РЕКЛАМА · ДЕМО</Text>
                  <Text style={[theme.typography.title3, { marginTop: theme.spacing.xs }]}>Рекламное место BUYWISE</Text>
                  <Text style={[theme.typography.caption, { marginTop: theme.spacing.xs }]}>Баннер для партнёров. Демонстрация формата; рекламодатель не подключён.</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
                  <View style={{ flex: 1, minHeight: 120, padding: theme.spacing.md, justifyContent: 'flex-end', borderRadius: theme.radii.lg, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceSecondary }}>
                    <Text style={[theme.typography.caption, { color: theme.colors.accent }]}>РЕКЛАМА · ДЕМО</Text>
                    <Text style={[theme.typography.bodySm, { marginTop: theme.spacing.xs }]}>Бренд партнёра</Text>
                  </View>
                  <View style={{ flex: 1, minHeight: 120, padding: theme.spacing.md, justifyContent: 'flex-end', borderRadius: theme.radii.lg, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceSecondary }}>
                    <Text style={[theme.typography.caption, { color: theme.colors.accent }]}>РЕКЛАМА · ДЕМО</Text>
                    <Text style={[theme.typography.bodySm, { marginTop: theme.spacing.xs }]}>Предложение партнёра</Text>
                  </View>
                </View>
              </View>
            ) : null}
            <Text style={[theme.typography.caption, { textAlign: 'center', paddingBottom: theme.spacing.lg }]}>
              Данные получены {formatCheckedAt(result.checkedAt)}. Перед покупкой проверьте цену и наличие на странице магазина.
            </Text>
            <Pressable accessibilityRole="button" onPress={repeat} style={{ alignSelf: 'center' }}>
              <Text style={[theme.typography.buttonMd, { color: theme.colors.accent }]}>Повторить поиск</Text>
            </Pressable>
          </View>
        }
      />
      <ResultsFilterSheet
        visible={sheetOpen}
        draft={draftFilters}
        setDraft={setDraftFilters}
        stores={storeLabels}
        sortOptions={sortVisible}
        hasRating={hasRating}
        matchCategories={[...new Set(result.offers.map((o) => o.matchKind ?? 'unknown'))]}
        resultCount={sortOffers(applyFilters(result.offers, draftFilters), draftFilters.sort).length}
        onClose={() => setSheetOpen(false)}
        onApply={() => { setFilters(draftFilters); setSheetOpen(false); }}
      />
    </View>
  );
}

function ResultsFilterSheet({
  visible,
  draft,
  setDraft,
  stores,
  sortOptions,
  hasRating,
  matchCategories,
  resultCount,
  onClose,
  onApply,
}: {
  visible: boolean;
  draft: ResultFilters;
  setDraft: (filters: ResultFilters) => void;
  stores: string[];
  sortOptions: { key: SortKey; label: string }[];
  hasRating: boolean;
  matchCategories: MatchCategoryFilter[];
  resultCount: number;
  onClose: () => void;
  onApply: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { colors, typography, spacing, radii } = theme;
  const update = (partial: Partial<ResultFilters>) => setDraft({ ...draft, ...partial });
  const toggleStore = (store: string) => update({ stores: draft.stores.includes(store) ? draft.stores.filter((s) => s !== store) : [...draft.stores, store] });
  const setPrice = (key: 'minPriceRub' | 'maxPriceRub', value: string) => update({ [key]: value.trim() ? Math.max(0, Number(value.replace(/[^0-9]/g, ''))) : null });
  const sortLabels: Record<SortKey, string> = { relevance: 'По релевантности', priceAsc: 'Сначала дешевле', priceDesc: 'Сначала дороже', rating: 'По рейтингу', reviews: 'По отзывам' };

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Закрыть фильтры" onPress={onClose} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} />
        <GlassContainer radius={radii.xxl} style={{ maxHeight: '88%', borderBottomLeftRadius: 0, borderBottomRightRadius: 0, paddingBottom: insets.bottom, overflow: 'hidden' }}>
          <View style={{ paddingHorizontal: spacing.screen, paddingTop: spacing.md, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <View style={{ alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colors.textSecondary, opacity: 0.5, marginBottom: spacing.md }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={typography.title2}>Фильтры и сортировка</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Закрыть фильтры" onPress={onClose} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center' }}><Icon name="x" size={21} color={colors.textPrimary} /></Pressable>
            </View>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.md, paddingBottom: spacing.xl, gap: spacing.xl }}>
            <FilterBlock title="Сортировка">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{sortOptions.map((o) => <FilterChip key={o.key} label={sortLabels[o.key]} selected={draft.sort === o.key} onPress={() => update({ sort: o.key })} />)}</View>
            </FilterBlock>
            {matchCategories.length > 1 ? <FilterBlock title="Категория совпадения"><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{([
              ['all', 'Все предложения'], ['exact', 'Тот же товар'], ['similar', 'Похожие товары'], ['alternative', 'Альтернативы'], ['unknown', 'Без подтверждения'],
            ] as [MatchCategoryFilter, string][]).filter(([key]) => key === 'all' || matchCategories.includes(key)).map(([key, label]) => <FilterChip key={key} label={label} selected={draft.matchCategory === key} onPress={() => update({ matchCategory: key })} />)}</View><Text style={[typography.caption, { marginTop: spacing.xs }]}>Отображаются только категории, подтверждённые данными поиска.</Text></FilterBlock> : null}
            <FilterBlock title="Цена, ₽"><View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}><TextInput accessibilityLabel="Минимальная цена" keyboardType="number-pad" value={draft.minPriceRub == null ? '' : String(draft.minPriceRub)} onChangeText={(v) => setPrice('minPriceRub', v)} placeholder="От" placeholderTextColor={colors.textSecondary} style={{ flex: 1, minHeight: 48, borderRadius: radii.md, paddingHorizontal: spacing.md, color: colors.textPrimary, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border }} /><Text style={typography.caption}>—</Text><TextInput accessibilityLabel="Максимальная цена" keyboardType="number-pad" value={draft.maxPriceRub == null ? '' : String(draft.maxPriceRub)} onChangeText={(v) => setPrice('maxPriceRub', v)} placeholder="До" placeholderTextColor={colors.textSecondary} style={{ flex: 1, minHeight: 48, borderRadius: radii.md, paddingHorizontal: spacing.md, color: colors.textPrimary, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border }} /></View></FilterBlock>
            {stores.length > 0 ? <FilterBlock title="Магазины"><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}><FilterChip label="Все" selected={draft.stores.length === 0} onPress={() => update({ stores: [] })} />{stores.map((store) => <FilterChip key={store} label={store} selected={draft.stores.includes(store)} onPress={() => toggleStore(store)} />)}</View></FilterBlock> : null}
            {hasRating ? <FilterBlock title="Рейтинг"><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{[null, 4, 4.5].map((rating) => <FilterChip key={String(rating)} label={rating == null ? 'Любой' : `${rating}★ и выше`} selected={draft.minRating === rating} onPress={() => update({ minRating: rating })} />)}</View></FilterBlock> : null}
            <Text style={typography.caption}>Показаны только предложения с подтверждённым наличием; неизвестный статус не считается наличием.</Text>
          </ScrollView>
          <View style={{ paddingHorizontal: spacing.screen, paddingTop: spacing.md, paddingBottom: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: 'row', gap: spacing.sm }}>
            <Pressable accessibilityRole="button" onPress={() => setDraft({ minPriceRub: null, maxPriceRub: null, minRating: null, matchCategory: 'all', stores: [], inStockOnly: true, sort: 'relevance' })} style={{ flex: 0.8, minHeight: 52, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' }}><Text style={typography.buttonMd}>Сбросить</Text></Pressable>
            <Pressable accessibilityRole="button" onPress={onApply} style={{ flex: 1.2, minHeight: 52, borderRadius: radii.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}><Text style={[typography.buttonMd, { color: colors.onAccent }]}>Показать результаты ({resultCount})</Text></Pressable>
          </View>
        </GlassContainer>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function FilterBlock({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();
  return <View><Text style={[theme.typography.headline, { marginBottom: theme.spacing.sm }]}>{title}</Text>{children}</View>;
}

function storeWord(count: number): string {
  const n = Math.abs(count) % 100;
  if (n >= 11 && n <= 14) return 'магазинах';
  switch (n % 10) {
    case 1: return 'магазине';
    case 2:
    case 3:
    case 4: return 'магазинах';
    default: return 'магазинах';
  }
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
  const execute = useSearchStore((s) => s.execute);
  const { colors, typography, spacing } = theme;

  // Photo search runs as an async server job; errors land in the store and render below.
  if (!result && status !== 'running') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
        <ScreenHeader title="Поиск по фото" onBack={() => router.back()} />
        {error ? (
          <ErrorState icon="cloudOff" title="Не удалось выполнить поиск по фото" message={error.message} retryLabel="Повторить" onRetry={() => void execute()} secondaryLabel="Найти по названию" onSecondary={() => router.replace('/search')} />
        ) : (
          <EmptyState
            icon="camera"
            title="Результаты фото-поиска недоступны"
            message="Вернитесь к выбору изображения и запустите поиск. Если сервер не настроен для фото, приложение покажет конкретную причину."
            actionLabel="Выбрать фото"
            onAction={() => router.replace('/photo')}
          />
        )}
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
        <View style={{ alignItems: 'center', paddingVertical: theme.spacing.lg }}><CatLoader size={220} /></View>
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
        <View style={{ alignItems: 'center', paddingVertical: theme.spacing.lg }}><CatLoader size={220} /></View>
        <Text style={[typography.caption, { textAlign: 'center', marginTop: spacing.md }]}>
          Загрузка может занять время. Покинуть экран можно кнопкой «Назад».
        </Text>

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

  const isConfigurationError = error?.kind === 'configuration' || error?.code === 'api_url_missing';
  const isNotConfigured = error?.code === 'mcp_not_configured' || error?.code === 'not_connected';
  const isTimeout = error?.kind === 'timeout';

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingTop: insets.top }}>
      <ScreenHeader title="Ошибка поиска" onBack={() => router.back()} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <ErrorState
          icon={isNotConfigured || isConfigurationError ? 'info' : 'cloudOff'}
          title={isConfigurationError ? 'Не настроен адрес API' : isNotConfigured ? 'Поиск временно недоступен' : isTimeout ? 'Магазины отвечают слишком долго' : 'Не удалось выполнить поиск'}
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
            {isConfigurationError
              ? 'Для Android/iOS сборки задайте публичный базовый адрес BUYWISE API в EXPO_PUBLIC_BUYWISE_API_URL и соберите приложение заново. Локальный адрес не подставляется автоматически.'
              : isNotConfigured
                ? 'Сейчас сервер работает без подключённых магазинов, поэтому поиск не может вернуть предложения.'
                : 'Сетевая ошибка, тайм-аут и HTTP-ошибка различаются в сообщении выше. Повтор запускает новый запрос к API.'}
          </Text>
          <Text style={theme.typography.caption}>Адрес API: {apiUrl || (Platform.OS === 'web' ? 'same-origin Web API' : 'не задан для native-сборки')}</Text>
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
