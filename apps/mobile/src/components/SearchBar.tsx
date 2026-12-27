import { Pressable, Text, TextInput, View } from 'react-native';
import { GlassContainer } from './GlassContainer';
import { Icon } from './Icon';
import { useTheme } from '../theme/ThemeProvider';

interface SearchBarProps {
  value?: string;
  onChangeText?: (text: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** When set, the bar renders as a pressable display field (home entry point). */
  onPress?: () => void;
  onPhotoPress?: () => void;
  onFocus?: () => void;
  testID?: string;
}

/** Floating glass search panel (DESIGN_SYSTEM section 2/12). */
export function SearchBar({
  value = '',
  onChangeText,
  onSubmit,
  placeholder = 'Что ищете?',
  autoFocus = false,
  onPress,
  onPhotoPress,
  onFocus,
  testID,
}: SearchBarProps) {
  const theme = useTheme();
  const { colors, typography, spacing, radii } = theme;

  const inner = (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: 64, paddingLeft: spacing.lg, paddingRight: spacing.sm, gap: spacing.sm }}>
      <Icon name="search" size={22} color={colors.textSecondary} />
      {onPress ? (
        <Text style={[typography.bodyLg, { color: colors.textSecondary, flex: 1 }]} numberOfLines={1}>
          {placeholder}
        </Text>
      ) : (
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.textSecondary}
          style={[typography.bodyLg, { flex: 1, color: colors.textPrimary, paddingVertical: 0 }]}
          returnKeyType="search"
          onSubmitEditing={onSubmit}
          autoFocus={autoFocus}
          onFocus={onFocus}
          accessibilityLabel="Поисковый запрос"
        />
      )}
      {!onPress && value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Очистить"
          hitSlop={8}
          onPress={() => onChangeText?.('')}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="x" size={20} color={colors.textSecondary} />
        </Pressable>
      ) : null}
      {!onPress && onPhotoPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Найти товары по фото"
          onPress={onPhotoPress}
          hitSlop={6}
          style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="camera" size={20} color={colors.textSecondary} />
        </Pressable>
      ) : null}
      {!onPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Поиск по запросу"
          onPress={onSubmit}
          style={({ pressed }) => ({
            width: 44,
            height: 44,
            borderRadius: radii.full,
            backgroundColor: value.trim() ? colors.accent : colors.surfaceSecondary,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Icon name="search" size={20} color={value.trim() ? colors.onAccent : colors.textSecondary} />
        </Pressable>
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <GlassContainer radius={radii.full} interactive style={{ borderRadius: radii.full }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingHorizontal: spacing.md, gap: spacing.sm }}>
          <Pressable accessibilityRole="button" accessibilityLabel={placeholder} onPress={onPress} style={{ flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Icon name="search" size={22} color={colors.textSecondary} />
            <Text style={[typography.bodyLg, { color: colors.textSecondary, flex: 1 }]} numberOfLines={1}>{placeholder}</Text>
          </Pressable>
          {onPhotoPress ? <Pressable accessibilityRole="button" accessibilityLabel="Найти товары по фото" onPress={onPhotoPress} hitSlop={6} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Icon name="camera" size={21} color={colors.textSecondary} /></Pressable> : null}
        </View>
      </GlassContainer>
    );
  }
  return (
    <GlassContainer radius={radii.full} style={{ borderRadius: radii.full }}>
      {inner}
    </GlassContainer>
  );
}
