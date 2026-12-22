import type { IconName } from '../components/Icon';

/** Bottom navigation model (master document section 20): four tabs, search lives on Home. */
export interface TabConfig {
  name: string;
  title: string;
  icon: IconName;
}

export const TABS: TabConfig[] = [
  { name: 'index', title: 'Главная', icon: 'home' },
  { name: 'favorites', title: 'Избранное', icon: 'heart' },
  { name: 'cart', title: 'Корзина', icon: 'bag' },
  { name: 'profile', title: 'Профиль', icon: 'user' },
];
