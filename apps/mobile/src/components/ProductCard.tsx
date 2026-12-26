import { Linking, Pressable, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { useReduceMotion } from '../hooks/useAccessibility';
import { cardEntering } from '../animations/presets';
import { httpsUrlOrNull } from '../api/mappers';
import type { Offer } from '../types/offer';
import { AddToCartButton } from './AddToCartButton';
import { FavoriteButton } from './FavoriteButton';
import { Icon } from './Icon';
import { MarketplaceBadge } from './MarketplaceBadge';
import { PriceLabel } from './PriceLabel';
import { ProductGallery } from './ProductGallery';
import { Rating } from './Rating';
import { MAX_CART_ITEMS, useShopStore } from '../stores/useShopStore';

interface CardProps {
  offer: Offer;
  onPressDetails?: (offer: Offer) => void;
  index?: number;
}

function useOfferActions(offer: Offer) {
  const toggleFavorite = useShopStore((s) => s.toggleFavorite);
  const addToCart = useShopStore((s) => s.addToCart);
  const cart = useShopStore((s) => s.cart);
  const isFav = useShopStore((s) => s.favorites.some((f) => f.stableKey === offer.stableKey));
  const isInCart = cart.some((item) => item.stableKey === offer.stableKey);
  const cartIsFull = cart.length >= MAX_CART_ITEMS;
  return { toggleFavorite, addToCart, isFav, isInCart, cartIsFull };
}

function nativePrice(value: number): string {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
}

function openExternal(url: string | null | undefined) {
  const safe = httpsUrlOrNull(url ?? undefined);
  if (safe) void Linking.openURL(safe).catch(() => undefined);
}

/**
 * Horizontal offer card for results/favorites/cart rows.
 * Photo tap opens the store page; title tap opens in-app details.
 * Only source-provided fields are rendered (master section 24).
 */
export function ProductCard({ offer, onPressDetails, index = 0 }: CardProps) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const { toggleFavorite, addToCart, isFav, isInCart, cartIsFull } = useOfferActions(offer);
  const { colors, typography, spacing, radii, shadows } = theme;
  const storeUrl = httpsUrlOrNull(offer.url ?? undefined);
  const openDetails = () => { useShopStore.getState().addViewedOffer(offer); onPressDetails?.(offer); };

  return (
    <Animated.View
      entering={cardEntering(index, reduceMotion)}
      style={[
        shadows.card,
        {
          flexDirection: 'row',
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: radii.lg,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
        },
      ]}
    >
      <ProductGallery images={offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : []} storeUrl={storeUrl} height={112} radius={radii.sm} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ paddingRight: 44 }}>
          <MarketplaceBadge source={offer.source} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={offer.title}
          onPress={openDetails}
          style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1, marginTop: 4 })}
        >
          <Text style={typography.cardTitle} numberOfLines={2}>
            {offer.title}
          </Text>
        </Pressable>
        {offer.seller ? (
          <Text style={[typography.caption, { marginTop: 2 }]} numberOfLines={1}>
            {offer.seller}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, marginTop: 6 }}>
          <PriceLabel value={offer.priceRub} size="md" />
          <Rating rating={offer.rating} count={offer.ratingCount} />
        </View>
        {offer.inStock === false ? (
          <Text style={[typography.caption, { color: colors.error, marginTop: 2 }]}>Нет в наличии</Text>
        ) : null}
        {offer.priceRub === null && offer.priceNative != null && offer.currency ? (
          <Text style={[typography.caption, { marginTop: 2 }]}>{nativePrice(offer.priceNative)} {offer.currency.toUpperCase()} · не включено в сравнение цен в ₽</Text>
        ) : null}
        {offer.priceWithSubscriptionRub != null ? (
          <Text style={[typography.caption, { marginTop: 2 }]}>Цена при подписке: {nativePrice(offer.priceWithSubscriptionRub)} ₽</Text>
        ) : null}
        {offer.priceRub === null && offer.priceNative == null && offer.priceKind && offer.priceKind.toLowerCase() !== 'regular' ? (
          <Text style={[typography.caption, { marginTop: 2 }]}>Условная цена не включена в рублёвое сравнение</Text>
        ) : null}
        {offer.deliveryText ? (
          <Text style={[typography.caption, { marginTop: 2 }]} numberOfLines={1}>
            {offer.deliveryText}
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm }}>
          {storeUrl ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Открыть в магазине"
              hitSlop={4}
              onPress={() => openExternal(storeUrl)}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: radii.full,
                backgroundColor: colors.surfaceSecondary,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Icon name="external" size={19} color={colors.textPrimary} />
            </Pressable>
          ) : null}
          <AddToCartButton onPress={() => addToCart(offer)} label={isInCart ? 'В корзине' : cartIsFull ? 'Лимит 15' : 'В корзину'} disabled={isInCart || cartIsFull} />
        </View>
      </View>
      <View style={{ position: 'absolute', top: 4, right: 4 }}>
        <FavoriteButton active={isFav} onPress={() => toggleFavorite(offer)} />
      </View>
    </Animated.View>
  );
}

