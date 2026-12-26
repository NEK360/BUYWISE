import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Clipboard from 'expo-clipboard';
import { useTheme } from '../../theme/ThemeProvider';
import { ScreenHeader } from '../../components/ScreenHeader';
import { SearchBar } from '../../components/SearchBar';
import { FilterChip } from '../../components/FilterChip';
import { Icon } from '../../components/Icon';
import { AddToCartButton } from '../../components/AddToCartButton';
import { GlassContainer } from '../../components/GlassContainer';
import { ModeSegment } from './ModeSegment';
import { useShopStore } from '../../stores/useShopStore';
import { useSearchStore } from '../../stores/useSearchStore';
import { getAvailableSources, optionsForSources, setAvailableSources, sourcesForKeys } from '../marketplaces/marketplaces';
import type { SearchMode } from '../../types/offer';
import { useReduceMotion } from '../../hooks/useAccessibility';
import { apiClient } from '../../api/client';

/** Sanity cap for the optional budget filter (client-side only; backend intent parses budgets from the query too). */
const MAX_BUDGET_RUB = 100_000_000;

function ScreenShell({
  title,
  subtitle,
  mode,
  children,
}: {
  title: string;
  subtitle?: string;
  mode: SearchMode;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: 120 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <ScreenHeader title={title} subtitle={subtitle} onBack={() => router.back()} />
      <View style={{ paddingHorizontal: theme.spacing.screen, marginTop: theme.spacing.md }}>
        <ModeSegment active={mode} />
      </View>
      {children}
    </ScrollView>
  );
}

function SectionLabel({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text style={[theme.typography.caption, { color: theme.colors.textSecondary, letterSpacing: 0.4, marginBottom: theme.spacing.sm }]}>
      {children.toUpperCase()}
    </Text>
  );
}

/** Multi-select chip row of marketplaces (shared by text/link/sku screens). */
function MarketplacePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const theme = useTheme();
  const [options, setOptions] = useState(() => optionsForSources(getAvailableSources()));
  const [inventoryError, setInventoryError] = useState('');
  useEffect(() => {
    let active = true;
    void apiClient.marketplaces().then(({ searchable }) => {
      setAvailableSources(searchable);
      if (active) { setOptions(optionsForSources(searchable)); setInventoryError(''); }
    }).catch(() => {
      if (active) setInventoryError('Не удалось получить текущий список источников API. Доступность магазинов не предполагается.');
    });
    return () => { active = false; };
  }, []);
  const selected = (key: string) => value.length === 0 || value.includes(key);
  const toggle = (key: string) => {
    const nowSelected = selected(key);
    if (nowSelected && value.length === 0) {
      if (options.length > 1) onChange(options.map((item) => item.key).filter((item) => item !== key));
      return;
    }
    if (nowSelected && value.length === 1) return;
    onChange(nowSelected ? value.filter((item) => item !== key) : [...value, key]);
  };
  return (
    <View>
      <SectionLabel>Источники из API</SectionLabel>
      {options.length ? <>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
          {options.map((option) => <FilterChip key={option.key} label={option.title} selected={selected(option.key)} onPress={() => toggle(option.key)} />)}
        </View>
        <View style={{ marginTop: theme.spacing.sm }}><FilterChip label="Все доступные" selected={value.length === 0} onPress={() => onChange([])} /></View>
      </> : <Text style={theme.typography.caption}>Список появится после ответа API.</Text>}
      <Text style={[theme.typography.caption, { marginTop: theme.spacing.sm }]}>
        {inventoryError || (value.length > 0 && !options.some((option) => value.includes(option.key))
          ? 'Сохранённые источники больше не входят в список API. Верните «Все доступные» или выберите текущие источники.'
          : value.length === 0 ? 'Поиск охватит все источники, которые API сообщает как доступные.' : `Выбрано источников: ${value.length}. Нельзя снять выбор с последнего.`)}
      </Text>
    </View>
  );
}

function BudgetField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const theme = useTheme();
  const { colors, typography, spacing, radii } = theme;
  const parsed = value.trim() ? Number(value.replace(/[^\d]/g, '')) : null;
  const error = parsed !== null && (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_BUDGET_RUB);
  return (
    <View>
      <SectionLabel>Бюджет, ₽ (необязательно)</SectionLabel>
      <TextInput
        value={value}
        onChangeText={(t) => onChange(t.replace(/[^\d]/g, ''))}
        placeholder="Например 20000"
        placeholderTextColor={colors.textSecondary}
        keyboardType="number-pad"
        style={[
          typography.bodyLg,
          {
            minHeight: 56,
            borderRadius: radii.md,
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: error ? colors.error : colors.border,
            paddingHorizontal: spacing.lg,
            color: colors.textPrimary,
          },
        ]}
        accessibilityLabel="Максимальный бюджет в рублях"
      />
      {error ? (
        <Text style={[typography.caption, { color: colors.error, marginTop: spacing.xs }]}>
          Укажите сумму от 1 до {MAX_BUDGET_RUB.toLocaleString('ru-RU')} ₽.
        </Text>
      ) : null}
    </View>
  );
}

