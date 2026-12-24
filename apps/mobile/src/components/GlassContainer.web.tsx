import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { useTheme } from '../theme/ThemeProvider';

interface GlassContainerProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
  strong?: boolean;
  interactive?: boolean;
  testID?: string;
}

/**
 * Expo Web-only equivalent of the native glass component. CSS backdrop-filter
 * is provided by expo-blur's supported web implementation; native iOS/Android
 * continue to resolve GlassContainer.tsx and retain their existing materials.
 */
export function GlassContainer({ children, style, radius = 24, strong = false, testID }: GlassContainerProps) {
  const theme = useTheme();
  const { colors, shadows } = theme;
  const blurStyle = useMemo(() => ({
    borderRadius: radius,
    overflow: 'hidden' as const,
    borderWidth: 1,
    borderColor: colors.borderGlass,
    backgroundColor: strong ? colors.surfaceGlassStrong : colors.surfaceGlass,
  }), [radius, colors.borderGlass, colors.surfaceGlass, colors.surfaceGlassStrong, strong]);

  return (
    <BlurView
      testID={testID}
      intensity={strong ? 72 : 46}
      tint={theme.scheme}
      style={[shadows.glass, blurStyle, style]}
    >
      {children}
      <View pointerEvents="none" style={styles.topHighlight} />
    </BlurView>
  );
}

const styles = StyleSheet.create({
  topHighlight: {
    position: 'absolute',
    top: 1,
    left: 20,
    right: 20,
    height: 1,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
});
