import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';

export function AdBanner() {
  const { spacing, radii, typography } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel="Рекламный баннер BUYWISE, демонстрационное размещение"
      style={{
        minHeight: 132,
        width: '100%',
        overflow: 'hidden',
        borderRadius: radii.lg,
        padding: spacing.lg,
        backgroundColor: '#6037B8',
        justifyContent: 'space-between',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
        <Text style={{ color: '#FFFFFF', fontSize: 10, fontWeight: '800', letterSpacing: 1.2 }}>ПАРТНЁР BUYWISE</Text>
        <View style={{ borderRadius: radii.full, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: '#FFFFFF24' }}>
          <Text style={{ color: '#FFFFFF', fontSize: 9, fontWeight: '700' }}>РЕКЛАМА · ДЕМО</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing.md }}>
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={[typography.title3, { color: '#FFFFFF', fontSize: 21, lineHeight: 25 }]}>Находите выгодные предложения</Text>
          <Text style={{ color: '#E8DFFF', fontSize: 11 }}>Рекламное место для вашего бренда</Text>
        </View>
        <View style={{ width: 58, height: 58, borderRadius: 18, borderWidth: 1, borderColor: '#FFFFFF55', backgroundColor: '#FFFFFF20', alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '8deg' }] }}>
          <Text style={{ color: '#FFFFFF', fontWeight: '900', fontSize: 20 }}>AD</Text>
        </View>
      </View>
    </View>
  );
}
