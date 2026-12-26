import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenHeader } from '../../components/ScreenHeader';
import { FavoriteButton } from '../../components/FavoriteButton';
import { ProductGallery } from '../../components/ProductGallery';
import { FilterChip } from '../../components/FilterChip';
import { EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { PriceLabel, formatRub } from '../../components/PriceLabel';
import { AddToCartButton } from '../../components/AddToCartButton';
import { MAX_CART_ITEMS, useShopStore } from '../../stores/useShopStore';
import { useSearchStore } from '../../stores/useSearchStore';
import { sourcesForKeys } from '../marketplaces/marketplaces';
import { httpsUrlOrNull } from '../../api/mappers';
import type { CartItem, Offer } from '../../types/offer';
import { apiClient, type BasketComparisonResult, type BasketSourceOffersResponse } from '../../api/client';

export function FavoritesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const favorites = useShopStore((s) => s.favorites);
  const isFavorite = useShopStore((s) => s.isFavorite);
  const toggleFavorite = useShopStore((s) => s.toggleFavorite);
  const addToCart = useShopStore((s) => s.addToCart);
  const cart = useShopStore((s) => s.cart);
  const [filter, setFilter] = useState<'all' | 'stock' | 'rated'>('all');
  const window = useWindowDimensions();
  const gridWidth = window.width - theme.spacing.screen * 2;
  const hasStock = favorites.some((f) => f.inStock !== null && f.inStock !== undefined);
  const hasRating = favorites.some((f) => f.rating != null);
  const visibleFavorites = favorites.filter((f) => filter === 'stock' ? f.inStock === true : filter === 'rated' ? f.rating != null : true);
  const openOffer = (offer: Offer) => router.push(`/product/${encodeURIComponent(offer.stableKey)}` as never);
  const searchSimilar = (offer: Offer) => {
    const query = offer.title;
    useShopStore.getState().addHistory({ mode: 'text', label: query, query });
    useSearchStore.getState().start({ mode: 'text', query, sources: sourcesForKeys(useShopStore.getState().marketplaceKeys) });
    router.push('/processing');
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="Избранное" subtitle={favorites.length ? `${favorites.length} ${favorites.length === 1 ? 'товар' : 'товаров'}` : undefined} />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: theme.spacing.screen, paddingTop: theme.spacing.lg, paddingBottom: 190 }}
      >
        {favorites.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: theme.spacing.sm, paddingBottom: theme.spacing.lg }}>
            <FilterChip label="Все товары" selected={filter === 'all'} onPress={() => setFilter('all')} />
            {hasStock ? <FilterChip label="В наличии" selected={filter === 'stock'} onPress={() => setFilter(filter === 'stock' ? 'all' : 'stock')} /> : null}
            {hasRating ? <FilterChip label="С рейтингом" selected={filter === 'rated'} onPress={() => setFilter(filter === 'rated' ? 'all' : 'rated')} /> : null}
          </ScrollView>
        ) : null}
        {favorites.length === 0 ? (
          <EmptyState
            icon="heart"
            title="Пока пусто"
            message="Нажимайте сердечко у товара, чтобы сохранить его здесь на этом устройстве."
            actionLabel="Перейти к поиску"
            onAction={() => router.push('/search')}
          />
        ) : visibleFavorites.length === 0 ? (
          <Text style={theme.typography.caption}>Нет избранных товаров с такими данными.</Text>
        ) : (
          <View style={{ gap: theme.spacing.sm }}>
            {visibleFavorites.map((offer) => {
              const imageWidth = Math.min(124, Math.max(88, Math.round(gridWidth * 0.3)));
              return (
                <View
                  key={offer.stableKey}
                  style={{
                    width: '100%',
                    minWidth: 0,
                    flexDirection: 'row',
                    alignItems: 'stretch',
                    gap: theme.spacing.md,
                    padding: theme.spacing.sm,
                    borderRadius: theme.radii.xl,
                    backgroundColor: theme.colors.surface,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <View style={{ position: 'relative' }}>
                    <ProductGallery
                      images={offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : []}
                      onPress={() => openOffer(offer)}
                      width={imageWidth}
                      height={imageWidth}
                      radius={theme.radii.md}
                    />
                    <View style={{ position: 'absolute', top: 0, right: 0 }}>
                      <FavoriteButton active={isFavorite(offer.stableKey)} onPress={() => toggleFavorite(offer)} size={30} />
                    </View>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, justifyContent: 'space-between', gap: theme.spacing.sm }}>
                    <View style={{ minWidth: 0, paddingRight: 34 }}>
                      <PriceLabel value={offer.priceRub} size="md" />
                      <Pressable accessibilityRole="button" accessibilityLabel={offer.title} onPress={() => openOffer(offer)} style={({ pressed }) => ({ opacity: pressed ? 0.76 : 1, marginTop: 4 })}>
                        <Text style={theme.typography.cardTitle} numberOfLines={3}>{offer.title}</Text>
                      </Pressable>
                      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary, marginTop: 3 }]} numberOfLines={1}>
                        {offer.source}{offer.seller ? ` · ${offer.seller}` : ''}
                      </Text>
                      {offer.inStock === false ? <Text style={[theme.typography.caption, { color: theme.colors.error, marginTop: 3 }]}>Нет в наличии</Text> : null}
                      {offer.rating != null ? <Text style={[theme.typography.caption, { color: theme.colors.textSecondary, marginTop: 3 }]}>{offer.rating.toFixed(1).replace('.', ',')}{offer.ratingCount != null ? ` · ${offer.ratingCount} оценок` : ''}</Text> : null}
                    </View>
                    <View style={{ alignItems: 'center', justifyContent: 'center', gap: theme.spacing.xs }}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Похожие товары"
                        onPress={() => searchSimilar(offer)}
                        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, paddingVertical: 3 })}
                      >
                        <Text style={[theme.typography.caption, { color: theme.colors.accent }]}>Похожие товары</Text>
                      </Pressable>
                      <AddToCartButton
                        variant="compact"
                        label={cart.some((item) => item.stableKey === offer.stableKey) ? 'В корзине' : cart.length >= MAX_CART_ITEMS ? 'Лимит 15' : 'В корзину'}
                        onPress={() => addToCart(offer)}
                        disabled={cart.some((item) => item.stableKey === offer.stableKey) || cart.length >= MAX_CART_ITEMS}
                        accessibilityLabel={cart.some((item) => item.stableKey === offer.stableKey) ? 'Товар уже в корзине' : 'Добавить из избранного в корзину'}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

