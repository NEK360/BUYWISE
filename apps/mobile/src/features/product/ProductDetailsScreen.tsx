import { useEffect } from 'react';
import { Linking, Pressable, ScrollView, Share, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ProductGallery } from '../../components/ProductGallery';
import { MarketplaceBadge } from '../../components/MarketplaceBadge';
import { PriceLabel } from '../../components/PriceLabel';
import { Rating } from '../../components/Rating';
import { FavoriteButton } from '../../components/FavoriteButton';
import { AddToCartButton } from '../../components/AddToCartButton';
import { GlassContainer } from '../../components/GlassContainer';
import { EmptyState } from '../../components/EmptyState';
import { Icon } from '../../components/Icon';
import { MAX_CART_ITEMS, useShopStore } from '../../stores/useShopStore';
import { useSearchStore } from '../../stores/useSearchStore';
import { httpsUrlOrNull } from '../../api/mappers';
import type { Offer } from '../../types/offer';

function findOffer(stableKey: string): Offer | undefined {
  const decoded = decodeURIComponent(stableKey);
  const searchResult = useSearchStore.getState().result;
  const fromSearch = searchResult?.offers.find((o) => o.stableKey === decoded);
  if (fromSearch) return fromSearch;
  const shop = useShopStore.getState();
  const fromFav = shop.favorites.find((f) => f.stableKey === decoded);
  if (fromFav) return fromFav;
  const fromCart = shop.cart.find((c) => c.stableKey === decoded);
  if (fromCart) return fromCart;
  const fromViewed = shop.viewedOffers.find((o) => o.stableKey === decoded);
  if (fromViewed) return fromViewed;
  return undefined;
}

