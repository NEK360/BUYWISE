import { useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ProductCard, ProductTile } from '../../components/ProductCard';
import { ProductGallery } from '../../components/ProductGallery';
import { FilterChip } from '../../components/FilterChip';
import { GlassContainer } from '../../components/GlassContainer';
import { EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { PriceLabel, formatRub } from '../../components/PriceLabel';
import { AddToCartButton } from '../../components/AddToCartButton';
import { useShopStore } from '../../stores/useShopStore';
import { useSearchStore } from '../../stores/useSearchStore';
import { sourcesForKeys } from '../marketplaces/marketplaces';
import { httpsUrlOrNull } from '../../api/mappers';
import type { CartItem, Offer } from '../../types/offer';

export function FavoritesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const favorites = useShopStore((s) => s.favorites);
  const [filter, setFilter] = useState<'all' | 'stock' | 'rated'>('all');
  const window = useWindowDimensions();
  const gap = theme.spacing.sm;
  const gridWidth = window.width - theme.spacing.screen * 2;
  const tileWidth = gridWidth;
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
        <ScreenHeader
          title="Избранное"
          subtitle={favorites.length ? `${favorites.length} ${favorites.length === 1 ? 'товар' : 'товаров'}` : undefined}
        />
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
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
            {visibleFavorites.length === 0 ? <Text style={theme.typography.caption}>Нет избранных товаров с такими данными.</Text> : visibleFavorites.map((f, i) => (
              <View key={f.stableKey} style={{ width: tileWidth }}><ProductTile offer={f} index={i} width={tileWidth} onPressDetails={openOffer} onSimilar={searchSimilar} /></View>
            ))}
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
  const setQty = useShopStore((s) => s.setCartQty);
  const remove = useShopStore((s) => s.removeFromCart);
  const { colors, typography, spacing, radii } = theme;
  const offer = line;
  const storeUrl = httpsUrlOrNull(offer.url ?? undefined);
  const imageWidth = Math.min(144, Math.max(104, Math.round(width * 0.34)));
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: spacing.xs, paddingVertical: 3, borderRadius: radii.full, backgroundColor: colors.surfaceSecondary }}>
            <QtyButton label="Уменьшить количество" icon="minus" onPress={() => setQty(offer.stableKey, line.qty - 1)} />
            <Text style={[typography.buttonMd, { minWidth: 20, textAlign: 'center' }]}>{line.qty}</Text>
            <QtyButton label="Увеличить количество" icon="plus" onPress={() => setQty(offer.stableKey, line.qty + 1)} />
          </View>
          {storeUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Купить в магазине"
              onPress={() => void Linking.openURL(storeUrl).catch(() => undefined)}
              style={({ pressed }) => ({
                minHeight: 40,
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
              <Text style={[typography.buttonSm, { color: colors.onAccent }]}>Купить</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function QtyButton({ label, icon, onPress }: { label: string; icon: 'minus' | 'plus'; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: theme.radii.full,
        backgroundColor: theme.colors.surfaceSecondary,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Icon name={icon} size={18} color={theme.colors.textPrimary} />
    </Pressable>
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
  const columns = Math.max(2, Math.floor((gridWidth + gap) / (185 + gap)));
  const tileWidth = (gridWidth - gap * (columns - 1)) / columns;
  const knownPrices = cart.filter((l) => l.priceRub !== null && l.priceRub !== undefined);
  const unknownCount = cart.length - knownPrices.length;
  const knownTotal = knownPrices.reduce((sum, l) => sum + (l.priceRub as number) * l.qty, 0);
  const { colors, typography, spacing, radii } = theme;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="Корзина" subtitle={cart.length ? `${groups.length} ${groups.length === 1 ? 'магазин' : 'магазина'} · ${cart.reduce((n, l) => n + l.qty, 0)} поз.` : undefined} />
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
