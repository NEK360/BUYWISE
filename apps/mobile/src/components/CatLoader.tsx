import { useEffect } from 'react';
import { View, type ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Text as SvgText } from 'react-native-svg';
import Animated, { Easing, cancelAnimation, useAnimatedProps, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '../hooks/useAccessibility';

const AnimatedG = Animated.createAnimatedComponent(G);

export function CatLoader({ size = 220, style }: { size?: number; style?: ViewStyle }) {
  const reduceMotion = useReduceMotion();
  const paw = useSharedValue(0);
  const ballOzon = useSharedValue(0);
  const ballWb = useSharedValue(0);
  const ballYandex = useSharedValue(0);
  const ballAli = useSharedValue(0);

  useEffect(() => {
    const values = [paw, ballOzon, ballWb, ballYandex, ballAli];
    if (reduceMotion) {
      values.forEach((value) => { value.value = 0; });
      return;
    }
    // Every motion is a reversible, eased cycle: the first and last frames match,
    // so the loop never jumps or exposes a reset frame.
    paw.value = withRepeat(withTiming(-15, { duration: 520, easing: Easing.inOut(Easing.sin) }), -1, true);
    ballOzon.value = withRepeat(withTiming(10, { duration: 720, easing: Easing.inOut(Easing.sin) }), -1, true);
    ballWb.value = withDelay(170, withRepeat(withTiming(-9, { duration: 680, easing: Easing.inOut(Easing.sin) }), -1, true));
    ballYandex.value = withDelay(340, withRepeat(withTiming(9, { duration: 760, easing: Easing.inOut(Easing.sin) }), -1, true));
    ballAli.value = withDelay(510, withRepeat(withTiming(-10, { duration: 700, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => values.forEach((value) => cancelAnimation(value));
  }, [paw, ballOzon, ballWb, ballYandex, ballAli, reduceMotion]);

  const pawProps = useAnimatedProps(() => ({ rotation: paw.value }));
  const ozonProps = useAnimatedProps(() => ({ rotation: ballOzon.value }));
  const wbProps = useAnimatedProps(() => ({ rotation: ballWb.value }));
  const yandexProps = useAnimatedProps(() => ({ rotation: ballYandex.value }));
  const aliProps = useAnimatedProps(() => ({ rotation: ballAli.value }));

  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Загрузка" style={[{ width: size, height: size * 0.62, alignSelf: 'center' }, style]}>
      <Svg width="100%" height="100%" viewBox="0 0 560 350">
        <G>
          <Path d="M128 238c-42-10-66-48-50-81 9-18 25-27 44-29 6-51 49-83 105-76 47 6 79 42 79 87 28 9 44 31 39 59-7 37-48 61-104 61H165z" fill="#D9823B" stroke="#A95525" strokeWidth="7"/>
          <Path d="M112 149 108 73l69 45M230 116l42-73 26 94" fill="#D9823B" stroke="#A95525" strokeWidth="8" strokeLinejoin="round"/>
          <Path d="M124 90 132 131 166 119M249 65l-2 53 29-8" fill="#F4B58B"/>
          <Ellipse cx="184" cy="163" rx="68" ry="61" fill="#E99650" stroke="#A95525" strokeWidth="6"/>
          <Ellipse cx="162" cy="164" rx="10" ry="15" fill="#273D35"/><Ellipse cx="207" cy="164" rx="10" ry="15" fill="#273D35"/>
          <Circle cx="165" cy="160" r="3" fill="white"/><Circle cx="210" cy="160" r="3" fill="white"/>
          <Path d="m181 184 9 6 9-6-9-8z" fill="#9D5149"/><Path d="M190 190q-7 13-16 5m16-5q7 13 16 5" fill="none" stroke="#7B4137" strokeWidth="4"/>
        </G>
        <AnimatedG animatedProps={pawProps} originX={300} originY={225}>
          <Path d="M280 203q34 10 36 42" fill="none" stroke="#F2B17B" strokeWidth="24" strokeLinecap="round"/>
        </AnimatedG>
        <AnimatedG animatedProps={ozonProps} originX={354} originY={260}>
          <Circle cx="354" cy="260" r="42" fill="#1269D8"/>
          <Path d="M324 248q29-29 59 2t-1 35q-32 18-56-9" fill="none" stroke="#4A9AF5" strokeWidth="5"/>
          <SvgText x="354" y="267" fill="white" fontSize="19" fontWeight="700" textAnchor="middle">OZON</SvgText>
        </AnimatedG>
        <AnimatedG animatedProps={wbProps} originX={438} originY={290}>
          <Circle cx="438" cy="290" r="39" fill="#8E20B7"/>
          <Path d="M410 279q25-25 53 0t-3 31q-29 14-50-8" fill="none" stroke="#C46BE2" strokeWidth="5"/>
          <SvgText x="438" y="297" fill="white" fontSize="22" fontWeight="700" textAnchor="middle">WB</SvgText>
        </AnimatedG>
        <AnimatedG animatedProps={yandexProps} originX={286} originY={305}>
          <Circle cx="286" cy="305" r="39" fill="#E5B21C"/>
          <Path d="M258 296q25-25 53 0t-3 31q-29 14-50-8" fill="none" stroke="#F7D45B" strokeWidth="5"/>
          <SvgText x="286" y="302" fill="#302712" fontSize="10" fontWeight="700" textAnchor="middle">Яндекс</SvgText>
          <SvgText x="286" y="314" fill="#302712" fontSize="10" fontWeight="700" textAnchor="middle">Маркет</SvgText>
        </AnimatedG>
        <AnimatedG animatedProps={aliProps} originX={500} originY={242}>
          <Circle cx="500" cy="242" r="35" fill="#DF2E3C"/>
          <Path d="M477 232q23-21 45 0t-3 28" fill="none" stroke="#F57C82" strokeWidth="5"/>
          <SvgText x="500" y="248" fill="white" fontSize="13" fontWeight="700" textAnchor="middle">Ali</SvgText>
        </AnimatedG>
      </Svg>
    </View>
  );
}
