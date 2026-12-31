import { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../../ui/Icon';
import { Tap } from '../../ui/Tap';
import { haptics } from '../../ui/haptics';
import { TOUCH, useTheme } from '../../ui/theme';
import { itemActionSupport } from '../decode';
import { ActionButton, Card, Heading, type Block, type BlockProps } from './Blocks';

/** The section the server uses only when every question is one an insurer answers. */
export const isInsurerQuestions = (block: Block<'GROUPED_LIST'>) => block.id === 'coverage-review-questions' && block.sections.length === 1 && block.sections[0].id === 'insurer-questions' && block.sections[0].items.length > 0;

/** What is sent or copied: the questions, and nothing else from the answer. */
export const questionsText = (title: string, questions: string[]) => (questions.length === 1 ? questions[0] : [title, ...questions.map((q, i) => `${i + 1}. ${q}`)].join('\n'));

const send = (text: string) => { haptics.tap(); Share.share({ message: text }).catch(() => undefined); };

/** Questions to read out on a call: each is ticked as it is asked, copied by itself, and its answer added to the policy. */
export function InsurerQuestions({ block, ...props }: { block: Block<'GROUPED_LIST'> } & BlockProps) {
  const theme = useTheme();
  const [asked, setAsked] = useState<Record<string, boolean>>({});
  const items = block.sections[0].items;
  const done = items.filter(i => asked[i.id]).length;
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const share = { kind: 'ask' as const, request: { message: '' } };
  return (
    <Card theme={theme} label={block.title}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.muted }]}>
        {done ? `${done} of ${items.length} asked` : 'Have your policy number ready, and note who you spoke to. Tick each question as you ask it.'}
      </Text>
      {block.description ? <Text style={[styles.small, { color: theme.caution }]}>{block.description}</Text> : null}
      {items.map(item => {
        const on = !!asked[item.id];
        return (
          <View key={item.id} style={[styles.row, { borderColor: theme.border }]}>
            <Tap accessibilityRole="checkbox" accessibilityLabel={item.title} accessibilityState={{ checked: on }} onPress={() => { haptics.choose(); setAsked(a => ({ ...a, [item.id]: !on })); }} style={styles.question}>
              <View style={[styles.box, { borderColor: on ? theme.brand : theme.control, backgroundColor: on ? theme.brand : 'transparent' }]}>{on ? <Icon name="check" size={16} color={theme.brandText} /> : null}</View>
              <Text style={[styles.title, { color: on ? theme.muted : theme.text }]}>{item.title}</Text>
            </Tap>
            {item.description ? <Text style={[styles.small, styles.under, { color: theme.muted }]}>{item.description}</Text> : null}
            <View style={[styles.buttons, styles.under]}>
              {(item.actions ?? []).map(action => <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)} compact busy={props.busy} onAsk={props.onAsk} />)}
              <ActionButton label="Copy or send" support={share} compact quiet onAsk={() => send(questionsText(block.title, [item.title]))} />
            </View>
          </View>
        );
      })}
      {items.length > 1 ? <ActionButton label="Copy or send all" support={share} compact onAsk={() => send(questionsText(block.title, items.map(i => i.title)))} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 14, lineHeight: 19 },
  title: { flex: 1, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6, gap: 4 },
  question: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 12 },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  under: { marginLeft: 36 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
});
