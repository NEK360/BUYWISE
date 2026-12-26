import { useEffect } from 'react';
import { View, type ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Text as SvgText } from 'react-native-svg';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '../hooks/useAccessibility';

export function CatLoader({ size = 220, style }: { size?: number; style?: ViewStyle }) {
  const reduceMotion = useReduceMotion();
  const bob = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) { bob.value = 0; return; }
    bob.value = withRepeat(withTiming(-3, { duration: 600, easing: Easing.inOut(Easing.ease) }), -1, true);
    return () => cancelAnimation(bob);
  }, [bob, reduceMotion]);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ translateY: bob.value }] }));
  return <View accessibilityRole="progressbar" accessibilityLabel="Загрузка" style={[{ width: size, height: size * 0.62, alignSelf: 'center' }, style]}>
    <Animated.View style={[{ flex: 1 }, animatedStyle]}>
      <Svg width="100%" height="100%" viewBox="0 0 560 350">
        <G><Path d="M128 238c-42-10-66-48-50-81 9-18 25-27 44-29 6-51 49-83 105-76 47 6 79 42 79 87 28 9 44 31 39 59-7 37-48 61-104 61H165z" fill="#D9823B" stroke="#A95525" strokeWidth="7"/><Path d="M112 149 108 73l69 45M230 116l42-73 26 94" fill="#D9823B" stroke="#A95525" strokeWidth="8" strokeLinejoin="round"/><Path d="M124 90 132 131 166 119M249 65l-2 53 29-8" fill="#F4B58B"/><Ellipse cx="184" cy="163" rx="68" ry="61" fill="#E99650" stroke="#A95525" strokeWidth="6"/><Ellipse cx="162" cy="164" rx="10" ry="15" fill="#273D35"/><Ellipse cx="207" cy="164" rx="10" ry="15" fill="#273D35"/><Path d="m181 184 9 6 9-6-9-8z" fill="#9D5149"/><Path d="M190 190q-7 13-16 5m16-5q7 13 16 5" fill="none" stroke="#7B4137" strokeWidth="4"/><Path d="M280 203q34 10 36 42" fill="none" stroke="#F2B17B" strokeWidth="24" strokeLinecap="round"/></G>
        <G><Circle cx="354" cy="260" r="42" fill="#1269D8"/><SvgText x="354" y="267" fill="white" fontSize="19" fontWeight="700" textAnchor="middle">OZON</SvgText></G>
        <G><Circle cx="438" cy="290" r="39" fill="#8E20B7"/><SvgText x="438" y="297" fill="white" fontSize="22" fontWeight="700" textAnchor="middle">WB</SvgText></G>
        <G><Circle cx="286" cy="305" r="39" fill="#E5B21C"/><SvgText x="286" y="302" fill="#302712" fontSize="10" fontWeight="700" textAnchor="middle">Яндекс</SvgText><SvgText x="286" y="314" fill="#302712" fontSize="10" fontWeight="700" textAnchor="middle">Маркет</SvgText></G>
        <G><Circle cx="500" cy="242" r="35" fill="#DF2E3C"/><SvgText x="500" y="248" fill="white" fontSize="13" fontWeight="700" textAnchor="middle">Ali</SvgText></G>
      </Svg>
    </Animated.View>
  </View>;
}
