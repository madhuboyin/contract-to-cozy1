import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../ui/Icon';
import { useReducedMotion } from '../ui/motion';
import { useTheme } from '../ui/theme';

/** The wait for an answer: the home mark breathing over the shape of what is coming. */
export function Thinking() {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) { pulse.setValue(1); return; }
    const step = (toValue: number) => Animated.timing(pulse, { toValue, duration: 750, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([step(0.4), step(1)]));
    loop.start();
    return () => loop.stop();
  }, [reduced, pulse]);
  return (
    <View style={styles.wait}>
      <View style={styles.head}>
        <Animated.View style={[styles.mark, { backgroundColor: theme.brand, opacity: pulse }]}><Icon name="home" size={19} color={theme.brandText} /></Animated.View>
        <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.muted }]}>Cozy is thinking…</Text>
      </View>
      <Animated.View style={[styles.lines, { opacity: pulse }]}>
        {(['74%', '100%', '88%'] as const).map((width, i) => <View key={width} style={{ width, height: i ? 13 : 24, borderRadius: 12, backgroundColor: theme.subtle }} />)}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wait: { gap: 16, paddingHorizontal: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 16, lineHeight: 22 },
  lines: { gap: 11 },
});
