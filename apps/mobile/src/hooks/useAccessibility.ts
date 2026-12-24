import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Tracks iOS Reduce Motion / Android animator setting (DESIGN_SYSTEM section 12). */
export function useReduceMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => {
      if (mounted) setReduced(v);
    }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** Tracks Reduce Transparency: glass must degrade to solid surfaces (DESIGN_SYSTEM section 3). */
export function useReduceTransparency(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    const accessibility = AccessibilityInfo as typeof AccessibilityInfo & {
      isReduceTransparencyEnabled?: () => Promise<boolean>;
    };
    // React Native Web does not expose this native API; the web glass surface
    // follows CSS backdrop-filter support instead of throwing during mount.
    accessibility.isReduceTransparencyEnabled?.().then((v) => {
      if (mounted) setReduced(v);
    }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduced);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return reduced;
}
