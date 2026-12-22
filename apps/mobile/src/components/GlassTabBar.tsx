import { Pressable, Text, View } from 'react-native';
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
export function GlassTabBar({ state, navigation }: any) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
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
        paddingBottom: 10 + insets.bottom,
      }}
    >
      <GlassContainer radius={theme.radii.xxl} style={{ height: 74 }}>
        <View style={{ flexDirection: 'row', height: 74, alignItems: 'center' }}>
          {TABS.map((tab) => {
            const focused = focusedName === tab.name;
            const color = focused ? theme.colors.accent : theme.colors.textSecondary;
            const route = state.routes.find((r: any) => r.name === tab.name);
            const onPress = () => {
              if (!route) return;
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                navigation.navigate(route.name, route.params);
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
