import { Pressable, Text } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

interface FilterChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: React.ReactNode;
}

/** Selectable pill (radius-xs chip token, min touch height 44 via padding). */
export function FilterChip({ label, selected = false, onPress, icon }: FilterChipProps) {
  const theme = useTheme();
  const { colors, radii, spacing, typography } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        minHeight: 44,
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        borderRadius: radii.xs,
        backgroundColor: selected ? colors.accent : colors.surfaceSecondary,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {icon}
      <Text
        style={[
          typography.chip,
          { color: selected ? colors.onAccent : colors.textPrimary },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}
