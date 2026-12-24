import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

/** Wordmark aligned to the approved home-screen reference. */
export function Logo({ compact = false }: { compact?: boolean }) {
  const theme = useTheme();
  return (
    <View style={{ position: 'relative', justifyContent: 'center', minHeight: compact ? 32 : 44 }}>
      <Text
        accessibilityLabel="BUYWISE"
        style={{
          fontSize: compact ? 23 : 30,
          lineHeight: compact ? 30 : 36,
          letterSpacing: -0.8,
          fontFamily: 'Onest_700Bold',
          color: theme.colors.textPrimary,
        }}
      >
        BUYWISE
      </Text>
      <View style={{ position: 'absolute', top: compact ? 3 : 4, left: compact ? 74 : 96, width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accent }} />
    </View>
  );
}
