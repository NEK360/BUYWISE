import type { ComponentProps } from 'react';
import {
  ArrowUpRight,
  Ban,
  Barcode,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Crown,
  Heart,
  House,
  ImageOff,
  Info,
  Link,
  Laptop,
  MapPin,
  Minus,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shirt,
  Sofa,
  WashingMachine,
  Share,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Star,
  Store,
  Sun,
  Trash,
  User,
  X,
  type LucideIcon,
} from 'lucide-react-native';

const ICONS = {
  home: House,
  heart: Heart,
  bag: ShoppingBag,
  shoppingCart: ShoppingCart,
  search: Search,
  camera: Camera,
  link: Link,
  mapPin: MapPin,
  barcode: Barcode,
  user: User,
  star: Star,
  x: X,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  sliders: SlidersHorizontal,
  external: ArrowUpRight,
  minus: Minus,
  plus: Plus,
  trash: Trash,
  clock: Clock,
  cloudOff: CloudOff,
  refresh: RefreshCw,
  check: Check,
  sparkles: Sparkles,
  crown: Crown,
  sun: Sun,
  moon: Moon,
  monitor: Monitor,
  imageOff: ImageOff,
  store: Store,
  info: Info,
  ban: Ban,
  settings: Settings,
  laptop: Laptop,
  shirt: Shirt,
  sofa: Sofa,
  washingMachine: WashingMachine,
  share: Share,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size?: number;
  color: string;
  strokeWidth?: number;
  filled?: boolean;
}

/** Single icon set for the whole product: Lucide, stroke 2 (design system). */
export function Icon({ name, size = 24, color, strokeWidth = 2, filled = false }: IconProps) {
  const Cmp = ICONS[name];
  const props: ComponentProps<LucideIcon> = {
    size,
    color,
    strokeWidth,
    fill: filled ? color : 'none',
  };
  return <Cmp {...props} />;
}
