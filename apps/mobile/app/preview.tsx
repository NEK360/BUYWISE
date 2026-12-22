import { useEffect, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { useTheme } from '../src/theme/ThemeProvider';

const PREVIEW_ENABLED = __DEV__ && process.env.EXPO_PUBLIC_BUYWISE_PREVIEW === '1';

/** Локальный запуск для проверки экранов; недоступен вне режима разработки. */
export default function LocalVisualPreviewRoute() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!PREVIEW_ENABLED) return;
    let active = true;
    void import('../src/dev-preview/seed').then(({ seedLocalVisualPreview }) => {
      if (!active) return;
      seedLocalVisualPreview();
      setSeeded(true);
    });
    return () => { active = false; };
  }, []);

  if (!PREVIEW_ENABLED) return <Redirect href="/" />;

  const destinations = [
    { label: 'Главная', route: '/' },
    { label: 'Результаты', route: '/results' },
    { label: 'Карточка товара', route: '/product/demo%7Cexact-a' },
    { label: 'Корзина', route: '/cart' },
    { label: 'Избранное', route: '/favorites' },
    { label: 'Профиль', route: '/profile' },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingTop: insets.top }}>
      <ScreenHeader title="Локальный просмотр интерфейса" subtitle="Только для разработки · не производственная версия" />
      <ScrollView contentContainerStyle={{ padding: theme.spacing.screen, paddingBottom: 40, gap: theme.spacing.md }}>
        <View style={{ padding: theme.spacing.lg, borderRadius: theme.radii.lg, backgroundColor: '#4B3420', borderWidth: 1, borderColor: '#D49A51' }}>
          <Text style={[theme.typography.headline, { color: '#FFE0A8' }]}>ДЕМО — вымышленные данные</Text>
          <Text style={[theme.typography.bodySm, { color: '#FFF1D6', marginTop: 4 }]}>Цены, рейтинги, продавцы и наличие ниже созданы исключительно для локального просмотра интерфейса. Ссылки на магазины и фото не подставлены.</Text>
        </View>
        <Text style={theme.typography.bodySm}>{seeded ? 'Демо-состояние загружено в локальное хранилище приложения.' : 'Подготавливаем изолированное демонстрационное состояние…'}</Text>
        {destinations.map((item) => (
          <Pressable
            key={item.route}
            accessibilityRole="button"
            accessibilityLabel={`Открыть экран: ${item.label}`}
            disabled={!seeded}
            onPress={() => router.push(item.route as never)}
            style={({ pressed }) => ({ minHeight: 54, paddingHorizontal: theme.spacing.lg, borderRadius: theme.radii.md, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, justifyContent: 'center', opacity: !seeded ? 0.5 : pressed ? 0.8 : 1 })}
          >
            <Text style={theme.typography.buttonMd}>{item.label}</Text>
          </Pressable>
        ))}
        <Text style={theme.typography.caption}>Чтобы снять экран фильтров: откройте «Результаты» → «Фильтры и сортировка». Чтобы проверить обе темы: перейдите в профиль и выберите тему.</Text>
      </ScrollView>
    </View>
  );
}
