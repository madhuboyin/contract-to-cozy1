import { useEffect, useRef, type ReactNode } from 'react';
import { Animated } from 'react-native';
import { useReducedMotion } from './motion';

/** Settles its content into place, one after another. Only for something that just arrived; never moves the layout. */
export function Reveal({ live, order, children }: { live: boolean; order: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const at = useRef(new Animated.Value(live ? 0 : 1)).current;
  useEffect(() => {
    if (!live) return;
    if (reduced) { at.setValue(1); return; }
    const move = Animated.timing(at, { toValue: 1, duration: 320, delay: Math.min(order, 5) * 80, useNativeDriver: true });
    move.start();
    return () => { move.stop(); at.setValue(1); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);
  return <Animated.View style={{ opacity: at, transform: [{ translateY: at.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>{children}</Animated.View>;
}
