import { Pressable, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon, type IconName } from './Icon';
import { GlassContainer } from './GlassContainer';

interface SearchMethodButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  selected?: boolean;
}

/** Compact glass pill used for the four primary search modes on Home. */
export function SearchMethodButton({ icon, label, onPress, selected = false }: SearchMethodButtonProps) {
  const theme = useTheme();
  const { colors, typography, spacing, radii } = theme;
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
          minHeight: 46,
          paddingHorizontal: spacing.md,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.sm,
          borderColor: selected ? colors.accent : colors.borderGlass,
          backgroundColor: selected ? `${colors.accent}24` : colors.surfaceGlass,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Icon name={icon} size={19} color={selected ? colors.accent : colors.textSecondary} />
          <Text style={[typography.buttonMd, { color: selected ? colors.accent : colors.textPrimary, fontSize: 14 }]} numberOfLines={1}>
            {label}
          </Text>
        </View>
      </GlassContainer>
    </Pressable>
  );
}
