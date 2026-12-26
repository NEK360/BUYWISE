import { useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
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

export function FavoritesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const favorites = useShopStore((s) => s.favorites);
  const isFavorite = useShopStore((s) => s.isFavorite);
  const toggleFavorite = useShopStore((s) => s.toggleFavorite);
  const addToCart = useShopStore((s) => s.addToCart);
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
  const groups = useMemo(() => groupCart(cart), [cart]);
  const window = useWindowDimensions();
  const gap = theme.spacing.sm;
  const gridWidth = window.width - theme.spacing.screen * 2;
  const tileWidth = gridWidth;
  const knownPrices = cart.filter((l) => l.priceRub !== null && l.priceRub !== undefined);
  const unknownCount = cart.length - knownPrices.length;
  const knownTotal = knownPrices.reduce((sum, l) => sum + (l.priceRub as number), 0);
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
            </View>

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
