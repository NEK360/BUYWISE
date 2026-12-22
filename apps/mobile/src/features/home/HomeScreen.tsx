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
import { Icon } from '../../components/Icon';
import { useShopStore } from '../../stores/useShopStore';
import { useSearchStore } from '../../stores/useSearchStore';
import { searchService } from '../../services/SearchService';
import { sourcesForKeys } from '../marketplaces/marketplaces';
import type { Offer } from '../../types/offer';

const COLLECTIONS: { title: string; query: string }[] = [
  { title: 'Для дома', query: 'товары для дома' },
  { title: 'Беспроводные наушники', query: 'беспроводные наушники' },
];

type CollectionState =
  | { status: 'loading' }
  | { status: 'ready'; offers: Offer[] }
  | { status: 'ideas' };

export function HomeScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const history = useShopStore((s) => s.history);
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
    useSearchStore.getState().start({
      mode: 'text',
      query,
      sources: sourcesForKeys(marketplaceKeys),
    });
    router.push('/processing');
  };

  const openOffer = (offer: Offer) => {
    useSearchStore.getState().start({ mode: 'text', query: offer.title });
    // Cache the tapped offer so details work even outside a results session.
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

  const { colors, typography, spacing } = theme;
  const recent = history.slice(0, 5);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 130 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ paddingHorizontal: spacing.screen }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Logo />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="BUYWISE Premium"
            hitSlop={8}
            onPress={() => router.push('/premium')}
            style={({ pressed }) => ({
              width: 48,
              height: 48,
              borderRadius: 24,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Icon name="crown" size={24} color={colors.accent} />
          </Pressable>
        </View>

        <View style={{ marginTop: spacing.lg }}>
          <SearchBar placeholder="Что ищите?" onPress={() => router.push('/search')} />
        </View>

        <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg }}>
          <SearchMethodButton icon="camera" label="Фото" onPress={() => router.push('/photo')} />
          <SearchMethodButton icon="link" label="Ссылка" onPress={() => router.push('/link')} />
          <SearchMethodButton icon="barcode" label="Артикул" onPress={() => router.push('/sku')} />
        </View>

        {recent.length ? (
          <View style={{ marginTop: spacing.xl }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={typography.title3}>Недавние</Text>
              <Pressable accessibilityRole="button" onPress={() => router.push('/history')} hitSlop={8}>
                <Text style={[typography.buttonMd, { color: colors.accent }]}>История</Text>
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md }}>
              {recent.map((h) => (
                <Pressable
                  key={h.id}
                  accessibilityRole="button"
                  accessibilityLabel={h.label}
                  onPress={() => {
                    if (h.mode === 'text' && h.query) startSearch(h.query);
                    else router.push('/history');
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    minHeight: 44,
                    paddingHorizontal: spacing.lg,
                    borderRadius: theme.radii.full,
                    backgroundColor: colors.surfaceSecondary,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Icon name="clock" size={16} color={colors.textSecondary} />
                  <Text style={[typography.bodySm, { color: colors.textPrimary }]} numberOfLines={1}>
                    {h.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View style={{ marginTop: spacing.xl }}>
          <Text style={typography.title2}>Подборки</Text>
          <Text style={[typography.caption, { marginTop: 4 }]}>
            Реальные предложения с серверов поиска или идеи запросов — без выдуманных цен.
          </Text>
        </View>
      </View>

      <View style={{ marginTop: spacing.lg }}>
        {collections.status === 'loading' ? (
          <View style={{ paddingHorizontal: spacing.screen, gap: spacing.md }}>
            <SkeletonCard />
            <SkeletonCard />
          </View>
        ) : collections.status === 'ideas' ? (
          <View style={{ paddingHorizontal: spacing.screen, gap: spacing.md }}>
            {COLLECTIONS.map((c) => (
              <Pressable
                key={c.title}
                accessibilityRole="button"
                accessibilityLabel={`Идея поиска: ${c.title}`}
                onPress={() => startSearch(c.query)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                  padding: spacing.lg,
                  borderRadius: theme.radii.lg,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.border,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <View
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: theme.radii.full,
                    backgroundColor: colors.surfaceSecondary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon name="search" size={22} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={typography.headline} numberOfLines={1}>
                    {c.title}
                  </Text>
                  <Text style={typography.caption} numberOfLines={1}>
                    Идея для поиска · {c.query}
                  </Text>
                </View>
                <Icon name="chevronRight" size={20} color={colors.textSecondary} />
              </Pressable>
            ))}
          </View>
        ) : (
          <FlatList
            data={collections.offers}
            keyExtractor={(o) => o.stableKey}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: spacing.screen, gap: spacing.md }}
            renderItem={({ item, index }) => (
              <View style={{ width: 172 }}>
                <ProductTile offer={item} index={index} onPressDetails={openOffer} />
              </View>
            )}
          />
        )}
      </View>
    </ScrollView>
  );
}
