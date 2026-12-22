// Lightweight native-module stubs so pure UI/logic tests run in Node without a device.
jest.mock('react-native-reanimated', () => {
  // Minimal hand-rolled mock: the upstream mock pulls in native Worklets
  // initializers that cannot load under jest-expo/CJS in this SDK combo.
  const React = require('react');
  const { View } = require('react-native');
  const AnimatedView = (props) =>
    React.createElement(View, { style: props.style, testID: props.testID, accessibilityLabel: props.accessibilityLabel }, props.children);
  const builder = {
    duration() { return builder; },
    delay() { return builder; },
    easing() { return builder; },
    withCallback() { return builder; },
    build() { return builder; },
  };
  const easingFn = (t) => t;
  const mock = {
    __esModule: true,
    View: AnimatedView,
    Text: AnimatedView,
    Image: AnimatedView,
    ScrollView: AnimatedView,
    FlatList: AnimatedView,
    createAnimatedComponent: (Cmp) => Cmp,
    FadeIn: builder,
    FadeInDown: builder,
    FadeInUp: builder,
    FadeOut: builder,
    FadeOutDown: builder,
    SlideInDown: builder,
    SlideInUp: builder,
    Easing: {
      bezier: () => easingFn,
      inOut: (f) => f,
      ease: easingFn,
      linear: easingFn,
      quad: easingFn,
      cubic: easingFn,
      sin: easingFn,
      circle: easingFn,
      exp: easingFn,
      back: easingFn,
      bounce: easingFn,
    },
    useSharedValue: (init) => {
      const ref = React.useRef(null);
      if (ref.current === null) ref.current = { value: init };
      return ref.current;
    },
    useDerivedValue: (cb) => ({ value: cb() }),
    useAnimatedStyle: (cb) => {
      try { return cb(); } catch { return {}; }
    },
    useAnimatedProps: (cb) => {
      try { return cb(); } catch { return {}; }
    },
    useAnimatedGestureHandler: () => ({}),
    useAnimatedScrollHandler: () => ({}),
    useAnimatedReaction: () => undefined,
    withTiming: (to) => to,
    withSpring: (to) => to,
    withRepeat: (anim) => anim,
    withSequence: (...anims) => anims[anims.length - 1],
    withDelay: (_delay, anim) => anim,
    withDecay: (to) => to,
    cancelAnimation: () => undefined,
    runOnJS: (fn) => (...args) => fn(...args),
    runOnUI: (fn) => (...args) => fn(...args),
    interpolate: () => 0,
    interpolateColor: () => '#000000',
    Extrapolation: { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' },
  };
  mock.default = mock;
  return mock;
});
jest.mock('expo-image', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Image = (props) => React.createElement(View, { testID: props.testID, accessibilityLabel: props.accessibilityLabel });
  return { Image, default: Image };
});

// In-memory AsyncStorage (package ships no jest mock in SDK 58).
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k) => (store.has(k) ? store.get(k) : null)),
      setItem: jest.fn(async (k, v) => {
        store.set(k, String(v));
      }),
      removeItem: jest.fn(async (k) => {
        store.delete(k);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
      __store: store,
    },
  };
});

// Native glass/blur are unavailable in the test environment: render plain views.
jest.mock('expo-glass-effect', () => {
  const React = require('react');
  const { View } = require('react-native');
  const GlassView = (props) =>
    React.createElement(View, { testID: props.testID, style: props.style, accessibilityLabel: props.accessibilityLabel }, props.children);
  const GlassContainer = (props) => React.createElement(View, { style: props.style }, props.children);
  return {
    GlassView,
    GlassContainer,
    isLiquidGlassAvailable: () => false,
    isGlassEffectAPIAvailable: () => false,
    default: GlassView,
  };
});
jest.mock('expo-blur', () => {
  const React = require('react');
  const { View } = require('react-native');
  const BlurView = (props) => React.createElement(View, { testID: props.testID, style: props.style }, props.children);
  return { BlurView, default: BlurView };
});

jest.mock('expo-clipboard', () => ({
  getStringAsync: jest.fn(async () => 'https://example.com/item/1'),
  setStringAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted', canAskAgain: true, expires: 'never' })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted', canAskAgain: true, expires: 'never' })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}));

jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(async (uri) => ({ uri, base64: 'ZmFrZS1waG90bw==', width: 1280, height: 960 })),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// Router stub: tests read calls via useRouter() and set params via globalThis.__BUYWISE_PARAMS__.
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  back: jest.fn(),
  navigate: jest.fn(),
  canGoBack: jest.fn(() => true),
  setParams: jest.fn(),
};
jest.mock('expo-router', () => {
  const React = require('react');
  const NullCmp = () => null;
  return {
    useRouter: () => mockRouter,
    useLocalSearchParams: () => globalThis.__BUYWISE_PARAMS__ ?? {},
    usePathname: () => '/',
    useSegments: () => [],
    Stack: Object.assign(NullCmp, { Screen: NullCmp }),
    Tabs: Object.assign(NullCmp, { Screen: NullCmp }),
    Link: (props) => React.createElement(NullCmp, null, props?.children),
  };
});

// lucide-react-native ships ESM ("type": "module") which CJS Jest cannot load;
// stub every icon as a text glyph carrying its source name for assertions.
jest.mock('lucide-react-native', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const cache = new Map();
  const make = (name) => {
    if (!cache.has(name)) {
      const Cmp = (props) =>
        React.createElement(
          Text,
          { testID: props?.testID ?? `lucide-${name}`, accessibilityLabel: props?.accessibilityLabel },
          name,
        );
      cache.set(name, Cmp);
    }
    return cache.get(name);
  };
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === '__esModule') return true;
        if (prop === 'default') return make('Icon');
        if (typeof prop === 'string') return make(prop);
        return undefined;
      },
      has() {
        return true;
      },
    },
  );
});
