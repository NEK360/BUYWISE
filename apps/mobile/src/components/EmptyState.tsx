import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AddToCartButton } from './AddToCartButton';
import { Icon, type IconName } from './Icon';

interface EmptyStateProps {
  icon: IconName;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ icon, title, message, actionLabel, onAction }: EmptyStateProps) {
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
        <Icon name={icon} size={34} color={colors.textSecondary} />
      </View>
      <Text style={[typography.title3, { textAlign: 'center' }]}>{title}</Text>
      {message ? (
        <Text style={[typography.bodySm, { color: colors.textSecondary, textAlign: 'center', marginTop: spacing.sm }]}>
          {message}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <View style={{ marginTop: spacing.xl, alignSelf: 'stretch' }}>
          <AddToCartButton variant="primary" label={actionLabel} onPress={onAction} />
        </View>
      ) : null}
    </View>
  );
}
