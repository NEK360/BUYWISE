import { Pressable, Text } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon, type IconName } from './Icon';

interface SearchMethodButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
}

/** Quick-search tile on Home (photo / link / SKU). */
export function SearchMethodButton({ icon, label, onPress }: SearchMethodButtonProps) {
  const theme = useTheme();
  const { colors, typography, spacing, radii, shadows } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        shadows.card,
        {
          flex: 1,
          height: 86,
          borderRadius: radii.lg,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.sm,
          opacity: pressed ? 0.8 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
      ]}
    >
      <Icon name={icon} size={27} color={colors.accent} />
      <Text style={[typography.buttonMd, { color: colors.textPrimary }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}
