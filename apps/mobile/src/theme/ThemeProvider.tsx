import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Animated, View, useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useShopStore } from '../stores/useShopStore';
import { useReduceMotion } from '../hooks/useAccessibility';
import { durationsFor } from '../animations/motion';
import { buildTheme, type ThemeTokens } from './tokens';

const ThemeContext = createContext<ThemeTokens | null>(null);

export function useTheme(): ThemeTokens {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}

/**
 * Provides design tokens for the effective scheme (light/dark/system).
 * Scheme changes crossfade only surface colors (DESIGN_SYSTEM section 12);
 * layout never animates. Reduce Motion makes the switch instant.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const mode = useShopStore((s) => s.themeMode);
  const systemScheme = useColorScheme();
  const reduceMotion = useReduceMotion();
  const scheme = mode === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : mode;
  const tokens = useMemo(() => buildTheme(scheme), [scheme]);

  const overlayOpacity = useRef(new Animated.Value(0)).current;
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    overlayOpacity.setValue(0.85);
    Animated.timing(overlayOpacity, {
      toValue: 0,
      duration: durationsFor(reduceMotion).theme,
      useNativeDriver: true,
    }).start();
  }, [scheme, overlayOpacity, reduceMotion]);

  return (
    <ThemeContext.Provider value={tokens}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <View style={{ flex: 1, backgroundColor: tokens.colors.background }}>
        {children}
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: tokens.colors.background,
            opacity: overlayOpacity,
          }}
        />
      </View>
    </ThemeContext.Provider>
  );
}
