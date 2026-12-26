import { Image } from 'expo-image';
import { View, type ViewStyle } from 'react-native';
import { useReduceMotion } from '../hooks/useAccessibility';

// The GIF and poster are served by BUYWISE web. Upload the supplied asset pack
// to the exact public paths documented in assets/README_RU.md before release.
const CAT_ANIMATION = { uri: 'https://buywise-web-774i.onrender.com/loading/buywise-cat.gif' };
const CAT_STILL = { uri: 'https://buywise-web-774i.onrender.com/icons/buywise-dark.png' };

export function CatLoader({ size = 220, style }: { size?: number; style?: ViewStyle }) {
  const reduceMotion = useReduceMotion();
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Загрузка"
      style={[{ width: size, height: size * (2 / 3), alignSelf: 'center' }, style]}
    >
      <Image
        source={reduceMotion ? CAT_STILL : CAT_ANIMATION}
        autoplay={!reduceMotion}
        contentFit="contain"
        cachePolicy="memory-disk"
        transition={0}
        style={{ width: '100%', height: '100%' }}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}
