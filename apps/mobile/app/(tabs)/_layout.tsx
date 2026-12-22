import { Tabs } from 'expo-router';
import { GlassTabBar } from '../../src/components/GlassTabBar';

export default function TabsLayout() {
  return (
    <Tabs
      // Liquid Glass floating bottom navigation (custom tab bar).
      tabBar={(props) => <GlassTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        // Keep tab screens mounted so scroll position/state survive switching.
        lazy: false,
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Главная' }} />
      <Tabs.Screen name="favorites" options={{ title: 'Избранное' }} />
      <Tabs.Screen name="cart" options={{ title: 'Корзина' }} />
      <Tabs.Screen name="profile" options={{ title: 'Профиль' }} />
    </Tabs>
  );
}
