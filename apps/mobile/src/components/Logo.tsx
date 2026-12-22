import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

/** BUYWISE wordmark: indigo tile with B + logotype. */
export function Logo({ compact = false }: { compact?: boolean }) {
  const theme = useTheme();
  const size = compact ? 32 : 38;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size * 0.32,
          backgroundColor: theme.colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text
          style={{
            color: theme.colors.onAccent,
            fontSize: size * 0.54,
            lineHeight: size * 0.62,
            fontWeight: '700',
            fontFamily: 'Onest_700Bold',
          }}
        >
          B
        </Text>
      </View>
      <Text
        style={{
          fontSize: compact ? 17 : 20,
          lineHeight: compact ? 22 : 26,
          fontWeight: '700',
          letterSpacing: -0.3,
          fontFamily: 'Onest_700Bold',
          color: theme.colors.textPrimary,
        }}
      >
        BUYWISE
      </Text>
    </View>
  );
}
