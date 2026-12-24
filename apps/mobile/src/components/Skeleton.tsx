import { View, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { useReduceMotion } from '../hooks/useAccessibility';
import { useSkeletonOpacity } from '../animations/presets';

export function SkeletonBlock({ style }: { style?: ViewStyle }) {
  const theme = useTheme();
  const reduceMotion = useReduceMotion();
  const pulse = useSkeletonOpacity(reduceMotion);
  return (
    <Animated.View
      style={[
        pulse,
        { backgroundColor: theme.colors.surfaceSecondary, borderRadius: theme.radii.sm },
        style,
      ]}
    />
  );
}

/** Placeholder offer-card skeleton (loading state, master section 21). */
export function SkeletonCard() {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        borderRadius: theme.radii.lg,
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.border,
        marginBottom: theme.spacing.md,
      }}
    >
      <SkeletonBlock style={{ width: 112, height: 112, borderRadius: theme.radii.sm }} />
      <View style={{ flex: 1, gap: 10, paddingTop: 6 }}>
        <SkeletonBlock style={{ width: '42%', height: 13 }} />
        <SkeletonBlock style={{ width: '88%', height: 16 }} />
        <SkeletonBlock style={{ width: '64%', height: 16 }} />
        <SkeletonBlock style={{ width: '36%', height: 20 }} />
      </View>
    </View>
  );
}
