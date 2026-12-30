import { useEffect } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../ui/Icon';
import { Reveal } from '../ui/Reveal';
import { Tap } from '../ui/Tap';
import { TOUCH, useTheme } from '../ui/theme';
import type { QuickState } from './quickAction';

const WORDS: Record<QuickState['kind'], { waiting: string; saved: string }> = {
  done: { waiting: 'Marked done', saved: 'Done' },
  snooze: { waiting: 'Snoozed for a week', saved: 'Snoozed for a week' },
};

/** Says what a tap just did, over the message bar, with the way back while there still is one. */
export function QuickToast({ state, onUndo, onChoose }: { state: QuickState; onUndo(): void; /** Snooze for some other time. */ onChoose(): void }) {
  const theme = useTheme();
  const words = WORDS[state.kind];
  const text = state.phase === 'lost' ? 'That wasn’t saved. Please try again.'
    : state.phase === 'saved' ? [words.saved, state.detail].filter(Boolean).join(' · ') : words.waiting;
  const waiting = state.phase === 'waiting';
  useEffect(() => { AccessibilityInfo.announceForAccessibility(waiting ? `${text}. Undo is available.` : text); }, [text, waiting]);
  const button = (label: string, onPress: () => void) => (
    <Tap accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.button, { opacity: pressed ? 0.6 : 1 }]}>
      <Text maxFontSizeMultiplier={1.5} style={[styles.buttonText, { color: theme.background }]}>{label}</Text>
    </Tap>
  );
  return (
    <Reveal key={state.key + state.kind} live order={0}>
      <View testID="quick-toast" style={[styles.toast, { backgroundColor: theme.text }]}>
        <Icon name={state.phase === 'lost' ? 'alert' : state.kind === 'done' ? 'check' : 'bell'} size={20} color={theme.background} />
        <Text maxFontSizeMultiplier={1.6} style={[styles.text, { color: theme.background }]}>{text}</Text>
        {waiting && state.kind === 'snooze' ? button('Other', onChoose) : null}
        {waiting ? button('Undo', onUndo) : null}
      </View>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  toast: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderRadius: 26, marginHorizontal: 14, marginBottom: 8, paddingLeft: 18, paddingRight: 8 },
  text: { flex: 1, fontSize: 16, lineHeight: 21, paddingVertical: 8 },
  button: { minHeight: TOUCH, minWidth: TOUCH, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '700', textDecorationLine: 'underline' },
});
