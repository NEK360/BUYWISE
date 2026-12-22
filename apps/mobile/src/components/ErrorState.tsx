import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AddToCartButton } from './AddToCartButton';
import { Icon, type IconName } from './Icon';

interface ErrorStateProps {
  icon?: IconName;
  title: string;
  message?: string;
  retryLabel?: string;
  onRetry?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}

/** Human-readable error panel (never raw codes/logs by default). */
export function ErrorState({
  icon = 'cloudOff',
  title,
  message,
  retryLabel = 'Повторить',
  onRetry,
  secondaryLabel,
  onSecondary,
}: ErrorStateProps) {
  const theme = useTheme();
  const { colors, typography, spacing, radii } = theme;
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing.xxl * 2 }}>
      <View
        style={{
          width: 76,
          height: 76,
          borderRadius: radii.full,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: spacing.lg,
        }}
      >
        <Icon name={icon} size={34} color={colors.error} />
      </View>
      <Text style={[typography.title3, { textAlign: 'center' }]}>{title}</Text>
      {message ? (
        <Text style={[typography.bodySm, { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.sm }]}>
          {message}
        </Text>
      ) : null}
      {onRetry ? (
        <View style={{ marginTop: spacing.xl, alignSelf: 'stretch' }}>
          <AddToCartButton variant="primary" label={retryLabel} onPress={onRetry} />
        </View>
      ) : null}
      {secondaryLabel && onSecondary ? (
        <Text
          accessibilityRole="button"
          onPress={onSecondary}
          style={[typography.buttonMd, { color: colors.accent, marginTop: spacing.lg }]}
        >
          {secondaryLabel}
        </Text>
      ) : null}
    </View>
  );
}