/** Responsive WB-inspired product tile used in discovery, favorites and viewed history. */
export function ProductTile({
  offer, onPressDetails, index = 0, width, onSimilar,
}: CardProps & { width?: number; onSimilar?: (offer: Offer) => void }) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const { toggleFavorite, addToCart, isFav, isInCart, cartIsFull } = useOfferActions(offer);
  const { colors, typography, spacing, radii, shadows } = theme;
  const imageSize = width ?? 190;
  const openDetails = () => {
    useShopStore.getState().addViewedOffer(offer);
    onPressDetails?.(offer);
  };

  return (
    <Animated.View
      entering={cardEntering(index, reduceMotion)}
      style={[
        shadows.card,
        {
          width: '100%',
          minWidth: 0,
          borderRadius: radii.lg,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
          overflow: 'hidden',
        },
      ]}
    >
      <View style={{ position: 'relative', width: '100%' }}>
        <ProductGallery
          images={offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : []}
          onPress={openDetails}
          width={imageSize}
          height={imageSize}
          radius={radii.lg}
        />
        <View style={{ position: 'absolute', top: 2, right: 2 }}>
          <FavoriteButton active={isFav} onPress={() => toggleFavorite(offer)} size={34} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isInCart ? 'Товар уже в корзине' : cartIsFull ? 'Лимит корзины — 15 товаров' : 'Добавить в корзину'}
          accessibilityState={{ disabled: isInCart || cartIsFull }}
          disabled={isInCart || cartIsFull}
          onPress={() => addToCart(offer)}
          style={({ pressed }) => ({
            position: 'absolute',
            zIndex: 4,
            right: 8,
            bottom: 8,
            width: 45,
            height: 45,
            borderRadius: 14,
            borderWidth: 3,
            borderColor: colors.surface,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: isInCart || cartIsFull ? 0.45 : pressed ? 0.82 : 1,
          })}
        >
          <Icon name="shoppingCart" size={21} color={colors.onAccent} />
        </Pressable>
      </View>
      <View style={{ paddingHorizontal: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.xs }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Похожие товары"
          onPress={() => onSimilar?.(offer)}
          style={({ pressed }) => ({
            minHeight: 32,
            borderRadius: radii.sm,
            backgroundColor: colors.surfaceSecondary,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Icon name="search" size={13} color={colors.accent} />
          <Text style={[typography.caption, { color: colors.accent, fontSize: 11 }]}>Похожие товары</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={offer.title}
          onPress={openDetails}
          style={({ pressed }) => ({ opacity: pressed ? 0.76 : 1 })}
        >
          <PriceLabel value={offer.priceRub} size="md" />
          <View style={{ marginTop: 3 }}>
            <MarketplaceBadge source={offer.source} />
          </View>
          <Text
            style={[typography.cardTitle, { marginTop: 3 }]}
            numberOfLines={2}
            ellipsizeMode="tail"
          >
            {offer.title}
          </Text>
          {offer.rating != null ? (
            <View style={{ marginTop: 4 }}>
              <Rating rating={offer.rating} count={offer.ratingCount} />
            </View>
          ) : null}
        </Pressable>
        {offer.inStock === false ? (
          <Text style={[typography.caption, { color: colors.error }]}>Нет в наличии</Text>
        ) : null}
      </View>
    </Animated.View>
  );
}
