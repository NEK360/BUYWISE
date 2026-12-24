import { useEffect } from 'react';
import {
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Easing } from 'react-native-reanimated';
import { easing, motion } from './motion';

/**
 * Shared entering animations (DESIGN_SYSTEM section 12).
 * Returns undefined under Reduce Motion so content is simply visible.
 */
export function cardEntering(index: number, reduceMotion: boolean) {
  if (reduceMotion) return undefined;
  return FadeInDown.duration(motion.base)
    .delay(Math.min(index, 6) * 40)
    .easing(Easing.bezier(easing.standard[0], easing.standard[1], easing.standard[2], easing.standard[3]));
}

/** Gentle skeleton pulse; static blocks when Reduce Motion is on. */
export function useSkeletonOpacity(reduceMotion: boolean) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduceMotion) {
      opacity.value = 0.75;
      return;
    }
    opacity.value = withRepeat(
      withTiming(0.55, { duration: motion.skeletonPeriod / 2, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => cancelAnimation(opacity);
  }, [opacity, reduceMotion]);
  return useAnimatedStyle(() => ({ opacity: opacity.value }));
}

/** One-shot heart pop (scale 1 -> 1.18 -> 1, 180 ms); no-op under Reduce Motion. */
export function usePopOnChange(value: boolean, reduceMotion: boolean) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (reduceMotion) {
      scale.value = 1;
      return;
    }
    scale.value = withSequence(
      withTiming(1.18, { duration: 90, easing: Easing.bezier(easing.standard[0], easing.standard[1], easing.standard[2], easing.standard[3]) }),
      withTiming(1, { duration: 120 }),
    );
  }, [value, opacityKey(value), reduceMotion, scale]);
  return useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
}

function opacityKey(v: boolean): number {
  return v ? 1 : 0;
}
