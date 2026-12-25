import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { Logo } from '../../components/Logo';
import { SearchBar } from '../../components/SearchBar';
import { SearchMethodButton } from '../../components/SearchMethodButton';
import { ProductTile } from '../../components/ProductCard';
import { SkeletonCard } from '../../components/Skeleton';
import { Icon, type IconName } from '../../components/Icon';
import { GlassContainer } from '../../components/GlassContainer';
import { useShopStore } from '../../stores/useShopStore';
import { useSearchStore } from '../../stores/useSearchStore';
import { searchService } from '../../services/SearchService';
import { sourcesForKeys } from '../marketplaces/marketplaces';
import type { Offer } from '../../types/offer';

const COLLECTIONS: { title: string; query: string }[] = [
  { title: 'Для дома', query: 'товары для дома' },
  { title: 'Беспроводные наушники', query: 'беспроводные наушники' },
];
const POPULAR = ['Наушники Sony', 'Смартфоны', 'Пылесосы', 'Кроссовки', 'Кофемашины'];
const CATEGORIES: { title: string; query: string; icon: IconName }[] = [
  { title: 'Электроника', query: 'электроника', icon: 'laptop' },
  { title: 'Бытовая техника', query: 'бытовая техника', icon: 'washingMachine' },
  { title: 'Одежда и обувь', query: 'одежда и обувь', icon: 'shirt' },
  { title: 'Дом и уют', query: 'товары для дома', icon: 'sofa' },
];

type CollectionState =
  | { status: 'loading' }
  | { status: 'ready'; offers: Offer[] }
  | { status: 'ideas' };

const SEARCH_MODES: { label: string; icon: IconName; route: string }[] = [
  { label: 'Текст', icon: 'search', route: '/search' },
  { label: 'Фото', icon: 'camera', route: '/photo' },
  { label: 'Ссылка', icon: 'link', route: '/link' },
  { label: 'Артикул', icon: 'barcode', route: '/sku' },
];

