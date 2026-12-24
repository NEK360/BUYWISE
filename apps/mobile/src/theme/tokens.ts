import type { TextStyle, ViewStyle } from 'react-native';

/**
 * BUYWISE design tokens — Variant A "Graphite Indigo" (owner-approved direction,
 * 2026-12-22; see docs/design/TOKEN_PROPOSAL.md). Dark theme is the primary
 * visual reference; light theme is its adaptation with identical geometry and
 * typography. These values are the single source of truth for the mobile app.
 */
export type ColorScheme = 'light' | 'dark';
export type ThemeMode = 'light' | 'dark' | 'system';

export const FONT = {
  regular: 'Onest_400Regular',
  medium: 'Onest_500Medium',
  semibold: 'Onest_600SemiBold',
  bold: 'Onest_700Bold',
} as const;

export interface ColorTokens {
  background: string;
  surface: string;
  surfaceSecondary: string;
  /** Glass fill: ~76% light / ~72% dark opacity, rendered over a blur material. */
  surfaceGlass: string;
  /** Near-opaque glass for panels over photos (98%). */
  surfaceGlassStrong: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  /** Translucent glass border. */
  borderGlass: string;
  /** Specular top-edge highlight on glass, as rgba(). */
  glassHighlight: string;
  accent: string;
  onAccent: string;
  success: string;
  warning: string;
  error: string;
  disabled: string;
}

export const lightColors: ColorTokens = {
  background: '#F5F5F7',
  surface: '#FFFFFF',
  surfaceSecondary: '#ECECF1',
  surfaceGlass: '#FFFFFFC2',
  surfaceGlassStrong: '#FFFFFFFA',
  textPrimary: '#17181D',
  textSecondary: '#6B6C75',
  border: '#D5D8DF',
  borderGlass: '#D5D8DFCC',
  glassHighlight: 'rgba(255,255,255,0.65)',
  accent: '#4338CA',
  onAccent: '#FFFFFF',
  success: '#177245',
  warning: '#B45309',
  error: '#B42318',
  disabled: '#8E939C',
};

export const darkColors: ColorTokens = {
  background: '#101114',
  surface: '#1A1C21',
  surfaceSecondary: '#22242A',
  surfaceGlass: '#1A1C21B8',
  surfaceGlassStrong: '#1A1C21FA',
  textPrimary: '#F5F5F7',
  textSecondary: '#A6ABB4',
  border: '#343842',
  borderGlass: 'rgba(255,255,255,0.16)',
  glassHighlight: 'rgba(255,255,255,0.22)',
  accent: '#8F93F8',
  onAccent: '#14151F',
  success: '#4CC38A',
  warning: '#F0B24A',
  error: '#FF8A80',
  disabled: '#777D88',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  screen: 20,
  xl: 24,
  xxl: 32,
} as const;

export const radii = {
  xs: 10,
  sm: 14,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 28,
  full: 999,
} as const;

export interface Typography {
  display: TextStyle;
  title1: TextStyle;
  title2: TextStyle;
  title3: TextStyle;
  headline: TextStyle;
  bodyLg: TextStyle;
  body: TextStyle;
  bodySm: TextStyle;
  cardTitle: TextStyle;
  priceLg: TextStyle;
  priceMd: TextStyle;
  priceSm: TextStyle;
  caption: TextStyle;
  captionMicro: TextStyle;
  buttonLg: TextStyle;
  buttonMd: TextStyle;
  chip: TextStyle;
  tabLabel: TextStyle;
}

export function buildTypography(colors: ColorTokens): Typography {
  const priceBase: TextStyle = {
    fontFamily: FONT.bold,
    color: colors.accent,
  };
  return {
    display: { fontFamily: FONT.bold, fontSize: 34, lineHeight: 40, letterSpacing: -0.68, color: colors.textPrimary },
    title1: { fontFamily: FONT.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.56, color: colors.textPrimary },
    title2: { fontFamily: FONT.bold, fontSize: 22, lineHeight: 28, color: colors.textPrimary },
    title3: { fontFamily: FONT.semibold, fontSize: 20, lineHeight: 26, color: colors.textPrimary },
    headline: { fontFamily: FONT.semibold, fontSize: 17, lineHeight: 24, color: colors.textPrimary },
    bodyLg: { fontFamily: FONT.regular, fontSize: 17, lineHeight: 26, color: colors.textPrimary },
    body: { fontFamily: FONT.regular, fontSize: 16, lineHeight: 24, color: colors.textPrimary },
    bodySm: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 21, color: colors.textPrimary },
    cardTitle: { fontFamily: FONT.semibold, fontSize: 15, lineHeight: 20, color: colors.textPrimary },
    priceLg: { ...priceBase, fontSize: 24, lineHeight: 30 },
    priceMd: { ...priceBase, fontSize: 19, lineHeight: 24 },
    priceSm: { ...priceBase, fontSize: 16, lineHeight: 22 },
    caption: { fontFamily: FONT.medium, fontSize: 13, lineHeight: 18, color: colors.textSecondary },
    captionMicro: { fontFamily: FONT.regular, fontSize: 12, lineHeight: 16, color: colors.textSecondary },
    buttonLg: { fontFamily: FONT.semibold, fontSize: 17, lineHeight: 24 },
    buttonMd: { fontFamily: FONT.semibold, fontSize: 16, lineHeight: 22 },
    chip: { fontFamily: FONT.semibold, fontSize: 14, lineHeight: 20 },
    tabLabel: { fontFamily: FONT.semibold, fontSize: 12, lineHeight: 16 },
  };
}

export interface ShadowTokens {
  card: ViewStyle;
  panel: ViewStyle;
  glass: ViewStyle;
}

export function buildShadows(scheme: ColorScheme): ShadowTokens {
  const dark = scheme === 'dark';
  return {
    card: {
      shadowColor: dark ? '#000000' : '#101828',
      shadowOpacity: dark ? 0.35 : 0.06,
      shadowRadius: dark ? 10 : 12,
      shadowOffset: { width: 0, height: 2 },
      elevation: dark ? 2 : 2,
    },
    panel: {
      shadowColor: dark ? '#000000' : '#101828',
      shadowOpacity: dark ? 0.45 : 0.12,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 8 },
      elevation: dark ? 8 : 6,
    },
    glass: {
      shadowColor: dark ? '#000000' : '#17181C',
      shadowOpacity: dark ? 0.45 : 0.1,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 8 },
      elevation: dark ? 10 : 6,
    },
  };
}

export interface ThemeTokens {
  scheme: ColorScheme;
  colors: ColorTokens;
  typography: Typography;
  spacing: typeof spacing;
  radii: typeof radii;
  shadows: ShadowTokens;
}

export function buildTheme(scheme: ColorScheme): ThemeTokens {
  const colors = scheme === 'dark' ? darkColors : lightColors;
  return {
    scheme,
    colors,
    typography: buildTypography(colors),
    spacing,
    radii,
    shadows: buildShadows(scheme),
  };
}
