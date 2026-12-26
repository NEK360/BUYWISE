import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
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
import { apiClient, type BasketComparisonResult } from '../../api/client';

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
        contentContainerStyle={{ paddingHorizontal: theme.spacing.screen, paddingTop: theme.spacing.lg, paddingBottom: 130 }}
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
      group.subtotal = (group.subtotal ?? 0) + line.priceRub * line.qty;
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

function CartLineRow({ line, width }: { line: CartItem; width: number }) {
  const theme = useTheme();
  const router = useRouter();
  const remove = useShopStore((s) => s.removeFromCart);
  const setQuantity = useShopStore((s) => s.setCartQuantity);
  const { colors, typography, spacing, radii } = theme;
  const offer = line;
  const storeUrl = httpsUrlOrNull(offer.url ?? undefined);
  const imageWidth = Math.min(144, Math.max(90, Math.round(width * 0.24)));
  const openOffer = () => router.push(`/product/${encodeURIComponent(offer.stableKey)}` as never);

  return (
    <View
      style={{
        width: '100%',
        flexDirection: 'row',
        alignItems: 'stretch',
        gap: spacing.md,
        padding: spacing.sm,
        minWidth: 0,
        borderRadius: radii.xl,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <ProductGallery
        images={offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : []}
        onPress={openOffer}
        width={imageWidth}
        height={imageWidth}
        radius={radii.md}
      />
      <View style={{ flex: 1, minWidth: 0, justifyContent: 'space-between', gap: spacing.sm }}>
        <View style={{ minWidth: 0, paddingRight: 28 }}>
          <PriceLabel value={offer.priceRub} size="md" />
          <Pressable accessibilityRole="button" accessibilityLabel={offer.title} onPress={openOffer} style={({ pressed }) => ({ opacity: pressed ? 0.76 : 1, marginTop: 4 })}>
            <Text style={typography.cardTitle} numberOfLines={3}>{offer.title}</Text>
          </Pressable>
          <Text style={[typography.caption, { color: colors.textSecondary, marginTop: 3 }]} numberOfLines={1}>
            {offer.source}{offer.seller ? ` · ${offer.seller}` : ''}
          </Text>
          {offer.inStock === false ? (
            <Text style={[typography.caption, { color: colors.error, marginTop: 3 }]}>Нет в наличии</Text>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Удалить из корзины"
          hitSlop={6}
          onPress={() => remove(offer.stableKey)}
          style={({ pressed }) => ({
            position: 'absolute',
            top: -4,
            right: -5,
            width: 34,
            height: 34,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Icon name="trash" size={18} color={colors.textSecondary} />
        </Pressable>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderColor: colors.border, borderRadius: radii.full, padding: 3, backgroundColor: colors.surfaceSecondary }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Уменьшить количество ' + offer.title}
              accessibilityState={{ disabled: line.qty <= 1 }}
              disabled={line.qty <= 1}
              onPress={() => setQuantity(offer.stableKey, line.qty - 1)}
              style={({ pressed }) => ({ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radii.full, backgroundColor: colors.surface, opacity: line.qty <= 1 ? 0.4 : pressed ? 0.7 : 1 })}
            ><Text style={typography.title3}>−</Text></Pressable>
            <Text accessibilityLiveRegion="polite" style={typography.buttonMd}>{line.qty}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Увеличить количество ' + offer.title}
              accessibilityState={{ disabled: line.qty >= 99 }}
              disabled={line.qty >= 99}
              onPress={() => setQuantity(offer.stableKey, line.qty + 1)}
              style={({ pressed }) => ({ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radii.full, backgroundColor: colors.surface, opacity: line.qty >= 99 ? 0.4 : pressed ? 0.7 : 1 })}
            ><Text style={typography.title3}>+</Text></Pressable>
          </View>
          <Text style={[typography.bodySm, { color: colors.accent }]}>
            {typeof offer.priceRub === 'number' && Number.isFinite(offer.priceRub) ? formatRub(offer.priceRub * line.qty) : 'Сумма неизвестна'}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm }}>
          {storeUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Купить в магазине"
              onPress={() => void Linking.openURL(storeUrl).catch(() => undefined)}
              style={({ pressed }) => ({
                minHeight: 42,
                width: '100%',
                minWidth: 112,
                maxWidth: 240,
                alignSelf: 'center',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                paddingHorizontal: spacing.md,
                borderRadius: radii.full,
                backgroundColor: colors.accent,
                opacity: pressed ? 0.82 : 1,
              })}
            >
              <Icon name="external" size={15} color={colors.onAccent} />
              <Text style={[typography.buttonMd, { color: colors.onAccent }]}>Купить</Text>
            </Pressable>
          ) : null}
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
  const setCartQuantity = useShopStore((s) => s.setCartQuantity);
  const marketplaceKeys = useShopStore((s) => s.marketplaceKeys);
  const groups = useMemo(() => groupCart(cart), [cart]);
  const [basketResult, setBasketResult] = useState<BasketComparisonResult | null>(null);
  const [basketLoading, setBasketLoading] = useState(false);
  const [basketError, setBasketError] = useState('');
  const basketRequestId = useRef(0);
  const basketAbortController = useRef<AbortController | null>(null);
  const compareIssue = useMemo(() => {
    if (cart.length < 2) return 'Добавьте минимум два разных товара, чтобы сравнить корзину.';
    if (cart.length > MAX_CART_ITEMS) return `Для сравнения доступно не более ${MAX_CART_ITEMS} позиций. Удалите лишние товары.`;
    const seen = new Set<string>();
    for (const item of cart) {
      if (item.qty !== 1) return 'Сравнение API учитывает только одну штуку каждой позиции. Уменьшите количество до 1, чтобы сравнить корзину.';
      const title = item.title.trim();
      if (title.length < 2 || title.length > 200) return 'Название одной из позиций не подходит для сравнения. Проверьте карточку товара.';
      const key = title.toLocaleLowerCase('ru-RU');
      if (seen.has(key)) return 'В корзине есть разные предложения с одинаковым названием. Сравнение API пока не поддерживает повторяющиеся позиции — удалите один из дублей.';
      seen.add(key);
    }
    return null;
  }, [cart]);

  useEffect(() => {
    basketRequestId.current += 1;
    basketAbortController.current?.abort();
    basketAbortController.current = null;
    setBasketResult(null);
    setBasketError('');
    setBasketLoading(false);
  }, [cart]);

  useEffect(() => () => {
    basketRequestId.current += 1;
    basketAbortController.current?.abort();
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
        cart.map((item) => item.title),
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
  const window = useWindowDimensions();
  const gap = theme.spacing.sm;
  const gridWidth = window.width - theme.spacing.screen * 2;
  const tileWidth = gridWidth;
  const knownPrices = cart.filter((l) => l.priceRub !== null && l.priceRub !== undefined);
  const unknownCount = cart.length - knownPrices.length;
  const knownTotal = knownPrices.reduce((sum, l) => sum + (l.priceRub as number) * l.qty, 0);
  const { colors, typography, spacing, radii } = theme;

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
                      <CartLineRow key={line.stableKey} line={line} width={tileWidth} />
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
              <Text style={typography.caption}>Количество хранится локально и учитывается в сумме. Сравнение через API поддерживает только одну штуку каждой позиции; при количестве больше 1 сравнение временно недоступно.</Text>
            </View>

            <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
              <AddToCartButton
                variant="primary"
                label={basketLoading ? 'Сравниваем корзину…' : 'Сравнить корзину'}
                accessibilityLabel="Сравнить корзину"
                onPress={() => void compareBasket()}
                disabled={basketLoading || Boolean(compareIssue)}
              />
              {compareIssue ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{compareIssue}</Text> : null}
              {basketError ? <Text accessibilityRole="alert" style={[typography.bodySm, { color: colors.error }]}>{basketError}</Text> : null}
              {basketResult ? (
                <View style={{ padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm }}>
                  <Text style={typography.title3}>Результат сравнения BUYWISE</Text>
                  <Text style={typography.bodySm}>
                    Разделённая корзина: {typeof basketResult.split_basket_total_rub === 'number' && Number.isFinite(basketResult.split_basket_total_rub) && basketResult.split_basket_total_rub > 0 ? formatRub(basketResult.split_basket_total_rub) : 'сумма не подтверждена'}
                  </Text>
                  <Text style={typography.caption}>{basketResult.split_complete === true ? 'Все позиции найдены.' : 'Частичное покрытие: не все позиции удалось сопоставить.'}</Text>
                  {basketResult.split_missing_items?.length ? <Text style={[typography.caption, { color: colors.error }]}>Не найдены: {basketResult.split_missing_items.join(', ')}</Text> : null}
                  {basketResult.items?.map((row, index) => (
                    <View key={`${row.query ?? 'position'}-${index}`} style={{ paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, gap: 3 }}>
                      <Text style={typography.headline}>{row.query ?? `Позиция ${index + 1}`}</Text>
                      {row.best_offer ? (
                        <>
                          <Text style={typography.caption}>{row.best_offer.title ?? 'Предложение'} · {row.best_offer.source ?? 'магазин не указан'}</Text>
                          <Text style={typography.bodySm}>{typeof row.best_offer.price_rub === 'number' && Number.isFinite(row.best_offer.price_rub) && row.best_offer.price_rub > 0 ? formatRub(row.best_offer.price_rub) : 'Цена не указана'}</Text>
                          {row.best_offer.in_stock === false ? <Text style={[typography.caption, { color: colors.error }]}>Источник сообщил, что товара нет в наличии.</Text> : null}
                        </>
                      ) : <Text style={typography.caption}>Сопоставимое предложение не найдено.</Text>}
                    </View>
                  ))}
                  {basketResult.single_store_totals?.length ? (
                    <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
                      <Text style={typography.headline}>Варианты по магазинам</Text>
                      {basketResult.single_store_totals.map((row, index) => (
                        <View key={`${row.source ?? 'store'}-${index}`} style={{ paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border }}>
                          <Text style={typography.bodySm}>{row.source ?? 'Магазин не указан'} · {row.complete_coverage === true ? 'полное покрытие' : 'частичное покрытие'}</Text>
                          <Text style={typography.caption}>{typeof row.total_rub === 'number' && Number.isFinite(row.total_rub) && row.total_rub > 0 ? formatRub(row.total_rub) : 'Полная сумма не подтверждена'}</Text>
                          {row.missing_items?.length ? <Text style={[typography.caption, { color: colors.error }]}>Не найдены: {row.missing_items.join(', ')}</Text> : null}
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {basketResult.warnings?.map((warning, index) => <Text key={index} style={typography.caption}>{warning}</Text>)}
                  <Text style={typography.caption}>Это сравнение доступных предложений, а не оформление заказа. Доставка, дополнительные сборы и итог к оплате неизвестны — проверьте их на сайте магазина.</Text>
                </View>
              ) : null}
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
    </View>
  );
}
