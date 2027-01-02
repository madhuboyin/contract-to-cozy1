import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { FlatContext } from '../ui/flat';
import { Icon, iconFor, iconTint } from '../ui/Icon';
import { haptics } from '../ui/haptics';
import { Sheet, useSheet } from '../ui/Sheet';
import { Tap } from '../ui/Tap';
import { HEADING, TOUCH, useTheme } from '../ui/theme';
import { noteNames } from './answerLayout';
import { BlockView, type BlockProps } from './blocks/Blocks';
import type { FollowUp, SupportedBlock } from './decode';

/** Sources, assumptions and notes behind one row that names them. */
export function AboutAnswer({ notes, ...props }: { notes: SupportedBlock[] } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const names = noteNames(notes);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={['About this answer', names].filter(Boolean).join('. ')} accessibilityHint="Shows sources and notes" onPress={sheet.open}
        style={({ pressed }) => [styles.about, { borderColor: theme.border, opacity: pressed ? 0.6 : 1 }]}>
        <Icon name="info" size={20} color={theme.muted} />
        <View style={styles.words}>
          <Text style={[styles.label, { color: theme.text }]}>About this answer</Text>
          {names ? <Text numberOfLines={2} style={[styles.names, { color: theme.muted }]}>{names}</Text> : null}
        </View>
        <Icon name="next" size={18} color={theme.muted} />
      </Pressable>
      <Sheet sheet={sheet} label="About this answer">
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>About this answer</Text>
        <FlatContext.Provider value>{notes.map(note => <BlockView key={note.id} block={note} {...props} />)}</FlatContext.Provider>
      </Sheet>
    </>
  );
}

/** Hands the answer to the phone's share sheet, which also offers Copy. Also reached by holding the answer. */
export const shareAnswer = (text: string) => { haptics.tap(); Share.share({ message: text }).catch(() => undefined); };

export function ShareAnswer({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <Tap accessibilityRole="button" accessibilityLabel="Copy or share this answer" onPress={() => shareAnswer(text)} style={styles.share}>
      <Icon name="share" size={18} color={theme.muted} />
      <Text style={[styles.names, styles.shareText, { color: theme.muted }]}>Copy or share</Text>
    </Tap>
  );
}

/** What to ask next, as cards to swipe through (or a full-width row when there is only one). */
export function AskNext({ followUps, disabled, onAsk }: { followUps: FollowUp[]; disabled: boolean; onAsk: BlockProps['onAsk'] }) {
  const theme = useTheme();
  if (followUps.length === 1) {
    const followUp = followUps[0];
    const label = followUp.label.replace(/\b([a-z]+)\s+\1\b/gi, '$1');
    const icon = iconFor(label);
    const tint = iconTint(theme, icon);
    return (
      <View style={styles.next}>
        <Text accessibilityRole="header" style={[styles.label, { color: theme.muted }]}>Ask next</Text>
        <Tap accessibilityRole="button" accessibilityHint="Asks this" accessibilityState={{ disabled }} disabled={disabled} onPress={() => onAsk(followUp.request)}
          style={({ pressed }) => [styles.singleCard, { backgroundColor: tint.bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
          <Icon name={icon} size={22} color={tint.fg} />
          <Text style={[styles.cardText, styles.singleText, { color: tint.fg }]}>{label}</Text>
          <Icon name="next" size={18} color={tint.fg} />
        </Tap>
      </View>
    );
  }
  return (
    <View style={styles.next}>
      <Text accessibilityRole="header" style={[styles.label, { color: theme.muted }]}>Ask next</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.bleed} contentContainerStyle={styles.cards}>
        {followUps.map(followUp => {
          const label = followUp.label.replace(/\b([a-z]+)\s+\1\b/gi, '$1');
          const icon = iconFor(label);
          const tint = iconTint(theme, icon);
          return (
            <Tap key={followUp.key} accessibilityRole="button" accessibilityHint="Asks this" accessibilityState={{ disabled }} disabled={disabled} onPress={() => onAsk(followUp.request)}
              style={({ pressed }) => [styles.card, { backgroundColor: tint.bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
              <Icon name={icon} size={22} color={tint.fg} />
              <Text style={[styles.cardText, { color: tint.fg }]}>{label}</Text>
            </Tap>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  about: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH + 12, borderWidth: 1, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10 },
  words: { flex: 1, gap: 1 },
  label: { fontSize: 15, fontWeight: '600' },
  names: { fontSize: 13, lineHeight: 18 },
  share: { alignSelf: 'flex-start', minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
  shareText: { fontSize: 14, fontWeight: '600' },
  title: { ...HEADING, fontSize: 21, lineHeight: 28 },
  next: { gap: 10, paddingTop: 4 },
  bleed: { marginHorizontal: -16, flexGrow: 0 },
  cards: { gap: 10, paddingHorizontal: 16 },
  card: { width: 172, minHeight: 104, borderRadius: 26, padding: 15, gap: 12, justifyContent: 'space-between' },
  singleCard: { flexDirection: 'row', alignItems: 'center', minHeight: 56, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  singleText: { flex: 1 },
  cardText: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
});
