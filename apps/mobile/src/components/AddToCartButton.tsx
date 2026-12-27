import { Pressable, Text } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon } from './Icon';

interface AddToCartButtonProps {
  onPress: () => void;
  /** 'compact' sits on offer cards; 'primary' is a full-width 56dp button. */
  variant?: 'compact' | 'primary';
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
}

export function AddToCartButton({ onPress, variant = 'compact', label = 'В корзину', accessibilityLabel, disabled = false }: AddToCartButtonProps) {
  const theme = useTheme();
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        height: primary ? 56 : 44,
        paddingHorizontal: primary ? 24 : 16,
        borderRadius: theme.radii.full,
        backgroundColor: theme.colors.accent,
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
        transform: [{ scale: pressed && !disabled ? 0.98 : 1 }],
      })}
    >
      <Icon name="bag" size={primary ? 21 : 18} color={theme.colors.onAccent} />
      <Text style={[primary ? theme.typography.buttonLg : theme.typography.buttonMd, { color: theme.colors.onAccent }]}>
        {label}
      </Text>
    </Pressable>
  );
}
