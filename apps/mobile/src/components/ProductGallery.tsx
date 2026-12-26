import { useRef, useState } from 'react';
import { FlatList, Linking, Pressable, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '../theme/ThemeProvider';
import { useReduceMotion } from '../hooks/useAccessibility';
import { httpsUrlOrNull } from '../api/mappers';
import { imageProxyUrl } from '../api/client';
import { Icon } from './Icon';

interface ProductGalleryProps {
  images: string[];
  /** Store product page opened on photo tap (https only; null disables). */
  storeUrl?: string | null;
  height?: number;
  width?: number;
  radius?: number;
  onPress?: () => void;
}

/**
 * Photo strip with swipe between images when the source provides several.
 * Tap opens the original store page. No photo is ever fabricated:
 * an absent photo renders a neutral placeholder block.
 */
export function ProductGallery({ images, storeUrl, height = 112, width, radius = 14, onPress }: ProductGalleryProps) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const [index, setIndex] = useState(0);
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const lastOffset = useRef(0);
  const valid = images.map((i) => httpsUrlOrNull(i)).filter((i): i is string => Boolean(i)).filter((uri) => !failedUrls.includes(uri));
  const frameWidth = width ?? height;
  const safeStoreUrl = httpsUrlOrNull(storeUrl ?? undefined);

  const handlePress = () => {
    if (onPress) { onPress(); return; }
    if (safeStoreUrl) void Linking.openURL(safeStoreUrl).catch(() => undefined);
  };
  const canPress = Boolean(onPress || safeStoreUrl);

  if (valid.length === 0) {
    return (
      <View
        style={{
          width: frameWidth,
          height,
          borderRadius: radius,
          backgroundColor: theme.colors.surfaceSecondary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="imageOff" size={26} color={theme.colors.textSecondary} />
        <Text style={{ marginTop: 8, paddingHorizontal: 14, color: theme.colors.textSecondary, textAlign: 'center', fontSize: 11 }}>Извините, фото не загрузилось</Text>
      </View>
    );
  }

  if (valid.length === 1) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={onPress ? 'Открыть товар' : safeStoreUrl ? 'Открыть товар в магазине' : 'Фотография товара'}
        onPress={handlePress}
        disabled={!canPress}
      >
        <Image
          source={{ uri: imageProxyUrl(valid[0]!) }}
          style={{ width: frameWidth, height, borderRadius: radius }}
          contentFit="contain"
          transition={reduceMotion ? 0 : 160}
          accessibilityLabel="Фотография товара"
          onError={() => setFailedUrls((current) => current.includes(valid[0]!) ? current : [...current, valid[0]!])}
        />
      </Pressable>
    );
  }

  return (
    <View style={{ width: frameWidth, height }}>
      <FlatList
        data={valid}
        keyExtractor={(uri, i) => `${uri}-${i}`}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) => {
          const offset = e.nativeEvent.contentOffset.x;
          if (Math.abs(offset - lastOffset.current) < 4) return;
          lastOffset.current = offset;
          setIndex(Math.round(offset / frameWidth));
        }}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityLabel={onPress ? 'Открыть товар' : 'Открыть товар в магазине'} onPress={handlePress} disabled={!canPress}>
            <Image
              source={{ uri: imageProxyUrl(item) }}
              style={{ width: frameWidth, height, borderRadius: radius }}
              contentFit="contain"
              transition={reduceMotion ? 0 : 160}
              onError={() => setFailedUrls((current) => current.includes(item) ? current : [...current, item])}
            />
          </Pressable>
        )}
      />
      <View
        pointerEvents="none"
        style={{ position: 'absolute', bottom: 7, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 5 }}
      >
        {valid.map((_, i) => (
          <View
            key={i}
            style={{
              width: i === index ? 14 : 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: i === index ? theme.colors.accent : theme.colors.textSecondary,
            }}
          />
        ))}
      </View>
    </View>
  );
}
