import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

export function formatRub(value: number): string {
  const rounded = Math.round(value);
  const grouped = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded < 0 ? '-' : ''}${grouped} ₽`;
}

interface PriceLabelProps {
  value: number | null;
  size?: 'lg' | 'md' | 'sm';
  style?: StyleProp<TextStyle>;
}

/** Accent-colored price (DESIGN_SYSTEM section 6). Null price renders an em dash, never 0. */
export function PriceLabel({ value, size = 'md', style }: PriceLabelProps) {
  const theme = useTheme();
  const typo = size === 'lg' ? theme.typography.priceLg : size === 'sm' ? theme.typography.priceSm : theme.typography.priceMd;
  return (
    <Text style={[typo, style]} numberOfLines={1}>
      {value === null ? '—' : formatRub(value)}
    </Text>
  );
}
