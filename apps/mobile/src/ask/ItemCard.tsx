import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ItemCard as Card, ItemCardAsk } from '../api/endpoints';
import { ApiError } from '../api/errors';
import { DocumentDetailCard } from '../documents/DocumentViews';
import { api } from '../services';
import { Icon, iconTint, type IconName } from '../ui/Icon';
import { Bone, Skeleton } from '../ui/Skeleton';
import { toneColor, useTheme } from '../ui/theme';
import { Btn } from './Interactions';
import { fileWords } from './rowText';

export type ItemCardState =
  | { kind: 'loading' }
  | { kind: 'loaded'; card: Card }
  | { kind: 'gone' }
  /** This server does not have the card yet. */
  | { kind: 'absent' }
  | { kind: 'failed'; retry(): void };

/** The card of one recorded item, read when its sheet opens. `itemId` null reads nothing. */
export function useItemCard(propertyId: string | null, itemId: string | null): ItemCardState | null {
  const [state, setState] = useState<ItemCardState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!propertyId || !itemId) return;
    const request = new AbortController();
    setState({ kind: 'loading' });
    api.ask.itemCard(propertyId, itemId, request.signal).then(
      card => { if (!request.signal.aborted) setState({ kind: 'loaded', card }); },
      (error: unknown) => {
        if (request.signal.aborted) return;
        const missing = error instanceof ApiError && error.status === 404;
        setState(missing ? { kind: error.code === 'ITEM_NOT_FOUND' ? 'gone' : 'absent' } : { kind: 'failed', retry: () => setAttempt(n => n + 1) });
      },
    );
    return () => request.abort();
  }, [propertyId, itemId, attempt]);
  return propertyId && itemId ? state : null;
}

/** Facts a list row repeats once the card is showing them properly. */
const SAID_BY_CARD = /^(?:brand\/model not recorded|purchased? |past expected life|expected lifecycle date|\d+ documents?$|(?:no )?warranty linked|serial number not recorded)/i;
export const saidByCard = (card: Card, line: string) => {
  const known = [...card.about, ...card.facts.map(f => f.value), card.facts.filter(f => f.label === 'Brand' || f.label === 'Model').map(f => f.value).join(' ')];
  return SAID_BY_CARD.test(line) || known.some(value => value.toLowerCase() === line.trim().toLowerCase());
};
/** What the card itself asks, so a row's own button for the same thing is not shown twice. */
export const cardMessages = (card: Card) => new Set(Object.values(card.asks).flatMap(ask => (ask ? [ask.message] : [])));

/** The other states are already in the line under the name ("Ended Mar 4, 2019", "Starts …", "Its dates need a look"). */
const COVER = { ACTIVE: ['Covered', 'POSITIVE'], EXPIRING: ['Ending soon', 'CAUTION'] } as const;
const TASKS_SHOWN = 4;

function Section({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.section, { borderColor: theme.border }]}>
      <View style={styles.head}>
        <Icon name={icon} size={18} color={iconTint(theme, icon).fg} strokeWidth={2.2} />
        <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.muted }]}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

