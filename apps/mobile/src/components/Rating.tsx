import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon } from './Icon';

interface RatingProps {
  rating?: number | null;
  count?: number | null;
}

/** Star rating + review count; renders nothing when the source provided neither. */
export function Rating({ rating, count }: RatingProps) {
  const theme = useTheme();
  if (rating == null && count == null) return null;
  const label = [
    rating != null ? rating.toFixed(1).replace('.', ',') : null,
    count != null ? `${count} отзывов` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {rating != null ? <Icon name="star" size={14} color="#E8A33D" filled /> : null}
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
