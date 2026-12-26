import { Image } from 'expo-image';
import { View, type ViewStyle } from 'react-native';
import { useReduceMotion } from '../hooks/useAccessibility';

const CAT_ANIMATION = require('../../assets/cat-loader.gif');
const CAT_STILL = require('../../assets/icon-dark.png');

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