export function ProductDetailsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id: string }>();
  const window = useWindowDimensions();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const offer = id ? findOffer(id) : undefined;
  const toggleFavorite = useShopStore((s) => s.toggleFavorite);
  const addToCart = useShopStore((s) => s.addToCart);
  const cart = useShopStore((s) => s.cart);
  const isInCart = Boolean(offer && cart.some((item) => item.stableKey === offer.stableKey));
  const cartIsFull = cart.length >= MAX_CART_ITEMS;
  const isFav = useShopStore((s) => (offer ? s.favorites.some((f) => f.stableKey === offer.stableKey) : false));
  const allOffers = useSearchStore((s) => s.result?.offers ?? []);
  const addViewedOffer = useShopStore((s) => s.addViewedOffer);
  useEffect(() => { if (offer) addViewedOffer(offer); }, [offer?.stableKey, addViewedOffer]);

  const { colors, typography, spacing, radii } = theme;

  if (!offer) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.top }}>
        <ScreenHeader title="Товар" onBack={() => router.back()} />
        <EmptyState
          icon="search"
          title="Товар не найден"
          message="Предложение больше недоступно в этой сессии. Запустите поиск ещё раз."
          actionLabel="Перейти к поиску"
          onAction={() => router.push('/search')}
        />
      </View>
    );
  }

  const storeUrl = httpsUrlOrNull(offer.url ?? undefined);
  const images = offer.images?.length ? offer.images : offer.imageUrl ? [offer.imageUrl] : [];
  const sameOffers = offer.matchKind === 'exact'
    ? allOffers.filter((o) => o.stableKey !== offer.stableKey && o.matchKind === 'exact')
    : [];
  const openStore = () => {
    if (storeUrl) void Linking.openURL(storeUrl).catch(() => undefined);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top }}>
        <ScreenHeader
          title="Товар"
          onBack={() => router.back()}
          right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}><Pressable accessibilityRole="button" accessibilityLabel="Поделиться товаром" onPress={() => void Share.share({ message: storeUrl ? `${offer.title} — ${storeUrl}` : offer.title }).catch(() => undefined)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}><Icon name="share" size={20} color={colors.accent} /></Pressable><FavoriteButton active={isFav} onPress={() => toggleFavorite(offer)} size={44} /></View>}
        />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 118 + insets.bottom }}>
        <View style={{ paddingHorizontal: spacing.screen }}>
          <View style={{ borderRadius: radii.xl, overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
            <ProductGallery images={images} storeUrl={storeUrl} width={window.width - spacing.screen * 2 - 2} height={Math.min(360, Math.max(280, window.width * 0.88))} radius={radii.xl} />
          </View>

          <View style={{ marginTop: spacing.lg }}>
            <MarketplaceBadge source={offer.source} />
            <Text style={[typography.title2, { marginTop: spacing.sm }]}>{offer.title}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.sm }}>
              <PriceLabel value={offer.priceRub} size="lg" />
              <Rating rating={offer.rating} count={offer.ratingCount} />
            </View>
          </View>

          <View
            style={{
              marginTop: spacing.lg,
              borderRadius: radii.lg,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
              padding: spacing.lg,
              gap: spacing.sm,
            }}
          >
            <Fact label="Магазин" value={offer.source} />
            {offer.seller ? <Fact label="Продавец" value={offer.seller} /> : null}
            {offer.article ? <Fact label="Артикул" value={offer.article} /> : null}
            {offer.identity?.brand ? <Fact label="Бренд" value={offer.identity.brand} /> : null}
            {offer.identity?.model ? <Fact label="Модель" value={offer.identity.model} /> : null}
            {offer.identity?.gtin ? <Fact label="GTIN" value={offer.identity.gtin} /> : null}
            {offer.currency && offer.priceNative != null ? <Fact label="Цена источника" value={`${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(offer.priceNative)} ${offer.currency.toUpperCase()} (не в RUB-ранжировании)`} /> : null}
            {offer.priceWithSubscriptionRub != null ? <Fact label="Цена при подписке" value={`${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(offer.priceWithSubscriptionRub)} ₽`} /> : null}
            {offer.unitPriceRub != null && offer.unitPriceUnit ? <Fact label="Цена за единицу" value={`${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(offer.unitPriceRub)} ₽/${offer.unitPriceUnit}`} /> : null}
            <Fact
              label="Наличие"
              value={offer.inStock === null || offer.inStock === undefined ? 'Неизвестно' : offer.inStock ? 'В наличии у магазина' : 'Нет в наличии'}
            />
            {offer.deliveryText ? <Fact label="Доставка" value={offer.deliveryText} /> : null}
            {offer.observedAt ? <Fact label="Цена проверена" value={formatWhen(offer.observedAt)} /> : null}
          </View>

          <Text style={[typography.caption, { marginTop: spacing.md }]}>
            Цена и наличие могут измениться на странице магазина. BUYWISE не оформляет покупку за вас — кнопка ниже
            открывает товар в магазине.
          </Text>

        </View>

        {sameOffers.length ? (
          <View style={{ paddingHorizontal: spacing.screen, marginTop: spacing.xl }}>
            <Text style={typography.title3}>Этот же товар в других магазинах</Text>
            <View style={{ gap: spacing.md, marginTop: spacing.md }}>
              {sameOffers.map((o) => (
                <View
                  key={o.stableKey}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.md,
                    padding: spacing.md,
                    borderRadius: radii.md,
                    backgroundColor: colors.surface,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={typography.headline} numberOfLines={1}>
                      {o.source}
                    </Text>
                    <Text style={typography.caption} numberOfLines={1}>
                      {o.title}
                    </Text>
                  </View>
                  <PriceLabel value={o.priceRub} size="md" />
                  <AddToCartButton label={cart.some((item) => item.stableKey === o.stableKey) ? 'В корзине' : cartIsFull ? 'Лимит 15' : 'В корзину'} disabled={cart.some((item) => item.stableKey === o.stableKey) || cartIsFull} onPress={() => addToCart(o)} />
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <View style={{ paddingHorizontal: spacing.screen, marginTop: spacing.xl }}>
          <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
            <Icon name="info" size={16} color={colors.textSecondary} />
            <Text style={[typography.caption, { flex: 1 }]}>
              BUYWISE показывает собранные предложения и ведёт на страницы магазинов. Итоговая цена, доставка и наличие
              подтверждаются магазином.
            </Text>
          </View>
        </View>
      </ScrollView>
      <View style={{ position: 'absolute', left: spacing.screen, right: spacing.screen, bottom: Math.max(insets.bottom, spacing.sm), borderRadius: radii.lg, overflow: 'hidden' }}>
        <GlassContainer radius={radii.lg} style={{ padding: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <View style={{ flex: 0.8, paddingLeft: spacing.sm }}>
            <PriceLabel value={offer.priceRub} size="md" />
            <Text style={typography.caption} numberOfLines={1}>Цена предложения</Text>
          </View>
          <AddToCartButton label={isInCart ? 'В корзине' : cartIsFull ? 'Лимит 15' : 'В корзину'} accessibilityLabel={isInCart ? 'Товар уже в корзине' : cartIsFull ? 'Лимит корзины — 15 товаров' : 'В корзину BUYWISE'} disabled={isInCart || cartIsFull} onPress={() => addToCart(offer)} />
          {storeUrl ? <Pressable accessibilityRole="button" accessibilityLabel="Купить в магазине" onPress={openStore} style={{ minHeight: 46, paddingHorizontal: spacing.md, borderRadius: radii.md, backgroundColor: colors.accent, flexDirection: 'row', alignItems: 'center', gap: 6 }}><Text style={[typography.buttonMd, { color: colors.onAccent }]}>В магазин</Text><Icon name="external" size={18} color={colors.onAccent} /></Pressable> : null}
        </GlassContainer>
      </View>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: theme.spacing.md }}>
      <Text style={theme.typography.caption}>{label}</Text>
      <Text style={[theme.typography.bodySm, { color: theme.colors.textPrimary, flex: 1, textAlign: 'right' }]} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
