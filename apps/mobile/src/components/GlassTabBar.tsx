import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassContainer } from './GlassContainer';
import { Icon } from './Icon';
import { useTheme } from '../theme/ThemeProvider';
import { useShopStore } from '../stores/useShopStore';
import { TABS } from '../navigation/tabs';

/**
 * Floating Liquid Glass bottom navigation (4 tabs).
 * Receives React Navigation tab-bar props from Expo Router's <Tabs tabBar>.
 */
interface GlassTabBarProps {
  state: { routes: Array<{ name: string; key: string; params?: object }>; index: number };
  navigation?: {
    emit?: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented?: boolean };
    navigate?: (name: string, params?: object) => void;
  };
  emitter?: { emit: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented?: boolean } };
  navigateToTab?: (routeKey: string) => void;
  insets?: { bottom?: number };
}

export function GlassTabBar({ state, navigation, emitter, navigateToTab, insets: expoInsets }: GlassTabBarProps) {
  const router = useRouter();
  const theme = useTheme();
  const safeInsets = useSafeAreaInsets();
  const bottomInset = expoInsets?.bottom ?? safeInsets.bottom;
  const cartCount = useShopStore((s) => s.cart.reduce((sum, c) => sum + c.qty, 0));
  const focusedName = state.routes[state.index]?.name as string | undefined;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: theme.spacing.xl,
        paddingBottom: 10 + bottomInset,
      }}
    >
      <GlassContainer radius={theme.radii.xxl} style={{ height: 74 }}>
        <View style={{ flexDirection: 'row', height: 74, alignItems: 'center' }}>
          {TABS.map((tab) => {
            const focused = focusedName === tab.name;
            const color = focused ? theme.colors.accent : theme.colors.textSecondary;
            const route = state.routes.find((r) => r.name === tab.name);
            const onPress = () => {
              if (!route) return;
              // Expo Router SDK 58 supplies `emitter` + `navigateToTab`, not the
              // React Navigation `{ navigation }` pair used by older adapters.
              const emit = emitter?.emit ?? navigation?.emit;
              const event = emit?.({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (focused || event?.defaultPrevented) return;
              if (navigateToTab) {
                navigateToTab(route.key);
              } else if (navigation?.navigate) {
                navigation.navigate(route.name, route.params);
              } else {
                router.navigate(`/(tabs)/${route.name}` as never);
              }
            };
            return (
              <Pressable
                key={tab.name}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                accessibilityLabel={tab.title}
                onPress={onPress}
                style={({ pressed }) => ({
                  flex: 1,
                  height: 74,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View>
                  <Icon name={tab.icon} size={25} color={color} strokeWidth={focused ? 2.2 : 2} filled={focused && tab.icon === 'home'} />
                  {tab.name === 'cart' && cartCount > 0 ? (
                    <View
                      style={{
                        position: 'absolute',
                        top: -5,
                        right: -11,
                        minWidth: 18,
                        height: 18,
                        borderRadius: 9,
                        paddingHorizontal: 4,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: theme.colors.accent,
                      }}
                    >
                      <Text style={{ fontSize: 10, lineHeight: 12, fontWeight: '700', color: theme.colors.onAccent }}>
                        {cartCount > 99 ? '99+' : String(cartCount)}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text
                  style={[
                    theme.typography.tabLabel,
                    { color, marginTop: 3 },
                  ]}
                  numberOfLines={1}
                >
                  {tab.title}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </GlassContainer>
    </View>
  );
}
