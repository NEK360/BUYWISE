import { Pressable } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { useReduceMotion } from '../hooks/useAccessibility';
import { usePopOnChange } from '../animations/presets';
import { Icon } from './Icon';

interface FavoriteButtonProps {
  active: boolean;
  onPress: () => void;
  size?: number;
}

/** 40dp visual heart in a solid surface circle (never glass), 48dp hit area. */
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
            backgroundColor: theme.colors.surface,
            borderWidth: 1,
            borderColor: theme.colors.border,
            alignItems: 'center',
            justifyContent: 'center',
          },
        ]}
      >
        <Icon
          name="heart"
          size={20}
          color={active ? theme.colors.accent : theme.colors.textPrimary}
          filled={active}
        />
      </Animated.View>
    </Pressable>
  );
}
