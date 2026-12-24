import { useMemo, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useTheme } from '../theme/ThemeProvider';
import { useReduceTransparency } from '../hooks/useAccessibility';

interface GlassContainerProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  radius?: number;
  /** Near-opaque glass for panels that may sit over photos. */
  strong?: boolean;
  /** Forwarded to native Liquid Glass for press highlight behaviour. */
  interactive?: boolean;
  testID?: string;
}

/**
 * Liquid Glass surface with honest platform fallbacks:
 * - iOS 26+ (where the OS provides it): native GlassView.
 * - Otherwise expo-blur with tint, where hardware blur exists
 *   (iOS always; Android API 31+ for behind-view blur path we rely on).
 * - Reduce Transparency or no hardware blur: solid surface (same geometry).
 * Specular top highlight + translucent border + soft shadow are layered on top
 * in glass modes; the solid fallback keeps border/shadow/geometry identical.
 * Never used on product photos, card surfaces or price text (by design rules).
 */
export function GlassContainer({
  children,
  style,
  radius = 24,
  strong = false,
  interactive = false,
  testID,
}: GlassContainerProps) {
  const theme = useTheme();
  const { colors, radii, shadows } = theme;
  const reduceTransparency = useReduceTransparency();

  const liquidGlassAvailable = useMemo(() => {
    try {
      return isLiquidGlassAvailable();
    } catch {
      return false;
    }
  }, []);

  const hardwareBlur =
    Platform.OS === 'ios' ||
    (Platform.OS === 'android' && typeof Platform.Version === 'number' && Platform.Version >= 31);

  const useLiquid = liquidGlassAvailable && !reduceTransparency;
  const useBlur = !useLiquid && hardwareBlur && !reduceTransparency;

  const baseStyle: ViewStyle = {
    borderRadius: radius,
    borderWidth: 1,
    overflow: 'hidden',
  };

  const highlight = (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 1,
        left: Math.min(radius, 20),
        right: Math.min(radius, 20),
        height: 1.5,
        borderRadius: 1,
        backgroundColor: colors.glassHighlight,
      }}
    />
  );

  if (useLiquid) {
    return (
      <GlassView
        testID={testID}
        glassEffectStyle="regular"
        colorScheme={theme.scheme}
        tintColor={strong ? colors.surfaceGlassStrong : colors.surfaceGlass}
        isInteractive={interactive}
        style={[baseStyle, shadows.glass, { borderColor: colors.borderGlass }, style]}
      >
        {children}
        {highlight}
      </GlassView>
    );
  }

  if (useBlur) {
    return (
      <BlurView
        testID={testID}
        intensity={strong ? 72 : 46}
        tint={theme.scheme}
        style={[
          baseStyle,
          shadows.glass,
          {
            borderColor: colors.borderGlass,
            backgroundColor: strong ? colors.surfaceGlassStrong : colors.surfaceGlass,
          },
          style,
        ]}
      >
        {children}
        {highlight}
      </BlurView>
    );
  }

  return (
    <View
      testID={testID}
      style={[
        baseStyle,
        shadows.glass,
        {
          borderColor: colors.border,
          backgroundColor: strong ? colors.surfaceGlassStrong : colors.surface,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export const glassStyles = StyleSheet.create({
  pressed: { opacity: 0.85 },
});