interface StoreGroup {
  source: string;
  lines: CartItem[];
  subtotal: number | null;
  hasUnknown: boolean;
}

function groupCart(cart: CartItem[]): StoreGroup[] {
  const map = new Map<string, StoreGroup>();
  for (const line of cart) {
    const source = line.source;
    let group = map.get(source);
    if (!group) {
      group = { source, lines: [], subtotal: 0, hasUnknown: false };
      map.set(source, group);
    }
    group.lines.push(line);
    if (line.priceRub === null || line.priceRub === undefined) {
      group.hasUnknown = true;
    } else {
      group.subtotal = (group.subtotal ?? 0) + line.priceRub;
    }
  }
  const groups = [...map.values()];
  for (const g of groups) {
    if (g.hasUnknown && (g.subtotal ?? 0) === 0 && g.lines.every((l) => l.priceRub == null)) {
      g.subtotal = null;
    }
  }
  return groups.sort((a, b) => a.source.localeCompare(b.source, 'ru'));
}

function CartLineRow({ line, width, selected, onToggle }: { line: CartItem; width: number; selected: boolean; onToggle: () => void }) {
  const theme = useTheme();
  const router = useRouter();
  const remove = useShopStore((s) => s.removeFromCart);
  const { colors, typography, spacing, radii } = theme;
  const offer = line;
  const storeUrl = httpsUrlOrNull(offer.url ?? undefined);
  const imageWidth = Math.min(120, Math.max(76, Math.round(width * 0.29)));
  const openOffer = () => {
    useShopStore.getState().addViewedOffer(offer);
    router.push(`/product/${encodeURIComponent(offer.stableKey)}` as never);
  };

  return (
    <View style={{ width: '100%', minWidth: 0, position: 'relative', padding: spacing.sm, paddingTop: spacing.sm, borderRadius: radii.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: selected ? colors.accent : colors.border, gap: spacing.sm }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Удалить ${offer.title} из корзины`}
        hitSlop={6}
        onPress={() => remove(offer.stableKey)}
        style={({ pressed }) => ({
          position: 'absolute',
          top: 7,
          right: 7,
          zIndex: 5,
          width: 36,
          height: 36,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radii.md,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surfaceSecondary,
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <Icon name="trash" size={17} color={colors.textSecondary} />
      </Pressable>

      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm, minWidth: 0 }}>
        <View style={{ width: imageWidth, height: imageWidth, position: 'relative', flexShrink: 0 }}>
          <ProductGallery
            images={offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : []}
            onPress={openOffer}
            width={imageWidth}
            height={imageWidth}
            radius={radii.md}
          />
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={selected ? 'Убрать товар из сравнения' : 'Выбрать товар для сравнения'}
            onPress={onToggle}
            style={({ pressed }) => ({
              position: 'absolute',
              top: 6,
              left: 6,
              width: 30,
              height: 30,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: selected ? colors.accent : colors.border,
              backgroundColor: selected ? colors.accent : colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.75 : 0.96,
            })}
          >
            <Text style={{ color: selected ? colors.onAccent : colors.textPrimary, fontSize: 17, fontWeight: '800', lineHeight: 20 }}>{selected ? '✓' : ''}</Text>
          </Pressable>
        </View>

        <View style={{ flex: 1, minWidth: 0, justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ minWidth: 0, gap: 4 }}>
            <View style={{ minWidth: 0, paddingRight: 42, alignSelf: 'stretch' }}>
              <PriceLabel value={offer.priceRub} size="md" style={{ flexShrink: 0 }} />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={offer.title}
              onPress={openOffer}
              style={({ pressed }) => ({ opacity: pressed ? 0.76 : 1 })}
            >
              <Text style={[typography.cardTitle, { flexShrink: 1, minWidth: 0, lineHeight: 21 }]} numberOfLines={3}>
                {offer.title}
              </Text>
            </Pressable>
            <Text style={[typography.caption, { color: colors.textSecondary }]} numberOfLines={2}>
              {offer.source}{offer.seller ? ` · ${offer.seller}` : ''}
            </Text>
          </View>

          {storeUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Открыть в магазине"
              onPress={() => void Linking.openURL(storeUrl).catch(() => undefined)}
              style={({ pressed }) => ({
                minHeight: 38,
                width: '100%',
                paddingHorizontal: spacing.sm,
                borderRadius: radii.md,
                backgroundColor: colors.accent,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                opacity: pressed ? 0.82 : 1,
              })}
            >
              <Text style={[typography.buttonMd, { color: colors.onAccent, fontSize: 11 }]} numberOfLines={1}>
                Открыть в магазине
              </Text>
              <Icon name="external" size={14} color={colors.onAccent} />
            </Pressable>
          ) : (
            <Text style={[typography.caption, { color: colors.textSecondary }]}>Ссылка на магазин недоступна</Text>
          )}
        </View>
      </View>
    </View>
  );
}

export function CartScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const cart = useShopStore((s) => s.cart);
  const clearCart = useShopStore((s) => s.clearCart);
  const marketplaceKeys = useShopStore((s) => s.marketplaceKeys);
  const groups = useMemo(() => groupCart(cart), [cart]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const selectedItems = useMemo(() => cart.filter((item) => selectedKeys.includes(item.stableKey)), [cart, selectedKeys]);
  const allSelected = cart.length > 0 && selectedItems.length === cart.length;
  const [basketResult, setBasketResult] = useState<BasketComparisonResult | null>(null);
  const sourceChoices = useMemo(() => {
    const values = [
      ...(basketResult?.single_store_totals ?? []).map((row) => row.source ?? ''),
      ...(basketResult?.items ?? []).map((row) => row.best_offer?.source ?? ''),
    ].filter(Boolean);
    return [...new Set(values)].sort((a, b) => a.localeCompare(b, 'ru'));
  }, [basketResult]);
  const [basketLoading, setBasketLoading] = useState(false);
  const [basketError, setBasketError] = useState('');
  const [activeSource, setActiveSource] = useState<string | null>(null);
  const [sourceOffersData, setSourceOffersData] = useState<BasketSourceOffersResponse | null>(null);
  const [sourceOffersLoading, setSourceOffersLoading] = useState(false);
  const [sourceOffersError, setSourceOffersError] = useState('');
  const sourceOffersRequestId = useRef(0);
  const sourceOffersController = useRef<AbortController | null>(null);
  const basketRequestId = useRef(0);
  const basketAbortController = useRef<AbortController | null>(null);
  const compareIssue = useMemo(() => {
    if (selectedItems.length < 2) return 'Выберите минимум два товара для сравнения.';
    if (selectedItems.length > MAX_CART_ITEMS) return `Для сравнения доступно не более ${MAX_CART_ITEMS} позиций. Удалите лишние товары.`;
    const seen = new Set<string>();
    for (const item of selectedItems) {
      const title = item.title.trim();
      if (title.length < 2 || title.length > 200) return 'Название одной из позиций не подходит для сравнения. Проверьте карточку товара.';
      const key = title.toLocaleLowerCase('ru-RU');
      if (seen.has(key)) return 'В корзине есть разные предложения с одинаковым названием. Сравнение API пока не поддерживает повторяющиеся позиции — удалите один из дублей.';
      seen.add(key);
    }
    return null;
  }, [selectedItems]);

  useEffect(() => {
    basketRequestId.current += 1;
    basketAbortController.current?.abort();
    basketAbortController.current = null;
    sourceOffersRequestId.current += 1;
    sourceOffersController.current?.abort();
    sourceOffersController.current = null;
    setSourceOffersData(null);
    setSourceOffersError('');
    setActiveSource(null);
    setSourceOffersLoading(false);
    setBasketResult(null);
    setBasketError('');
    setBasketLoading(false);
  }, [cart, selectedKeys]);

  useEffect(() => () => {
    basketRequestId.current += 1;
    basketAbortController.current?.abort();
    sourceOffersRequestId.current += 1;
    sourceOffersController.current?.abort();
  }, []);

  const compareBasket = async () => {
    if (compareIssue) { setBasketError(compareIssue); return; }
    if (basketLoading) return;
    const requestId = ++basketRequestId.current;
    const controller = new AbortController();
    basketAbortController.current?.abort();
    basketAbortController.current = controller;
    setBasketLoading(true);
    setBasketError('');
    setBasketResult(null);
    try {
      const result = await apiClient.compareBasket(
        selectedItems.map((item) => item.title),
        marketplaceKeys.length ? sourcesForKeys(marketplaceKeys) : undefined,
        { signal: controller.signal, timeoutMs: 155_000 },
      );
      if (requestId === basketRequestId.current) setBasketResult(result);
    } catch (error) {
      if (!controller.signal.aborted && requestId === basketRequestId.current) {
        setBasketError(error instanceof Error ? error.message : 'Не удалось сравнить корзину. Попробуйте ещё раз.');
      }
    } finally {
      if (requestId === basketRequestId.current) {
        basketAbortController.current = null;
        setBasketLoading(false);
      }
    }
  };

  const openSourceOffers = async (source: string) => {
    if (selectedItems.length < 1) return;
    sourceOffersController.current?.abort();
    const controller = new AbortController();
    sourceOffersController.current = controller;
    const requestId = ++sourceOffersRequestId.current;
    setActiveSource(source);
    setSourceOffersData(null);
    setSourceOffersError('');
    setSourceOffersLoading(true);
    try {
      const result = await apiClient.basketSourceOffers(
        source,
        selectedItems.map((item) => item.title),
        { signal: controller.signal, timeoutMs: 155_000 },
      );
      if (requestId === sourceOffersRequestId.current) setSourceOffersData(result);
    } catch (error) {
      if (!controller.signal.aborted && requestId === sourceOffersRequestId.current) {
        setSourceOffersError(error instanceof Error ? error.message : 'Не удалось получить предложения выбранной площадки.');
      }
    } finally {
      if (requestId === sourceOffersRequestId.current) {
        sourceOffersController.current = null;
        setSourceOffersLoading(false);
      }
    }
  };
  const window = useWindowDimensions();
  const gap = theme.spacing.sm;
  const gridWidth = window.width - theme.spacing.screen * 2;
  const tileWidth = gridWidth;
  const knownPrices = cart.filter((l) => l.priceRub !== null && l.priceRub !== undefined);
  const unknownCount = cart.length - knownPrices.length;
  const knownTotal = knownPrices.reduce((sum, l) => sum + (l.priceRub as number), 0);
  const { colors, typography, spacing, radii } = theme;
  const openProductDetails = (offer: Offer) => {
    useShopStore.getState().addViewedOffer(offer);
    router.push(`/product/${encodeURIComponent(offer.stableKey)}` as never);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="Корзина" subtitle={cart.length ? `${groups.length} ${groups.length === 1 ? 'магазин' : 'магазина'} · ${cart.length} ${cart.length === 1 ? 'товар' : cart.length < 5 ? 'товара' : 'товаров'}` : undefined} />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.lg, paddingBottom: 130 }}
      >
        {cart.length === 0 ? (
          <EmptyState
            icon="bag"
            title="Корзина пуста"
            message="Добавляйте товары кнопкой «В корзину». Покупка оформляется на сайте магазина."
            actionLabel="Перейти к поиску"
            onAction={() => router.push('/search')}
          />
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginBottom: spacing.lg }}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: allSelected }} accessibilityLabel="Выбрать все товары для сравнения" onPress={() => setSelectedKeys(allSelected ? [] : cart.map((item) => item.stableKey))} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 17 }}>{allSelected ? '✓' : '□'}</Text>
                <Text style={typography.buttonMd}>Все товары · {selectedItems.length}/{cart.length}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Сравнить выбранные товары" disabled={basketLoading || Boolean(compareIssue)} onPress={() => { setComparisonOpen(true); void compareBasket(); }} style={({ pressed }) => ({ minHeight: 40, paddingHorizontal: 13, borderRadius: radii.full, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', opacity: basketLoading || Boolean(compareIssue) ? 0.42 : pressed ? 0.8 : 1 })}>
                <Text style={[typography.buttonMd, { color: colors.onAccent }]}>Сравнить</Text>
              </Pressable>
            </View>
            <View style={{ gap: spacing.xl }}>
              {groups.map((group) => (
                <View key={group.source}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md }}>
                    <Text style={typography.title3}>{group.source}</Text>
                    <Text style={typography.caption}>
                      {group.subtotal === null ? 'итог неизвестен' : `итого ${formatRub(group.subtotal)}`}
                    </Text>
                  </View>
                  <View style={{ gap }}>
                    {group.lines.map((line) => (
                      <CartLineRow key={line.stableKey} line={line} width={tileWidth} selected={selectedKeys.includes(line.stableKey)} onToggle={() => setSelectedKeys((current) => current.includes(line.stableKey) ? current.filter((key) => key !== line.stableKey) : [...current, line.stableKey])} />
                    ))}
                  </View>
                </View>
              ))}
            </View>

            <View
              style={{
                marginTop: spacing.xl,
                padding: spacing.lg,
                borderRadius: radii.lg,
                backgroundColor: colors.surface,
                borderWidth: 1,
                borderColor: colors.border,
                gap: spacing.sm,
              }}
            >
              <Text style={typography.title3}>Сводка цен</Text>
              <Text style={typography.caption}>Выбрано для сравнения: {selectedItems.length} из {cart.length}</Text>
              <Text style={typography.bodySm}>
                {knownPrices.length ? `Товары с известной ценой: ${formatRub(knownTotal)}` : 'Цены товаров не указаны магазинами.'}
              </Text>
              {unknownCount ? (
                <Text style={typography.caption}>
                  У {unknownCount} поз. цена не указана — в сумму они не входят и не считаются нулями.
                </Text>
              ) : null}
              <Text style={typography.caption}>
                Доставка и итоговая стоимость подтверждаются магазином при оформлении. Покупка совершается на сайте
                магазина: BUYWISE не принимает оплату и не оформляет единый заказ.
              </Text>
              
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Очистить корзину"
              onPress={() => Alert.alert(
                'Очистить корзину?',
                'Все сохранённые в этой корзине товары будут удалены с этого устройства.',
                [
                  { text: 'Отмена', style: 'cancel' },
                  { text: 'Очистить', style: 'destructive', onPress: clearCart },
                ],
              )}
              style={({ pressed }) => ({
                minHeight: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radii.full,
                borderWidth: 1,
                borderColor: colors.error,
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <Text style={[typography.buttonMd, { color: colors.error }]}>Очистить корзину</Text>
            </Pressable>

            <View style={{ marginTop: spacing.lg }}>
              <AddToCartButton
                variant="primary"
                label="Найти ещё товары"
                onPress={() => router.push('/search')}
              />
            </View>
          </>
        )}
      </ScrollView>
      {cart.length > 0 ? (
        <View style={{ position: 'absolute', left: spacing.screen, right: spacing.screen, bottom: Math.max(10, insets.bottom + 8), padding: spacing.sm, borderRadius: radii.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={typography.buttonMd}>Сравнить на BUYWISE</Text>
            <Text style={typography.caption}>{selectedItems.length} выбрано</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Сравнить на BUYWISE" disabled={basketLoading || Boolean(compareIssue)} onPress={() => { setComparisonOpen(true); void compareBasket(); }} style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 15, borderRadius: radii.full, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', opacity: basketLoading || Boolean(compareIssue) ? 0.42 : pressed ? 0.8 : 1 })}>
            <Text style={[typography.buttonMd, { color: colors.onAccent }]}>{basketLoading ? 'Сравниваем…' : 'Сравнить'}</Text>
          </Pressable>
        </View>
      ) : null}
      <Modal visible={comparisonOpen} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setComparisonOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top + 10 }}>
          <View style={{ paddingHorizontal: spacing.screen, paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: colors.border }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={typography.title3}>Сравнение BUYWISE</Text>
              <Text style={typography.caption}>{selectedItems.length} выбранных товаров</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Закрыть сравнение" onPress={() => setComparisonOpen(false)} style={({ pressed }) => ({ width: 42, height: 42, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 })}>
              <Icon name="x" size={20} color={colors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: spacing.screen, paddingBottom: insets.bottom + 24, gap: spacing.md }}>
            <View style={{ padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm }}>
              <Text style={typography.headline}>Выбранные позиции</Text>
              {selectedItems.map((item) => <Text key={item.stableKey} style={typography.bodySm}>• {item.title}</Text>)}
            </View>
            {basketLoading ? <View style={{ padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surface, alignItems: 'center' }}><Text style={typography.bodySm}>Собираем предложения магазинов…</Text></View> : null}
            {basketError ? <Text accessibilityRole="alert" style={[typography.bodySm, { color: colors.error }]}>{basketError}</Text> : null}
            {basketResult ? (
              <View style={{ padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm }}>
                <Text style={typography.title3}>Результаты сравнения</Text>
                <Text style={typography.bodySm}>Разделённая корзина: {typeof basketResult.split_basket_total_rub === 'number' && Number.isFinite(basketResult.split_basket_total_rub) && basketResult.split_basket_total_rub > 0 ? formatRub(basketResult.split_basket_total_rub) : 'сумма не подтверждена'}</Text>
                <Text style={typography.caption}>{basketResult.split_complete === true ? 'Все выбранные позиции сопоставлены.' : 'Часть выбранных позиций не найдена.'}</Text>
                {basketResult.split_missing_items?.length ? <Text style={[typography.caption, { color: colors.error }]}>Не найдены: {basketResult.split_missing_items.join(', ')}</Text> : null}
                {basketResult.items?.map((row, index) => (
                  <View key={row.query ?? String(index)} style={{ paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, gap: 3 }}>
                    <Text style={typography.headline}>{row.query ?? `Позиция ${index + 1}`}</Text>
                    {row.best_offer ? (
                      <>
                        <Text style={typography.caption}>{row.best_offer.title ?? 'Предложение'} · {row.best_offer.source ?? 'магазин не указан'}</Text>
                        <Text style={typography.bodySm}>{typeof row.best_offer.price_rub === 'number' && Number.isFinite(row.best_offer.price_rub) && row.best_offer.price_rub > 0 ? formatRub(row.best_offer.price_rub) : 'Цена не указана'}</Text>
                      </>
                    ) : <Text style={typography.caption}>Сопоставимое предложение не найдено.</Text>}
                  </View>
                ))}
                {basketResult.warnings?.map((warning, index) => <Text key={index} style={typography.caption}>{warning}</Text>)}
              </View>
            ) : null}
            {sourceChoices.length ? (
              <View style={{ padding: spacing.md, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm }}>
                <Text style={typography.headline}>Предложения по площадкам</Text>
                <Text style={typography.caption}>Выберите магазин, чтобы загрузить его предложения только для отмеченных позиций.</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                  {sourceChoices.map((source) => (
                    <Pressable key={source} accessibilityRole="button" accessibilityLabel={`Показать предложения ${source}`} accessibilityState={{ selected: activeSource === source }} onPress={() => void openSourceOffers(source)}
                      style={({ pressed }) => ({ minHeight: 36, paddingHorizontal: 12, borderRadius: radii.full, backgroundColor: activeSource === source ? colors.accent : colors.surfaceSecondary, borderWidth: 1, borderColor: activeSource === source ? colors.accent : colors.border, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.78 : 1 })}>
                      <Text style={[typography.caption, { color: activeSource === source ? colors.onAccent : colors.textPrimary }]}>{source}</Text>
                    </Pressable>
                  ))}
                </View>
                {sourceOffersLoading ? <Text style={typography.bodySm}>Загружаем предложения {activeSource}…</Text> : null}
                {sourceOffersError ? <Text accessibilityRole="alert" style={[typography.caption, { color: colors.error }]}>{sourceOffersError}</Text> : null}
                {sourceOffersData?.items.map((item, index) => (
                  <View key={item.query + '-' + index} style={{ gap: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Text style={typography.title3}>{item.query}</Text>
                    {item.error ? <Text style={[typography.caption, { color: colors.error }]}>{item.error}</Text> : null}
                    {item.offers.map((offer) => {
                      const offerStoreUrl = httpsUrlOrNull(offer.url ?? undefined);
                      return (
                        <View key={offer.stableKey} style={{ flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm, minWidth: 0, paddingVertical: spacing.xs }}>
                          <ProductGallery
                            images={offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : []}
                            onPress={() => openProductDetails(offer)}
                            width={76}
                            height={76}
                            radius={radii.md}
                          />
                          <View style={{ flex: 1, minWidth: 0, justifyContent: 'space-between', gap: spacing.xs }}>
                            <View style={{ minWidth: 0, gap: 3 }}>
                              <Pressable
                                testID={`basket-comparison-offer-title-${offer.stableKey}`}
                                accessibilityRole="button"
                                accessibilityLabel={offer.title}
                                onPress={() => openProductDetails(offer)}
                                style={({ pressed }) => ({ opacity: pressed ? 0.76 : 1 })}
                              >
                                <Text style={typography.bodySm} numberOfLines={3}>{offer.title}</Text>
                              </Pressable>
                              <PriceLabel value={offer.priceRub} size="md" />
                              <Text style={typography.caption}>{offer.source}</Text>
                            </View>
                            {offerStoreUrl ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Открыть в магазине"
                                onPress={() => void Linking.openURL(offerStoreUrl).catch(() => undefined)}
                                style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 34, paddingHorizontal: spacing.sm, borderRadius: radii.md, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, opacity: pressed ? 0.75 : 1 })}
                              >
                                <Text style={[typography.caption, { color: colors.textPrimary }]}>Открыть в магазине</Text>
                                <Icon name="external" size={13} color={colors.textSecondary} />
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                      );
                    })}
                    {!item.offers.length && !item.error ? <Text style={typography.caption}>Площадка не вернула подходящих предложений по этой позиции.</Text> : null}
                  </View>
                ))}
              </View>
            ) : null}
            <Text style={typography.caption}>Сравниваются только отмеченные позиции. Доставка и дополнительные сборы не включены; окончательная сумма подтверждается магазином.</Text>
            <Pressable disabled={basketLoading || Boolean(compareIssue)} onPress={() => void compareBasket()} style={({ pressed }) => ({ minHeight: 48, borderRadius: radii.full, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', opacity: basketLoading || Boolean(compareIssue) ? 0.42 : pressed ? 0.8 : 1 })}>
              <Text style={[typography.buttonMd, { color: colors.onAccent }]}>Повторить сравнение</Text>
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
