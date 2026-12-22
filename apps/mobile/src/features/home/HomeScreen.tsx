import { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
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
  const history = useShopStore((s) => s.history);
  const profile = useShopStore((s) => s.profile);
  const marketplaceKeys = useShopStore((s) => s.marketplaceKeys);
  const [collections, setCollections] = useState<CollectionState>({ status: 'loading' });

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
  const recent = history.slice(0, 5);
  const city = profile.city?.trim() || 'Город не указан';

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: 150 }}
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

        <View style={{ marginTop: spacing.xl }}>
          <SearchBar placeholder="Что хотите найти?" onPress={() => router.push('/search')} />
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

        {recent.length ? (
          <View style={{ marginTop: spacing.xl }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={typography.title3}>Недавние запросы</Text>
              <Pressable accessibilityRole="button" onPress={() => router.push('/history')} hitSlop={8}>
                <Text style={[typography.buttonMd, { color: colors.accent }]}>История</Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md }}>
              {recent.map((h) => (
                <Pressable key={h.id} accessibilityRole="button" accessibilityLabel={h.label} onPress={() => h.mode === 'text' && h.query ? startSearch(h.query) : router.push('/history')}>
                  <GlassContainer radius={radii.full} style={{ minHeight: 42, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Icon name="clock" size={15} color={colors.textSecondary} />
                      <Text style={typography.bodySm} numberOfLines={1}>{h.label}</Text>
                    </View>
                  </GlassContainer>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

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
          <FlatList
            data={collections.offers}
            keyExtractor={(o) => o.stableKey}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.screen, gap: spacing.md }}
            renderItem={({ item, index }) => <View style={{ width: 172 }}><ProductTile offer={item} index={index} onPressDetails={openOffer} /></View>}
          />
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
  );
}
