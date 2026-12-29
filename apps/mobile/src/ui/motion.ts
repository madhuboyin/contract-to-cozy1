import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Follows the system Reduce Motion setting (iOS) / Remove animations (Android), live. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (active) setReduced(value); }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

/** Screen transitions: a plain cut when the person has asked for less motion. */
export function useStackAnimation(): 'none' | 'default' {
  return useReducedMotion() ? 'none' : 'default';
}
