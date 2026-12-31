import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { HowTo } from '../api/endpoints';
import { Icon } from '../ui/Icon';
import { useTheme } from '../ui/theme';

/** A routine task's written steps, closed until asked for, with where to stop always at the end. */
export function HowToSteps({ howTo }: { howTo: HowTo }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const small = [styles.small, { color: theme.muted }];
  const count = howTo.steps.length === 1 ? '1 thing to know' : howTo.steps.length + ' things to know';
  return (
    <View style={[styles.card, { backgroundColor: theme.subtle }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={'How to approach it, ' + count} accessibilityState={{ expanded: open }}
        onPress={() => setOpen(v => !v)} style={({ pressed }) => [styles.head, pressed && styles.pressed]}>
        <Icon name="document" size={20} color={theme.brand} />
        <View style={styles.grow}><Text style={[styles.title, { color: theme.text }]}>How to approach it</Text><Text style={small}>{count}</Text></View>
        <Icon name={open ? 'up' : 'down'} size={18} color={theme.muted} />
      </Pressable>
      {open ? (
        <View style={styles.steps}>
          {howTo.steps.map((step, i) => (
            <View key={step.label} accessible accessibilityLabel={`${i + 1} of ${howTo.steps.length}. ${step.label}. ${step.body}`} style={styles.step}>
              <View style={[styles.number, { backgroundColor: theme.tint }]}><Text maxFontSizeMultiplier={1.3} style={[styles.small, styles.bold, { color: theme.brand }]}>{i + 1}</Text></View>
              <View style={styles.grow}>
                <Text style={[styles.title, { color: theme.text }]}>{step.label}</Text>
                <Text style={[styles.body, { color: theme.text }]}>{step.body}</Text>
              </View>
            </View>
          ))}
          <View accessible style={styles.step}>
            <Icon name="alert" size={20} color={theme.caution} />
            <Text style={[styles.small, styles.grow, { color: theme.text }]}><Text style={styles.bold}>Know when to stop. </Text>{howTo.boundary}</Text>
          </View>
          <Text style={small}>General guidance, not written for your exact equipment. The maker’s instructions come first.</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, paddingHorizontal: 14 },
  head: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 56, paddingVertical: 8 },
  pressed: { opacity: 0.6 },
  grow: { flex: 1 },
  steps: { gap: 14, paddingBottom: 14 },
  step: { flexDirection: 'row', gap: 12 },
  number: { alignItems: 'center', borderRadius: 14, height: 28, justifyContent: 'center', width: 28 },
  title: { fontSize: 16, fontWeight: '600', lineHeight: 22 },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  bold: { fontWeight: '700' },
});
