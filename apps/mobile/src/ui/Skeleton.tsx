import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, StyleSheet, View, type DimensionValue } from 'react-native';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';

/** A slow breath for anything still on its way; still when the person has asked for less motion. */
export function usePulse() {
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) { pulse.setValue(1); return; }
    const step = (toValue: number) => Animated.timing(pulse, { toValue, duration: 750, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([step(0.4), step(1)]));
    loop.start();
    return () => loop.stop();
  }, [reduced, pulse]);
  return pulse;
}

/** The shape of what is loading, in its place, so nothing jumps when it arrives. `label` is what a screen reader hears. */
export function Skeleton({ label, children }: { label: string; children: ReactNode }) {
  return <Animated.View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[styles.stack, { opacity: usePulse() }]}>{children}</Animated.View>;
}

export function Bone({ width, height = 14, radius = height / 2 }: { width: DimensionValue; height?: number; radius?: number }) {
  return <View style={{ width, height, borderRadius: radius, backgroundColor: useTheme().subtle }} />;
}

/** Rows with a picture, a name and a line under it. */
export function BoneRows({ rows, size = 42 }: { rows: number; size?: number }) {
  return Array.from({ length: rows }, (_, i) => (
    <View key={i} style={styles.row}>
      <Bone width={size} height={size} radius={size * 0.31} />
      <View style={styles.words}><Bone width={(['72%', '54%', '64%'] as const)[i % 3]} height={15} /><Bone width={(['40%', '48%', '32%'] as const)[i % 3]} height={11} /></View>
    </View>
  ));
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  words: { flex: 1, gap: 8 },
});