export function HomeScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const profile = useShopStore((s) => s.profile);
  const marketplaceKeys = useShopStore((s) => s.marketplaceKeys);
  const searchIntroSeen = useShopStore((s) => s.searchIntroSeen);
  const hydrated = useShopStore((s) => s.hydrated);
  const markSearchIntroSeen = useShopStore((s) => s.markSearchIntroSeen);
  const [introOpen, setIntroOpen] = useState(false);
  const [collections, setCollections] = useState<CollectionState>({ status: 'loading' });
  const window = useWindowDimensions();
  const gridGap = theme.spacing.sm;
  const contentWidth = window.width - theme.spacing.screen * 2;
  const columns = Math.max(2, Math.floor((contentWidth + gridGap) / (172 + gridGap)));
  const tileWidth = (contentWidth - gridGap * (columns - 1)) / columns;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const settled = await Promise.allSettled(
        COLLECTIONS.map((c) => searchService.searchText({ query: c.query }, { timeoutMs: 25_000 })),
      );
      if (cancelled) return;
      const offers = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value.offers.slice(0, 8) : []));
      setCollections(offers.length ? { status: 'ready', offers } : { status: 'ideas' });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startSearch = (query: string) => {
    useShopStore.getState().addHistory({ mode: 'text', label: query, query });
    useSearchStore.getState().start({ mode: 'text', query, sources: sourcesForKeys(marketplaceKeys) });
    router.push('/processing');
  };

  const openOffer = (offer: Offer) => {
    useSearchStore.getState().start({ mode: 'text', query: offer.title });
    useSearchStore.setState((s) => ({
      result: s.result
        ? { ...s.result, offers: s.result.offers.some((o) => o.stableKey === offer.stableKey) ? s.result.offers : [offer, ...s.result.offers] }
        : {
            query: offer.title,
            offers: [offer],
            cheapestComparable: offer.comparable ? offer : null,
            sourceOutcomes: [],
            complete: false,
            warnings: [],
            checkedAt: offer.observedAt,
            maxPriceRub: null,
            preferredBrands: [],
          },
      status: 'success',
    }));
    router.push(`/product/${encodeURIComponent(offer.stableKey)}`);
  };

  const { colors, typography, spacing, radii } = theme;
  const city = profile.city?.trim() || 'Город не указан';
  useEffect(() => { if (hydrated && !searchIntroSeen) setIntroOpen(true); }, [hydrated, searchIntroSeen]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: spacing.screen, paddingBottom: spacing.sm, backgroundColor: colors.background, zIndex: 5 }}>
        <SearchBar placeholder="Поиск" onPress={() => router.push('/search')} onPhotoPress={() => router.push('/photo')} />
      </View>
      <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 150 }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <View style={{ paddingHorizontal: spacing.screen }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Logo />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Город: ${city}`} onPress={() => router.push('/personal')}>
              <GlassContainer radius={radii.full} style={{ minHeight: 40, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="mapPin" size={16} color={colors.accent} />
                  <Text style={[typography.caption, { color: colors.textPrimary }]} numberOfLines={1}>{city}</Text>
                </View>
              </GlassContainer>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Профиль"
              hitSlop={5}
              onPress={() => router.navigate('/(tabs)/profile' as never)}
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}
            >
              <Icon name="user" size={22} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingTop: spacing.md, paddingBottom: 2 }}>
          {SEARCH_MODES.map((mode, index) => (
            <SearchMethodButton key={mode.label} icon={mode.icon} label={mode.label} selected={index === 0} onPress={() => router.push(mode.route as never)} />
          ))}
        </ScrollView>

        <View style={{ marginTop: spacing.xl }}>
          <Text style={typography.title3}>Популярные запросы</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md }}>
            {POPULAR.map((query) => (
              <Pressable key={query} accessibilityRole="button" accessibilityLabel={`Найти: ${query}`} onPress={() => startSearch(query)}>
                <GlassContainer radius={radii.full} style={{ minHeight: 42, paddingHorizontal: spacing.md, justifyContent: 'center' }}>
                  <Text style={typography.bodySm}>{query}</Text>
                </GlassContainer>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={{ marginTop: spacing.xl, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={typography.title2}>Подборки товаров</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Открыть поиск товаров" onPress={() => router.push('/search')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <Text style={[typography.buttonMd, { color: colors.accent }]}>Все</Text>
              <Icon name="chevronRight" size={18} color={colors.accent} />
            </View>
          </Pressable>
        </View>
      </View>

      <View style={{ marginTop: spacing.md }}>
        {collections.status === 'loading' ? (
          <View style={{ paddingHorizontal: spacing.screen }}><SkeletonCard /></View>
        ) : collections.status === 'ideas' ? (
          <View style={{ marginHorizontal: spacing.screen, padding: spacing.lg, borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
            <Text style={typography.bodySm}>Подборки пока не загрузились. Попробуйте поиск по одной из тем:</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md }}>
              {COLLECTIONS.map((c) => <Pressable key={c.query} onPress={() => startSearch(c.query)}><Text style={[typography.buttonMd, { color: colors.accent }]}>{c.title}</Text></Pressable>)}
            </View>
          </View>
        ) : (
          <View style={{ paddingHorizontal: spacing.screen, flexDirection: 'row', flexWrap: 'wrap', gap: gridGap }}>
            {collections.offers.map((item, index) => (
              <View key={item.stableKey} style={{ width: tileWidth }}>
                <ProductTile offer={item} index={index} width={tileWidth} onPressDetails={openOffer} onSimilar={() => startSearch(item.title)} />
              </View>
            ))}
          </View>
        )}
      </View>

      <View style={{ paddingHorizontal: spacing.screen, marginTop: spacing.xl }}>
        <Text style={typography.title2}>Категории</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingTop: spacing.md, paddingBottom: spacing.md }}>
          {CATEGORIES.map((category) => (
            <Pressable key={category.title} accessibilityRole="button" onPress={() => startSearch(category.query)}>
              <GlassContainer radius={radii.lg} style={{ width: 118, height: 112, padding: spacing.md, justifyContent: 'space-between' }}>
                <View style={{ alignItems: 'flex-start' }}><Icon name={category.icon} size={25} color={colors.textSecondary} /></View>
                <Text style={[typography.caption, { color: colors.textPrimary }]} numberOfLines={2}>{category.title}</Text>
              </GlassContainer>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </ScrollView>
      <Modal visible={introOpen} transparent animationType="fade" onRequestClose={() => { markSearchIntroSeen(); setIntroOpen(false); }}>
        <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'center', padding: spacing.lg }}>
          <View style={{ padding: spacing.xl, borderRadius: radii.xl, backgroundColor: colors.surface, gap: spacing.md }}>
            <Text style={typography.title2}>Один поиск — четыре способа</Text>
            <Text style={typography.bodySm}>BUYWISE помогает искать товары:</Text>
            {SEARCH_MODES.map((item) => <View key={item.label} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Icon name={item.icon} size={19} color={colors.accent} />
              <View style={{ flex: 1 }}><Text style={typography.headline}>{item.label}</Text>
                <Text style={typography.caption}>{item.label === 'Текст' ? 'По названию, бренду или модели' : item.label === 'Фото' ? 'Камерой или из галереи' : item.label === 'Ссылка' ? 'По ссылке на товар' : 'По артикулу или коду'}</Text>
              </View>
            </View>)}
            <Text style={typography.caption}>История запросов и просмотренные товары хранятся на устройстве.</Text>
            <Pressable onPress={() => { markSearchIntroSeen(); setIntroOpen(false); }} style={{ minHeight: 50, borderRadius: radii.full, backgroundColor: colors.accent, justifyContent: 'center', alignItems: 'center' }}>
              <Text style={[typography.buttonMd, { color: colors.onAccent }]}>Понятно</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}
