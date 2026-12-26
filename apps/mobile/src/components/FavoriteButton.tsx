import { Pressable } from 'react-native';
import { Heart } from 'lucide-react-native';
import Animated from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { useReduceMotion } from '../hooks/useAccessibility';
import { usePopOnChange } from '../animations/presets';

interface FavoriteButtonProps {
  active: boolean;
  onPress: () => void;
  size?: number;
}

/** White heart with a black outline, matching the product-photo overlay. */
export function FavoriteButton({ active, onPress, size = 40 }: FavoriteButtonProps) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const popStyle = usePopOnChange(active, reduceMotion);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={active ? 'Убрать из избранного' : 'В избранное'}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => ({
        width: Math.max(48, size),
        height: Math.max(48, size),
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Animated.View
        style={[
          popStyle,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000000',
            shadowOpacity: 0.22,
            shadowRadius: 2,
            shadowOffset: { width: 0, height: 1 },
          },
        ]}
      >
        <Heart
          size={Math.round(size * 0.62)}
          color="#171717"
          fill={active ? theme.colors.accent : '#FFFFFF'}
          strokeWidth={2.8}
        />
      </Animated.View>
    </Pressable>
  );
}
