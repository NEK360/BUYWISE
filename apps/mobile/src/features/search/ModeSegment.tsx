import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '../../theme/ThemeProvider';
import type { SearchMode } from '../../types/offer';

const MODES: { mode: SearchMode; label: string; route: string }[] = [
  { mode: 'text', label: 'Текст', route: '/search' },
  { mode: 'photo', label: 'Фото', route: '/photo' },
  { mode: 'link', label: 'Ссылка', route: '/link' },
  { mode: 'sku', label: 'Артикул', route: '/sku' },
];

/** Mode switch shared by all four search entry screens. */
export function ModeSegment({ active }: { active: SearchMode }) {
  const theme = useTheme();
  const router = useRouter();
  const { colors, typography, radii, spacing } = theme;
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: colors.surfaceSecondary,
        borderRadius: radii.full,
        padding: 4,
        gap: 4,
      }}
    >
      {MODES.map((m) => {
        const selected = m.mode === active;
        return (
          <Pressable
            key={m.mode}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={`Поиск: ${m.label}`}
            onPress={() => {
              if (!selected) router.replace(m.route as never);
            }}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 44,
              borderRadius: radii.full,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: selected ? colors.surface : 'transparent',
              opacity: pressed ? 0.8 : 1,
              paddingHorizontal: spacing.xs,
            })}
          >
            <Text
              style={[
                typography.buttonMd,
                { color: selected ? colors.textPrimary : colors.textSecondary, fontSize: 15 },
              ]}
              numberOfLines={1}
            >
              {m.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