function nowSettings() {
  const s = useShopStore.getState();
  return s.marketplaceKeys;
}

export function TextSearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [budget, setBudget] = useState('');
  const [marketplaces, setMarketplaces] = useState<string[]>(() => nowSettings());
  const history = useShopStore((s) => s.history);
  const [showRecent, setShowRecent] = useState(false);
  const valid = query.trim().length >= 2;
  const budgetValue = budget.trim() ? Number(budget.replace(/[^\d]/g, '')) : null;
  const budgetValid = budgetValue === null || (Number.isFinite(budgetValue) && budgetValue >= 1 && budgetValue <= MAX_BUDGET_RUB);

  const submit = (q: string) => {
    const trimmed = q.trim();
    if (trimmed.length < 2) return;
    useShopStore.getState().addHistory({ mode: 'text', label: trimmed, query: trimmed });
    useSearchStore.getState().start({
      mode: 'text',
      query: trimmed,
      sources: sourcesForKeys(marketplaces, getAvailableSources()),
      inStockOnly: true,
    });
    useSearchStore.getState().setFilters({
      maxPriceRub: budgetValid ? budgetValue : null,
    });
    router.push('/processing');
  };

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q.length >= 2
      ? [
          { title: `${query.trim()} купить`, hint: 'С уточнением покупки' },
          { title: query.trim(), hint: 'Точный запрос' },
          { title: `${query.trim()} цена`, hint: 'С акцентом на цену' },
        ]
      : [];
  }, [query]);

  return (
    <ScreenShell title="Поиск" subtitle="Текст, название или бренд — найдём предложения магазинов." mode="text">
      <View style={{ paddingHorizontal: theme.spacing.screen, marginTop: theme.spacing.lg, gap: theme.spacing.xl }}>
        <SearchBar value={query} onChangeText={setQuery} onSubmit={() => submit(query)} onFocus={() => setShowRecent(true)} onPhotoPress={() => router.push('/photo')} placeholder="Поиск" autoFocus testID="search-input" />
        {showRecent && !query.trim() && history.length > 0 ? <View style={{ gap: theme.spacing.xs }}><SectionLabel>Недавние поиски</SectionLabel>{history.slice(0, 8).map((item) => <Pressable key={item.id} accessibilityRole="button" onPress={() => { setShowRecent(false); if (item.mode === 'text' && item.query) submit(item.query); else router.push(item.mode === 'photo' ? '/photo' : item.mode === 'link' ? '/link' : '/sku'); }} style={{ minHeight: 42, flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}><Icon name="clock" size={15} color={theme.colors.textSecondary} /><Text style={[theme.typography.bodySm, { flex: 1 }]} numberOfLines={1}>{item.label}</Text></Pressable>)}</View> : null}
        {!valid && query.length > 0 ? (
          <Text style={[theme.typography.caption, { color: theme.colors.error }]}>Минимум 2 символа.</Text>
        ) : null}
        {suggestions.length ? (
          <View>
            <SectionLabel>Подсказки</SectionLabel>
            <View style={{ gap: theme.spacing.sm }}>
              {suggestions.map((s) => (
                <Pressable
                  key={s.title}
                  accessibilityRole="button"
                  accessibilityLabel={s.title}
                  onPress={() => submit(s.title)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: theme.spacing.md,
                    padding: theme.spacing.md,
                    borderRadius: theme.radii.md,
                    backgroundColor: theme.colors.surface,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Icon name="search" size={20} color={theme.colors.accent} />
                  <View style={{ flex: 1 }}>
                    <Text style={theme.typography.headline} numberOfLines={1}>
                      {s.title}
                    </Text>
                    <Text style={theme.typography.caption}>{s.hint}</Text>
                  </View>
                  <Icon name="chevronRight" size={18} color={theme.colors.textSecondary} />
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        <BudgetField value={budget} onChange={setBudget} />
        <MarketplacePicker value={marketplaces} onChange={setMarketplaces} />
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>Показываем только предложения с подтверждённым наличием.</Text>
        <AddToCartButton
          variant="primary"
          label={valid && budgetValid ? 'Найти' : 'Найти'}
          onPress={() => submit(query)}
        />
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary, textAlign: 'center' }]}>
          Цены и наличие уточняйте на странице товара в магазине.
        </Text>
      </View>
    </ScreenShell>
  );
}

interface PickedPhoto {
  uri: string;
  base64?: string;
  mimeType?: string;
}

export function PhotoSearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoAccess, setPhotoAccess] = useState<boolean | null>(null);
  const [photoAccessReason, setPhotoAccessReason] = useState<'free' | 'provider_not_configured' | 'unknown'>('unknown');
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    let active = true;
    void apiClient.featureAccess().then((snapshot) => {
      if (active) {
        setPhotoAccess(snapshot ? snapshot.features.photo_search.available === true : null);
        setPhotoAccessReason(snapshot?.features.photo_search.reason ?? 'unknown');
      }
    });
    return () => { active = false; };
  }, []);

  if (photoAccess !== true) {
    const { colors, typography, spacing, radii } = theme;
    return (
      <ScreenShell title="Поиск по фото" subtitle="Поиск товара по изображению" mode="photo">
        <View style={{ paddingHorizontal: spacing.screen, marginTop: spacing.xl, gap: spacing.lg }}>
          <GlassContainer radius={radii.xl} style={{ padding: spacing.xl, gap: spacing.md }}>
            <View style={{ width: 48, height: 48, borderRadius: radii.full, backgroundColor: colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="camera" size={24} color={colors.accent} />
            </View>
            <Text style={typography.title3}>{photoAccess === false ? 'Поиск по фото временно недоступен' : 'Не удалось проверить поиск по фото'}</Text>
            <Text style={typography.bodySm}>Поиск по фото — бесплатная функция BUYWISE. Она помогает распознать товар на снимке и сравнить предложения магазинов.</Text>
            <Text style={typography.caption}>
              {photoAccessReason === 'provider_not_configured'
                ? 'На сервере пока не настроен провайдер распознавания изображений. Как только он будет подключён, фото-поиск станет доступен без подписки.'
                : 'Не удалось подтвердить готовность сервиса распознавания изображений. Фото не будет отправлено; повторите попытку позже.'}
            </Text>
          </GlassContainer>
          <AddToCartButton variant="primary" label="Продолжить поиском по названию" onPress={() => router.replace('/search')} />
          <Text style={[typography.caption, { textAlign: 'center' }]}>Поиск по названию и ссылке остаётся бесплатным.</Text>
        </View>
      </ScreenShell>
    );
  }

  const pick = async (fromCamera: boolean) => {
    setError(null);
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setError(
          fromCamera
            ? 'Нет доступа к камере. Разрешите его в настройках приложения.'
            : 'Нет доступа к галерее. Разрешите его в настройках приложения.',
        );
        return;
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      const asset = result.canceled ? undefined : result.assets?.[0];
      if (asset?.uri) {
        // Downscale before upload: the server caps decoded size and the vision
        // provider only needs ~1280px. Falls back to the raw picker asset.
        try {
          const manipulated = await ImageManipulator.manipulateAsync(
            asset.uri,
            [{ resize: { width: 1280 } }],
            { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG, base64: true },
          );
          setPhoto({ uri: manipulated.uri, base64: manipulated.base64, mimeType: 'image/jpeg' });
        } catch {
          setPhoto({ uri: asset.uri, base64: asset.base64 ?? undefined, mimeType: asset.mimeType ?? undefined });
        }
      }
    } catch {
      setError('Не удалось открыть изображение. Попробуйте ещё раз.');
    }
  };

  const search = () => {
    if (!photo) return;
    useShopStore.getState().addHistory({ mode: 'photo', label: 'Поиск по фото' });
    useSearchStore.getState().start({
      mode: 'photo',
      photoUri: photo.uri,
      photoBase64: photo.base64,
      photoMimeType: photo.mimeType ?? 'image/jpeg',
      sources: sourcesForKeys(nowSettings(), getAvailableSources()),
    });
    router.push('/photo-processing');
  };

  return (
    <ScreenShell title="Поиск по фото" subtitle="Сфотографируйте товар или выберите снимок из галереи." mode="photo">
      <View style={{ paddingHorizontal: theme.spacing.screen, marginTop: theme.spacing.lg, gap: theme.spacing.xl }}>
        {photo ? (
          <View>
            <View
              style={{
                borderRadius: theme.radii.lg,
                overflow: 'hidden',
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Image source={{ uri: photo.uri }} style={{ width: '100%', aspectRatio: 4 / 3, backgroundColor: theme.colors.surfaceSecondary }} contentFit="cover" transition={reduceMotion ? 0 : 160} />
            </View>
            <View style={{ flexDirection: 'row', gap: theme.spacing.md, marginTop: theme.spacing.md }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Заменить фото"
                onPress={() => setPhoto(null)}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 52,
                  borderRadius: theme.radii.full,
                  backgroundColor: theme.colors.surface,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Text style={theme.typography.buttonMd}>Заменить</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Удалить фото"
                onPress={() => setPhoto(null)}
                style={({ pressed }) => ({
                  width: 52,
                  height: 52,
                  borderRadius: theme.radii.full,
                  backgroundColor: theme.colors.surface,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="trash" size={21} color={theme.colors.error} />
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={{ gap: theme.spacing.md }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Сфотографировать товар"
              onPress={() => void pick(true)}
              style={({ pressed }) => ({
                height: 150,
                borderRadius: theme.radii.lg,
                backgroundColor: theme.colors.surface,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: 'center',
                justifyContent: 'center',
                gap: theme.spacing.sm,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Icon name="camera" size={34} color={theme.colors.accent} />
              <Text style={theme.typography.title3}>Сделать фото</Text>
              <Text style={theme.typography.caption}>Откроется камера устройства</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Выбрать фото из галереи"
              onPress={() => void pick(false)}
              style={({ pressed }) => ({
                height: 150,
                borderRadius: theme.radii.lg,
                backgroundColor: theme.colors.surface,
                borderWidth: 1,
                borderColor: theme.colors.border,
                alignItems: 'center',
                justifyContent: 'center',
                gap: theme.spacing.sm,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Icon name="imageOff" size={34} color={theme.colors.accent} />
              <Text style={theme.typography.title3}>Выбрать фото</Text>
              <Text style={theme.typography.caption}>Откроется галерея устройства</Text>
            </Pressable>
          </View>
        )}
        {error ? <Text style={[theme.typography.caption, { color: theme.colors.error }]}>{error}</Text> : null}
        {photo ? <AddToCartButton variant="primary" label="Найти похожие" onPress={search} /> : null}
        <GlassContainer radius={theme.radii.lg} strong={false} style={{ padding: theme.spacing.lg }}>
          <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
            <Icon name="sparkles" size={22} color={theme.colors.accent} />
            <View style={{ flex: 1 }}>
              <Text style={theme.typography.headline}>Как проходит поиск по фото</Text>
              <Text style={[theme.typography.bodySm, { marginTop: 4 }]}>
                Сервер определит товар на снимке и сравнит его с витринами магазинов. Лучше всего работает снимок
                одного товара крупным планом при хорошем освещении.
              </Text>
            </View>
          </View>
        </GlassContainer>
      </View>
    </ScreenShell>
  );
}

function isHttpsUrl(text: string): boolean {
  try {
    const u = new URL(text.trim());
    return u.protocol === 'https:' && Boolean(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function LinkSearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [marketplaces, setMarketplaces] = useState<string[]>(() => nowSettings());
  const valid = isHttpsUrl(url);

  const submit = () => {
    if (!valid) return;
    useShopStore.getState().addHistory({ mode: 'link', label: 'Поиск по ссылке', url: url.trim() });
    useSearchStore.getState().start({ mode: 'link', url: url.trim(), sources: sourcesForKeys(marketplaces, getAvailableSources()) });
    router.push('/processing');
  };

  const [errorText, setErrorText] = useState<string | null>(null);
  const paste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text) setUrl(text.trim());
    } catch {
      setErrorText('Не удалось прочитать буфер обмена.');
    }
  };

  return (
    <ScreenShell title="Поиск по ссылке" subtitle="Вставьте ссылку на товар — откроется страница поиска." mode="link">
      <View style={{ paddingHorizontal: theme.spacing.screen, marginTop: theme.spacing.lg, gap: theme.spacing.xl }}>
        <View>
          <SectionLabel>Ссылка на товар (https)</SectionLabel>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="https://…"
            placeholderTextColor={theme.colors.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={[
              theme.typography.bodyLg,
              {
                minHeight: 56,
                borderRadius: theme.radii.md,
                backgroundColor: theme.colors.surface,
                borderWidth: 1,
                borderColor: url && !valid ? theme.colors.error : theme.colors.border,
                paddingHorizontal: theme.spacing.lg,
                color: theme.colors.textPrimary,
              },
            ]}
            accessibilityLabel="Ссылка на товар"
            returnKeyType="search"
            onSubmitEditing={submit}
          />
          {url && !valid ? (
            <Text style={[theme.typography.caption, { color: theme.colors.error, marginTop: theme.spacing.xs }]}>
              Нужна полная ссылка, начинающаяся с https://
            </Text>
          ) : null}
          {errorText ? <Text style={[theme.typography.caption, { color: theme.colors.error }]}>{errorText}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Вставить из буфера обмена"
          onPress={paste}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: theme.spacing.sm,
            alignSelf: 'flex-start',
            minHeight: 48,
            paddingHorizontal: theme.spacing.lg,
            borderRadius: theme.radii.full,
            backgroundColor: theme.colors.surfaceSecondary,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Icon name="link" size={18} color={theme.colors.accent} />
          <Text style={[theme.typography.buttonMd, { color: theme.colors.accent }]}>Вставить</Text>
        </Pressable>
        <MarketplacePicker value={marketplaces} onChange={setMarketplaces} />
        <AddToCartButton variant="primary" label="Найти товар" onPress={submit} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Открыть ссылку в браузере"
          disabled={!valid}
          onPress={() => void Linking.openURL(url.trim())}
          style={({ pressed }) => ({ opacity: valid ? (pressed ? 0.7 : 1) : 0.4, alignSelf: 'center' })}
        >
          <Text style={[theme.typography.buttonMd, { color: theme.colors.accent }]}>Открыть ссылку в браузере</Text>
        </Pressable>
      </View>
    </ScreenShell>
  );
}

export function SkuSearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [marketplaces, setMarketplaces] = useState<string[]>(() => nowSettings());
  const [storeHint, setStoreHint] = useState<string | null>(null);
  const [marketplaceOptions, setMarketplaceOptions] = useState(() => optionsForSources(getAvailableSources()));
  useEffect(() => {
    let active = true;
    void apiClient.marketplaces().then(({ searchable }) => {
      setAvailableSources(searchable);
      if (active) setMarketplaceOptions(optionsForSources(searchable));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const valid = code.trim().length >= 3;

  const submit = () => {
    if (!valid) return;
    useShopStore.getState().addHistory({ mode: 'sku', label: code.trim(), query: code.trim() });
    useSearchStore.getState().start({
      mode: 'sku',
      code: code.trim(),
      storeHint,
      sources: sourcesForKeys(marketplaces, getAvailableSources()),
      query: code.trim(),
    });
    router.push('/processing');
  };

  return (
    <ScreenShell title="Поиск по артикулу" subtitle="Номер товара из карточки магазина." mode="sku">
      <View style={{ paddingHorizontal: theme.spacing.screen, marginTop: theme.spacing.lg, gap: theme.spacing.xl }}>
        <View>
          <SectionLabel>Артикул</SectionLabel>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm }}>
            <TextInput
              value={code}
              onChangeText={setCode}
              placeholder="Например 123456789"
              placeholderTextColor={theme.colors.textSecondary}
              autoCapitalize="characters"
              autoCorrect={false}
              style={[
                theme.typography.bodyLg,
                {
                  flex: 1,
                  minHeight: 56,
                  borderRadius: theme.radii.md,
                  backgroundColor: theme.colors.surface,
                  borderWidth: 1,
                  borderColor: code && !valid ? theme.colors.error : theme.colors.border,
                  paddingHorizontal: theme.spacing.lg,
                  color: theme.colors.textPrimary,
                },
              ]}
              accessibilityLabel="Артикул товара"
              returnKeyType="search"
              onSubmitEditing={submit}
            />
            <View style={{ width: 56, height: 56, borderRadius: theme.radii.md, backgroundColor: theme.colors.surfaceSecondary, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="barcode" size={24} color={theme.colors.textSecondary} />
            </View>
          </View>
          {code && !valid ? (
            <Text style={[theme.typography.caption, { color: theme.colors.error, marginTop: theme.spacing.xs }]}>
              Минимум 3 символа.
            </Text>
          ) : null}
        </View>
        <View>
          <SectionLabel>Магазин (необязательно)</SectionLabel>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm }}>
            <FilterChip label="Не указано" selected={storeHint === null} onPress={() => setStoreHint(null)} />
            {marketplaceOptions.map((o) => (
              <FilterChip
                key={o.key}
                label={o.title}
                selected={storeHint === o.key}
                onPress={() => setStoreHint(storeHint === o.key ? null : o.key)}
              />
            ))}
          </View>
        </View>
        <MarketplacePicker value={marketplaces} onChange={setMarketplaces} />
        <AddToCartButton variant="primary" label="Найти по артикулу" onPress={submit} />
      </View>
    </ScreenShell>
  );
}
