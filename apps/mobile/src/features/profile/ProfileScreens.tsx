import { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import type { ThemeMode } from '../../theme/tokens';
import { ScreenHeader } from '../../components/ScreenHeader';
import { ProductTile } from '../../components/ProductCard';
import { useSearchStore } from '../../stores/useSearchStore';
import { sourcesForKeys } from '../marketplaces/marketplaces';
import { Icon } from '../../components/Icon';
import { GlassContainer } from '../../components/GlassContainer';
import { AddToCartButton } from '../../components/AddToCartButton';
import { FilterChip } from '../../components/FilterChip';
import { useShopStore } from '../../stores/useShopStore';
import { getAvailableSources, optionsForSources, setAvailableSources } from '../marketplaces/marketplaces';
import { apiClient } from '../../api/client';
import type { IconName } from '../../components/Icon';

const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: IconName }[] = [
  { mode: 'light', label: 'Светлая', icon: 'sun' },
  { mode: 'dark', label: 'Тёмная', icon: 'moon' },
  { mode: 'system', label: 'Системная', icon: 'monitor' },
];

export function ProfileScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const profile = useShopStore((s) => s.profile);
  const themeMode = useShopStore((s) => s.themeMode);
  const favoritesCount = useShopStore((s) => s.favorites.length);
  const cartCount = useShopStore((s) => s.cart.reduce((n, c) => n + c.qty, 0));
  const historyCount = useShopStore((s) => s.history.length);
  const viewedOffers = useShopStore((s) => s.viewedOffers.slice(0, 64));
  const window = useWindowDimensions();
  const marketplaceKeys = useShopStore((s) => s.marketplaceKeys);
  const adultOnly = useShopStore((s) => s.adultOnly);
  const setAdultOnly = useShopStore((s) => s.setAdultOnly);
  const setThemeMode = useShopStore((s) => s.setThemeMode);
  const displayName = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() || 'Гость';
  const { colors, typography, spacing, radii } = theme;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: 130 }}
      >
        <ScreenHeader title="Профиль" subtitle="Локальный профиль без обязательной регистрации" />

        <View style={{ paddingHorizontal: spacing.screen, width: '100%', maxWidth: 960, alignSelf: 'center', gap: spacing.xl, marginTop: spacing.lg }}>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: spacing.md,
              padding: spacing.lg,
              borderRadius: radii.lg,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <View
              style={{
                width: 52,
                height: 52,
                borderRadius: radii.full,
                backgroundColor: colors.accent,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="user" size={26} color={colors.onAccent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={typography.title3} numberOfLines={1}>
                {displayName}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}><Icon name="mapPin" size={14} color={colors.textSecondary} /><Text style={typography.caption} numberOfLines={1}>{profile.city ? `${profile.city} · Россия` : 'Город не указан'}</Text></View>
              <Text style={typography.caption}>Гостевой режим · данные хранятся на устройстве</Text>
            </View>
          </View>

          <View style={{ gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={typography.title3}>Вы смотрели</Text><Text style={typography.caption}>{viewedOffers.length}/64</Text>
            </View>
            {viewedOffers.length ? <FlatList horizontal data={viewedOffers} keyExtractor={(item) => item.stableKey}
              showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.md }}
              renderItem={({ item, index }) => {
                const cardWidth = Math.max(164, Math.min(210, window.width * 0.48));
                return <View style={{ width: cardWidth }}>
                  <ProductTile offer={item} index={index} width={cardWidth}
                    onPressDetails={(offer) => router.push('/product/' + encodeURIComponent(offer.stableKey) as never)}
                    onSimilar={(offer) => {
                      useShopStore.getState().addHistory({ mode: 'text', label: offer.title, query: offer.title });
                      useSearchStore.getState().start({ mode: 'text', query: offer.title, sources: sourcesForKeys(marketplaceKeys) });
                      router.push('/processing');
                    }} />
                </View>;
              }} /> : <Text style={[typography.caption, { paddingVertical: spacing.md }]}>Открытые карточки товаров появятся здесь.</Text>}
          </View>
          <GlassContainer radius={radii.lg} style={{ padding: spacing.lg }}>
            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <Icon name="crown" size={22} color={colors.accent} />
              <View style={{ flex: 1 }}>
                <Text style={typography.headline}>Подписка на поиск по фото</Text>
                <Text style={[typography.bodySm, { marginTop: 4 }]}>Поиск по фото планируется по подписке. Покупка пока не подключена; поиск по названию и ссылке бесплатный.</Text>
              </View>
            </View>
          </GlassContainer>

          <ProfileRow
            icon="user"
            title="Личные данные"
            subtitle={displayName !== 'Гость' ? displayName : 'Имя и город (локально)'}
            onPress={() => router.push('/personal')}
          />
          <ProfileRow
            icon="store"
            title="Источники поиска"
            subtitle={marketplaceKeys.length ? marketplaceKeys.join(', ') : 'Все доступные источники'}
            onPress={() => router.push('/marketplaces')}
          />
          <ProfileRow icon="clock" title="История поиска" subtitle={`${historyCount} записей на этом устройстве`} onPress={() => router.push('/history')} />
          <ProfileRow icon="crown" title="Подписка на поиск по фото" subtitle="Покупка пока не подключена" onPress={() => router.push('/premium')} />

          <View>
            <Text style={[typography.headline, { marginBottom: spacing.sm }]}>Тема оформления</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {THEME_OPTIONS.map((o) => {
                const selected = themeMode === o.mode;
                return (
                  <Pressable
                    key={o.mode}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Тема: ${o.label}`}
                    onPress={() => setThemeMode(o.mode)}
                    style={({ pressed }) => ({
                      flexGrow: 1,
                      flexBasis: window.width < 430 ? '44%' : 0,
                      minWidth: window.width < 430 ? 128 : 0,
                      minHeight: 56,
                      borderRadius: radii.md,
                      backgroundColor: selected ? colors.accent : colors.surface,
                      borderWidth: 1,
                      borderColor: selected ? colors.accent : colors.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexDirection: 'row',
                      gap: 6,
                      opacity: pressed ? 0.85 : 1,
                    })}
                  >
                    <Icon name={o.icon} size={18} color={selected ? colors.onAccent : colors.textPrimary} />
                    <Text style={[typography.buttonMd, { color: selected ? colors.onAccent : colors.textPrimary }]}>{o.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={[typography.caption, { marginTop: spacing.sm }]}>
              Светлая и тёмная темы — одна дизайн-система с разными токенами. Системная следует настройке телефона.
            </Text>
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              padding: spacing.lg,
              borderRadius: radii.lg,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Icon name="ban" size={22} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Text style={typography.headline}>18+: только взрослые товары</Text>
              <Text style={typography.caption}>Локальная настройка фильтра; ассортимент определяет магазин.</Text>
            </View>
            <Switch value={adultOnly} onValueChange={(v) => setAdultOnly(v)} accessibilityLabel="Только взрослые товары" />
          </View>

          <ProfileRow icon="info" title="О приложении" subtitle="BUYWISE 0.1.0 · версия для разработки" onPress={() => router.push('/about')} />
        </View>
      </ScrollView>
    </View>
  );
}

function ProfileRow({
  icon,
  title,
  subtitle,
  onPress,
}: {
  icon: IconName;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { colors, typography, spacing, radii } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.lg,
        minHeight: 64,
        borderRadius: radii.lg,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: radii.full,
          backgroundColor: colors.surfaceSecondary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={icon} size={21} color={colors.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={typography.headline} numberOfLines={1}>
          {title}
        </Text>
        <Text style={typography.caption} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <Icon name="chevronRight" size={20} color={colors.textSecondary} />
    </Pressable>
  );
}

function LabeledInput({
  label,
  value,
  onChangeText,
  placeholder,
  testID,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  testID?: string;
}) {
  const theme = useTheme();
  const { colors, typography, spacing, radii } = theme;
  return (
    <View>
      <Text style={[typography.caption, { color: colors.textSecondary, marginBottom: spacing.sm }]}>
        {label.toUpperCase()}
      </Text>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        style={[
          typography.bodyLg,
          {
            minHeight: 56,
            borderRadius: radii.md,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            paddingHorizontal: spacing.lg,
            color: colors.textPrimary,
          },
        ]}
        accessibilityLabel={label}
      />
    </View>
  );
}

export function PersonalScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const profile = useShopStore((s) => s.profile);
  const setProfile = useShopStore((s) => s.setProfile);
  const [firstName, setFirstName] = useState(profile.firstName);
  const [lastName, setLastName] = useState(profile.lastName);
  const [city, setCity] = useState(profile.city);
  const [saved, setSaved] = useState(false);
  const { colors, typography, spacing } = theme;

  const save = () => {
    setProfile({ firstName: firstName.trim(), lastName: lastName.trim(), city: city.trim() || 'Изобильный' });
    setSaved(true);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="Личные данные" subtitle="Хранятся только на этом устройстве" onBack={() => router.back()} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.lg, paddingBottom: 60 }}>
        <View style={{ gap: spacing.lg }}>
          <LabeledInput label="Имя" value={firstName} onChangeText={setFirstName} placeholder="Например, Анна" testID="profile-first-name" />
          <LabeledInput label="Фамилия" value={lastName} onChangeText={setLastName} placeholder="Например, Соколова" testID="profile-last-name" />
          <LabeledInput label="Город" value={city} onChangeText={setCity} placeholder="Изобильный" testID="profile-city" />
          <Text style={typography.caption}>
            Город используется как локальная подсказка. Доставка проверяется на странице магазина — BUYWISE не обещает
            сроки без данных источника.
          </Text>
          {saved ? <Text style={[typography.bodySm, { color: colors.success }]}>Сохранено на этом устройстве.</Text> : null}
          <AddToCartButton variant="primary" label="Сохранить" onPress={save} />
        </View>
      </ScrollView>
    </View>
  );
}

export function MarketplacesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const selected = useShopStore((s) => s.marketplaceKeys);
  const setMarketplaces = useShopStore((s) => s.setMarketplaces);
  const { colors, typography, spacing } = theme;
  const [options, setOptions] = useState(() => optionsForSources(getAvailableSources()));
  const [inventoryError, setInventoryError] = useState('');
  useEffect(() => {
    let active = true;
    void apiClient.marketplaces().then(({ searchable }) => {
      setAvailableSources(searchable);
      if (active) { setOptions(optionsForSources(searchable)); setInventoryError(''); }
    }).catch(() => { if (active) setInventoryError('Не удалось получить список источников от API.'); });
    return () => { active = false; };
  }, []);

  const isSelected = (key: string) => selected.length === 0 || selected.includes(key);
  const toggle = (key: string) => {
    const currentlySelected = isSelected(key);
    if (currentlySelected && selected.length === 0) {
      if (options.length > 1) setMarketplaces(options.map((item) => item.key).filter((item) => item !== key));
      return;
    }
    if (currentlySelected && selected.length === 1) return;
    setMarketplaces(currentlySelected ? selected.filter((item) => item !== key) : [...selected, key]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="Источники" subtitle="Список загружается из текущего инвентаря API" onBack={() => router.back()} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.lg, paddingBottom: 60 }}>
        {inventoryError ? <Text style={[typography.caption, { color: colors.error }]}>{inventoryError} Доступность источников не предполагается.</Text> : null}
        {options.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {options.map((o) => <FilterChip key={o.key} label={o.title} selected={isSelected(o.key)} onPress={() => toggle(o.key)} />)}
        </View> : <Text style={typography.caption}>Нет подтверждённого searchable-инвентаря от API.</Text>}
        {options.length ? <View style={{ marginTop: spacing.md }}><FilterChip label="Все доступные" selected={selected.length === 0} onPress={() => setMarketplaces([])} /></View> : null}
        <Text style={[typography.bodySm, { marginTop: spacing.lg }]}>
          {selected.length === 0
            ? 'Поиск охватит все источники, которые API сообщает как доступные.'
            : selected.every((source) => !options.some((option) => option.key === source))
              ? 'Сохранённый список не совпадает с текущим инвентарём API. Выберите текущий источник или включите «Все доступные».'
              : `Выбрано источников: ${selected.length}. Нельзя отключить последний источник.`}
        </Text>
        <Text style={[typography.caption, { marginTop: spacing.sm }]}>
          Список ограничен магазинами, которые сервер реально опрашивает. Если сервер недоступен, поиск сообщит об этом
          честно, а не покажет выдуманные предложения.
        </Text>
        <View style={{ marginTop: spacing.xl }}>
          <AddToCartButton variant="primary" label="Готово" onPress={() => router.back()} />
        </View>
      </ScrollView>
    </View>
  );
}

export function HistoryScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const history = useShopStore((s) => s.history);
  const clearHistory = useShopStore((s) => s.clearHistory);
  const { colors, typography, spacing, radii } = theme;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader
          title="История поиска"
          subtitle={history.length ? 'Хранится только на этом устройстве' : undefined}
          onBack={() => router.back()}
          right={
            history.length ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Очистить историю" onPress={() => clearHistory()} hitSlop={8} style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="trash" size={21} color={colors.error} />
              </Pressable>
            ) : undefined
          }
        />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.lg, paddingBottom: 60 }}>
        {history.length === 0 ? (
          <Text style={[typography.bodySm, { color: colors.textSecondary, paddingVertical: spacing.xl, textAlign: 'center' }]}>
            История пуста. Выполните поиск — запросы появятся здесь.
          </Text>
        ) : (
          <View style={{ gap: spacing.sm }}>
            {history.map((h) => (
              <View
                key={h.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.md,
                  padding: spacing.lg,
                  borderRadius: radii.md,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <Icon name="clock" size={20} color={colors.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={typography.headline} numberOfLines={1}>
                    {h.label}
                  </Text>
                  <Text style={typography.caption} numberOfLines={1}>
                    {h.mode === 'text' ? 'Текст' : h.mode === 'photo' ? 'Фото' : h.mode === 'link' ? 'Ссылка' : 'Артикул'} ·{' '}
                    {new Date(h.createdAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

export function PremiumScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, typography, spacing, radii } = theme;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="Подписка BUYWISE" subtitle="Поиск по фото будет платной функцией" onBack={() => router.back()} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.lg, paddingBottom: 60 }}>
        <View
          style={{
            padding: spacing.xl,
            borderRadius: radii.xl,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.border,
            alignItems: 'center',
          }}
        >
          <View
            style={{
              width: 72,
              height: 72,
              borderRadius: radii.full,
              backgroundColor: colors.accent,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: spacing.lg,
            }}
          >
            <Icon name="crown" size={34} color={colors.onAccent} />
          </View>
          <Text style={[typography.title2, { textAlign: 'center' }]}>Поиск по фото — по подписке</Text>
          <Text style={[typography.bodySm, { textAlign: 'center', marginTop: spacing.sm }]}>
            Найдите товар по изображению, подберите точную или максимально похожую модель и сравните предложения, цены и характеристики разных магазинов.
          </Text>
        </View>

        <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
          <PremiumBenefit title="Фото → товар" text="Сервис распознаёт товар на снимке и ищет предложения магазинов." />
          <PremiumBenefit title="Точнее выбор" text="Можно сравнить точные и максимально похожие варианты, когда такие данные есть в ответах." />
          <PremiumBenefit title="Покупка ещё не подключена" text="Нет тарифа, цены, платёжной кнопки или активируемой подписки. Оплата появится только после подключения реального провайдера." />
        </View>

        <Text style={[typography.caption, { marginTop: spacing.xl, textAlign: 'center' }]}>
          Поиск по названию и ссылке остаётся бесплатным.
        </Text>
      </ScrollView>
    </View>
  );
}

function PremiumBenefit({ title, text }: { title: string; text: string }) {
  const theme = useTheme();
  const { colors, typography, spacing } = theme;
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md }}>
      <Icon name="check" size={22} color={colors.success} />
      <View style={{ flex: 1 }}>
        <Text style={typography.headline}>{title}</Text>
        <Text style={typography.bodySm}>{text}</Text>
      </View>
    </View>
  );
}

export function AboutScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, typography, spacing, radii } = theme;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingTop: insets.top + 8 }}>
        <ScreenHeader title="О приложении" onBack={() => router.back()} />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.screen, paddingTop: spacing.lg, paddingBottom: 60 }}>
        <View style={{ gap: spacing.md }}>
          <AboutRow label="Название" value="BUYWISE" />
          <AboutRow label="Версия" value="0.1.0 (MVP foundation)" />
          <AboutRow label="Что делает" value="Собирает предложения магазинов через BUYWISE API и ведёт на страницы товаров." />
          <AboutRow label="Что не делает" value="Не принимает оплату, не оформляет покупку за пользователя и не хранит пароли магазинов." />
          <AboutRow label="Данные" value="Избранное, корзина, история и настройки хранятся локально на устройстве." />
        </View>
        <View style={{ marginTop: spacing.xl, padding: spacing.lg, borderRadius: radii.lg, backgroundColor: colors.surfaceSecondary }}>
          <Text style={typography.caption}>
            BUYWISE — независимый сервис сравнения предложений. Названия магазинов принадлежат их владельцам и
            используются только для идентификации источника предложения.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function AboutRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  const { typography, spacing } = theme;
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md }}>
      <Text style={[typography.caption, { width: 110 }]}>{label.toUpperCase()}</Text>
      <Text style={[typography.bodySm, { flex: 1, color: theme.colors.textPrimary }]}>{value}</Text>
    </View>
  );
}
