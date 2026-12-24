import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon } from './Icon';

/** Small store-source label shown on cards (text label; brand logos are not copied). */
export function MarketplaceBadge({ source }: { source: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Icon name="store" size={14} color={theme.colors.accent} />
      <Text
        style={[theme.typography.caption, { color: theme.colors.accent, fontWeight: '600' }]}
        numberOfLines={1}
      >
        {source}
      </Text>
    </View>
  );
}
