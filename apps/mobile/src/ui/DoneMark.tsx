import { createContext, useContext, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';

const Stroke = Animated.createAnimatedComponent(Path);
const LENGTH = 24;

/** True inside an answer the person watched arrive or change, so an old receipt opened from history does not celebrate again. */
export const JustNowContext = createContext(false);

/** Something was finished: the tick draws itself in a circle that springs open. The words beside it say what. */
export function DoneMark({ size = 46 }: { size?: number }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const live = useContext(JustNowContext);
  const pop = useRef(new Animated.Value(live ? 0.5 : 1)).current;
  const draw = useRef(new Animated.Value(live ? LENGTH : 0)).current;
  useEffect(() => {
    if (!live) return;
    if (reduced) { pop.setValue(1); draw.setValue(0); return; }
    const move = Animated.parallel([
      Animated.spring(pop, { toValue: 1, useNativeDriver: true, damping: 9, stiffness: 190, mass: 0.7 }),
      Animated.timing(draw, { toValue: 0, duration: 360, delay: 160, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]);
    move.start();
    return () => { move.stop(); pop.setValue(1); draw.setValue(0); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced]);
  return (
    <Animated.View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.positive, transform: [{ scale: pop }] }]}>
      <Svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24" fill="none">
        <Stroke d="M5 12.5l4.5 4.5L19 7.5" stroke={theme.surface} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${LENGTH} ${LENGTH}`} strokeDashoffset={draw} />
      </Svg>
    </Animated.View>
  );
}

const styles = StyleSheet.create({ circle: { alignItems: 'center', justifyContent: 'center' } });
