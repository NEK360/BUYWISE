import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { GlassContainer } from './GlassContainer';

interface FilterChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: ReactNode;
}

/** Reusable frosted selectable capsule with the shared 44dp minimum hit target. */
export function FilterChip({ label, selected = false, onPress, icon }: FilterChipProps) {
  const theme = useTheme();
  const { colors, radii, spacing, typography } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] })}
    >
      <GlassContainer
        radius={radii.full}
        interactive
        style={{
          minHeight: 44,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.sm,
          borderRadius: radii.full,
          borderColor: selected ? colors.accent : colors.borderGlass,
          backgroundColor: selected ? `${colors.accent}24` : colors.surfaceGlass,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.xs,
        }}
      >
        <View style={{ minHeight: 26, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
          {icon}
          <Text style={[typography.chip, { color: selected ? colors.accent : colors.textPrimary }]} numberOfLines={1}>{label}</Text>
        </View>
      </GlassContainer>
    </Pressable>
  );
}