/** Everything the home record knows about one item. A part that could not be read says so; it never reads as "none". */
export function ItemCard({ state, propertyId, busy, onAsk }: { state: ItemCardState; propertyId: string; busy?: boolean; onAsk(ask: ItemCardAsk): void }) {
  const theme = useTheme();
  const [doc, setDoc] = useState<string | null>(null);
  if (state.kind === 'absent') return null;
  if (state.kind === 'loading') {
    return <Skeleton label="Loading this item"><Bone width="46%" height={12} /><Bone width="82%" /><Bone width="100%" height={8} /><Bone width="38%" height={12} /><Bone width="70%" /><Bone width="54%" height={12} /></Skeleton>;
  }
  const small = [styles.small, { color: theme.muted }];
  const body = [styles.body, { color: theme.text }];
  if (state.kind === 'gone') return <Text accessibilityLiveRegion="polite" style={body}>This item is no longer in your home record.</Text>;
  if (state.kind === 'failed') {
    return (
      <View style={styles.stack}>
        <Text accessibilityLiveRegion="polite" style={body}>We couldn’t load this item’s record.</Text>
        <Btn theme={theme} label="Try again" onPress={state.retry} />
      </View>
    );
  }
  const { card } = state;
  const button = (ask: ItemCardAsk | null, primary = false) => (ask ? <Btn theme={theme} label={ask.label} kind={primary ? 'primary' : undefined} disabled={busy} onPress={() => onAsk(ask)} /> : null);
  const unread = (what: string) => <Text style={small}>We couldn’t read {what} just now.</Text>;
  const rest = card.tasks ? card.tasks.tasks.length - TASKS_SHOWN : 0;
  return (
    <View style={styles.stack}>
      {card.recalls === null ? unread('recall notices') : card.recalls.length ? (
        <View style={[styles.alert, { borderColor: theme.critical }]}>
          <View style={styles.head}>
            <Icon name="alert" size={20} color={theme.critical} strokeWidth={2.2} />
            <Text accessibilityRole="header" style={[styles.body, styles.bold, styles.grow, { color: theme.critical }]}>{card.recalls.some(r => r.confirmed) ? 'Safety recall' : 'This may be part of a recall'}</Text>
          </View>
          {card.recalls.map(recall => (
            <View key={recall.id} accessible>
              <Text style={body}>{recall.title}</Text>
              {recall.hazard ? <Text style={small}>{recall.hazard}</Text> : null}
            </View>
          ))}
          {button(card.asks.recall, true)}
        </View>
      ) : null}

      {card.life || card.advice || card.asks.repairOrReplace ? (
        <Section icon="calendar" title="Age">
          {card.life ? (
            <>
              <Text style={[body, card.life.past && { color: theme.caution }]}>{card.life.text}</Text>
              {card.life.share !== null ? (
                <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.track, { backgroundColor: theme.subtle }]}>
                  <View style={[styles.fill, { width: `${Math.max(3, Math.round(card.life.share * 100))}%`, backgroundColor: card.life.share >= 0.8 ? theme.caution : theme.brand }]} />
                </View>
              ) : null}
            </>
          ) : <Text style={small}>Its purchase date isn’t recorded, so we can’t tell its age.</Text>}
          {card.advice ? (
            <View accessible>
              <Text style={[body, styles.bold]}>{card.advice.verdict}</Text>
              {card.advice.summary ? <Text style={body}>{card.advice.summary}</Text> : null}
              <Text style={small}>Worked out {card.advice.asOf}</Text>
            </View>
          ) : null}
          {button(card.asks.repairOrReplace)}
        </Section>
      ) : null}

      <Section icon="shield" title="Warranty">
        {card.warranties === null ? unread('its warranties') : card.warranties.map(warranty => (
          <View key={warranty.id} accessible style={styles.pair}>
            <View style={styles.grow}>
              <Text style={body}>{warranty.name}</Text>
              <Text style={small}>{warranty.timing}</Text>
            </View>
            {warranty.status === 'ACTIVE' || warranty.status === 'EXPIRING' ? <Text style={[styles.small, styles.bold, { color: toneColor(theme, COVER[warranty.status][1]) }]}>{COVER[warranty.status][0]}</Text> : null}
          </View>
        ))}
        {card.warranties?.length === 0 ? <Text style={small}>{card.coverNotNeeded ? 'You chose not to track cover for this.' : 'No warranty recorded.'}</Text> : null}
        {button(card.asks.warranty)}
      </Section>

      <Section icon="wrench" title="To do">
        {card.tasks === null ? unread('its tasks') : null}
        {card.tasks?.tasks.slice(0, TASKS_SHOWN).map(task => (
          <View key={task.id} accessible>
            <Text style={body}>{task.title}</Text>
            <Text style={[styles.small, { color: task.state === 'NO_DATE' ? theme.muted : toneColor(theme, task.state === 'OVERDUE' ? 'CRITICAL' : 'CAUTION') }]}>{task.timing}</Text>
          </View>
        ))}
        {rest > 0 ? <Text style={small}>And {rest} more.</Text> : null}
        {card.tasks && !card.tasks.tasks.length && !card.tasks.later ? <Text style={small}>No open tasks are linked to it.</Text> : null}
        {card.tasks?.later ? <Text style={small}>{card.tasks.later} more than a month away.</Text> : null}
      </Section>

      <Section icon="history" title="History">
        {card.history === null ? unread('its history') : null}
        {card.history?.items.map(event => (
          <View key={event.id} accessible>
            <Text style={body}>{event.title}</Text>
            <Text style={small}>{event.repair ? 'Repair · ' : ''}{event.date}</Text>
          </View>
        ))}
        {card.history?.more ? <Text style={small}>And {card.history.more} earlier.</Text> : null}
        {card.history?.items.length === 0 ? <Text style={small}>Nothing recorded yet.</Text> : null}
      </Section>

      <Section icon="document" title="Documents">
        {card.documents === null ? unread('its documents') : null}
        {card.documents?.map(document => (
          <View key={document.id}>
            <Pressable accessibilityRole="button" accessibilityLabel={document.title} accessibilityHint="Shows the current record and its file" accessibilityState={{ expanded: doc === document.id }}
              onPress={() => setDoc(open => (open === document.id ? null : document.id))} style={({ pressed }) => [styles.document, pressed && styles.pressed]}>
              <Text style={[body, styles.grow]}>{fileWords(document.title)}</Text>
              <Icon name={doc === document.id ? 'up' : 'down'} size={18} color={theme.muted} />
            </Pressable>
            {doc === document.id ? <DocumentDetailCard propertyId={propertyId} doc={document} onClose={() => setDoc(null)} /> : null}
          </View>
        ))}
        {card.documents?.length === 0 ? <Text style={small}>No manual, receipt or photo yet.</Text> : null}
        {button(card.asks.documents)}
      </Section>

      <Section icon="box" title="Details">
        {card.facts.map(fact => (
          <View key={fact.label} accessible style={styles.pair}>
            <Text style={[styles.small, styles.label, { color: theme.muted }]}>{fact.label}</Text>
            <Text selectable style={[body, styles.grow]}>{fact.value}</Text>
          </View>
        ))}
        {card.missing.length ? <Text style={small}>Not recorded yet: {card.missing.map((m, i) => (i ? m[0].toLowerCase() + m.slice(1) : m)).join(', ')}.</Text> : null}
        {button(card.asks.edit)}
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 16 },
  section: { gap: 10, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
  alert: { gap: 10, padding: 14, borderWidth: 1.5, borderRadius: 20 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pair: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  label: { width: '34%' },
  grow: { flex: 1 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  document: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.6 },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  bold: { fontWeight: '700' },
});
