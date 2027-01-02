import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ItemCard as Card, ItemCardAsk, ItemCardDocument, ItemCardHistory } from '../api/endpoints';
import { ApiError } from '../api/errors';
import { DocumentDetail } from '../documents/DocumentViews';
import { api } from '../services';
import { Icon, iconTint, type IconName } from '../ui/Icon';
import { Bone, Skeleton } from '../ui/Skeleton';
import { NUMS, toneColor, useTheme } from '../ui/theme';
import { Btn } from './Interactions';
import { HowToSteps } from './HowToSteps';
import { fileWords } from './rowText';

export type ItemCardState =
  | { kind: 'loading' }
  | { kind: 'loaded'; card: Card }
  | { kind: 'gone' }
  /** This server does not have the card yet. */
  | { kind: 'absent' }
  | { kind: 'failed'; retry(): void };

/** False for the first version of the route, which sent only part of the tasks and history: the sheet stays as it was until the server is updated. */
const whole = (card: Card) => (!card.tasks || Array.isArray(card.tasks.all)) && (card.history?.items ?? []).every(event => event.documents !== undefined);

/** The card of one recorded item, read when its sheet opens. `itemId` null reads nothing. */
export function useItemCard(propertyId: string | null, itemId: string | null): ItemCardState | null {
  const [state, setState] = useState<ItemCardState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!propertyId || !itemId) return;
    const request = new AbortController();
    setState({ kind: 'loading' });
    api.ask.itemCard(propertyId, itemId, request.signal).then(
      card => { if (!request.signal.aborted) setState(whole(card) ? { kind: 'loaded', card } : { kind: 'absent' }); },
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
const EVENTS_SHOWN = 5;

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

/** The first few of a list, and the rest in place when asked for. `older`: there are more than these, and how to get them. */
function Shown<T>({ items, first, what, older, children }: { items: T[]; first: number; what: string; older?: ReactNode; children(item: T): ReactNode }) {
  const theme = useTheme();
  const [all, setAll] = useState(false);
  return (
    <>
      {(all ? items : items.slice(0, first)).map(children)}
      {all ? older : null}
      {items.length > first ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => setAll(v => !v)} style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
          <Text style={[styles.body, styles.bold, { color: theme.brand }]}>{all ? 'Show fewer' : older ? `Show the latest ${items.length} ${what}` : `Show all ${items.length} ${what}`}</Text>
        </Pressable>
      ) : null}
    </>
  );
}

/** One task or event; the rest of it opens under it. */
function Entry({ title, line, color, opens, children }: { title: string; line: string; color?: string; opens: boolean; children: ReactNode }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const words = (
    <View style={styles.grow}>
      <Text style={[styles.body, { color: theme.text }]}>{title}</Text>
      <Text style={[styles.small, { color: color ?? theme.muted }]}>{line}</Text>
    </View>
  );
  if (!opens) return <View accessible>{words}</View>;
  return (
    <View style={styles.entry}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${line}`} accessibilityState={{ expanded: open }} onPress={() => setOpen(v => !v)} style={({ pressed }) => [styles.document, pressed && styles.pressed]}>
        {words}<Icon name={open ? 'up' : 'down'} size={18} color={theme.muted} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

// File names are hints only. Keep every linked document available even after rejection.
export function manualHint(title: string, model?: string) {
  if (!/\b(manual|handbook|user guide|owner.?s guide|instructions)\b/i.test(title.replace(/[_-]/g, ' '))) return null;
  const key = model?.trim().toLowerCase();
  const mentions = key && key.length >= 3 && title.toLowerCase().split(/[^a-z0-9-]+/).includes(key);
  return mentions ? 'File name mentions ' + model + '. Check the model on the cover against the label.'
    : model ? 'Possible manual. Check the cover against model ' + model + '.' : 'Possible manual. Check the model on the appliance label first.';
}

/** Documents by name; the current record and its file open under the one chosen. */
function Documents({ propertyId, documents, discover, model }: { propertyId: string; documents: ItemCardDocument[]; discover?: boolean; model?: string }) {
  const theme = useTheme();
  const [doc, setDoc] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);
  return documents.map(document => (
    <View key={document.kind + document.id}>
      <Pressable accessibilityRole="button" accessibilityLabel={document.title} accessibilityHint="Shows the current record and its file" accessibilityState={{ expanded: doc === document.id }}
        onPress={() => setDoc(open => (open === document.id ? null : document.id))} style={({ pressed }) => [styles.document, pressed && styles.pressed]}>
        <Icon name="document" size={18} color={theme.muted} />
        <Text style={[styles.body, styles.grow, { color: theme.text }]}>{fileWords(document.title)}</Text>
        <Icon name={doc === document.id ? 'up' : 'down'} size={18} color={theme.muted} />
      </Pressable>
      {discover && !dismissed.includes(document.id) && manualHint(document.title, model) ? (
        <View style={styles.stack}>
          <Text style={[styles.small, { color: theme.muted }]}>{manualHint(document.title, model)}</Text>
          <Btn theme={theme} label="Dismiss manual suggestion" kind="quiet" onPress={() => setDismissed(ids => [...ids, document.id])} />
        </View>
      ) : null}
      {doc === document.id ? <View style={[styles.record, { backgroundColor: theme.subtle }]}><DocumentDetail propertyId={propertyId} doc={document} /></View> : null}
    </View>
  ));
}

/** What was done to it. The card comes with the latest entries; older ones are read a page at a time. */
function History({ propertyId, itemId, history }: { propertyId: string; itemId: string; history: ItemCardHistory }) {
  const theme = useTheme();
  const [read, setRead] = useState(history);
  const [step, setStep] = useState<'idle' | 'reading' | 'failed'>('idle');
  const small = [styles.small, { color: theme.muted }];
  const { next } = read;
  const older = async () => {
    setStep('reading');
    try {
      const page = await api.ask.itemHistory(propertyId, itemId, next!);
      setRead(before => ({ ...page, items: [...before.items, ...page.items] }));
      setStep('idle');
    } catch { setStep('failed'); }
  };
  if (!read.items.length) return <Text style={small}>Nothing recorded yet.</Text>;
  return (
    <Shown items={read.items} first={EVENTS_SHOWN} what="entries" older={read.more ? (
      <>
        <Text accessibilityLiveRegion="polite" style={small}>{step === 'failed' ? 'We couldn’t read the earlier entries.' : `And ${read.more} earlier.`}</Text>
        {next ? <View style={styles.asks}><Btn theme={theme} label={step === 'reading' ? 'Loading…' : step === 'failed' ? 'Try again' : 'Show earlier entries'} disabled={step === 'reading'} onPress={() => void older()} /></View> : null}
      </>
    ) : null}>{event => (
      <Entry key={event.id} title={event.title} line={[event.repair ? 'Repair' : null, event.date, event.cost, event.documents?.length ? (event.documents.length === 1 ? '1 document' : `${event.documents.length} documents`) : null].filter(Boolean).join(' · ')}
        opens={!!event.note || event.documents === null || event.documents.length > 0}>
        {event.note ? <Text style={[styles.body, { color: theme.text }]}>{event.note}</Text> : null}
        {event.documents === null ? <Text style={small}>We couldn’t read its documents just now.</Text> : <Documents propertyId={propertyId} documents={event.documents} />}
      </Entry>
    )}</Shown>
  );
}

/** Everything the home record knows about one item. A part that could not be read says so; it never reads as "none". */
export function ItemCard({ state, propertyId, busy, coverFirst, hideMissing, onAsk }: { state: ItemCardState; propertyId: string; busy?: boolean; /** Opened from a coverage review: its warranties lead, and the row's own button adds one. */ coverFirst?: boolean; /** Already listed in the summary directly above an inline card. */ hideMissing?: boolean; onAsk(ask: ItemCardAsk): void }) {
  const theme = useTheme();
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
  const installed = card.facts.find(f => f.label === 'Installed')?.value;
  const repair = card.history?.items.find(event => event.repair && event.cost);
  const coverage = card.warranties?.find(w => w.status === 'ACTIVE' || w.status === 'EXPIRING');
  // Advice on paying for a new one is for something near the end of its life, or repaired already; not for a new or undated item.
  const nearing = !!repair || !!card.advice || (!!card.life && (card.life.past || (card.life.share !== null && card.life.share >= 0.7)));
  const button = (ask: ItemCardAsk | null, primary = false) => (ask ? <Btn theme={theme} label={ask.label} kind={primary ? 'primary' : undefined} disabled={busy} onPress={() => onAsk(ask)} /> : null);
  const unread = (what: string) => <Text style={small}>We couldn’t read {what} just now.</Text>;
  const warranty = (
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
      {coverFirst ? null : button(card.asks.warranty)}
    </Section>
  );
  const lifePct = card.life?.share != null ? Math.min(100, Math.max(0, Math.round(card.life.share * 100))) : null;
  const statusPills: Array<{ label: string; fg: string; bg: string }> = [
    ...(coverage && (coverage.status === 'ACTIVE' || coverage.status === 'EXPIRING')
      ? [{ label: COVER[coverage.status][0], fg: toneColor(theme, COVER[coverage.status][1]), bg: toneColor(theme, COVER[coverage.status][1]) + '18' }]
      : card.warranties?.length === 0 && !card.coverNotNeeded ? [{ label: 'No warranty', fg: theme.muted, bg: theme.subtle }] : []),
    ...(card.recalls?.length ? [{ label: 'Safety recall', fg: theme.critical, bg: theme.critical + '18' }]
      : card.recalls !== null ? [{ label: 'No recalls', fg: theme.positive, bg: theme.positive + '18' }] : []),
    ...(card.life?.past
      ? [{ label: 'Past lifespan', fg: theme.critical, bg: theme.critical + '18' }]
      : lifePct !== null ? [{ label: `${lifePct}% of lifespan`, fg: lifePct >= 80 ? theme.caution : theme.brand, bg: (lifePct >= 80 ? theme.caution : theme.brand) + '18' }] : []),
  ];
  return (
    <View style={styles.stack}>
      {statusPills.length ? (
        <View style={styles.statusPills}>
          {statusPills.map(p => (
            <View key={p.label} style={[styles.statusPill, { backgroundColor: p.bg }]}>
              <Text style={[styles.statusPillText, NUMS, { color: p.fg }]}>{p.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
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

      {coverFirst ? warranty : null}

      <Section icon="box" title="Details">
        {card.facts.map(fact => (
          <View key={fact.label} accessible style={styles.pair}>
            <Text style={[styles.small, styles.label, { color: theme.muted }]}>{fact.label}</Text>
            <Text selectable style={[body, styles.grow]}>{fact.value}</Text>
          </View>
        ))}
        {!hideMissing && card.missing.length ? <Text style={small}>Not recorded yet: {card.missing.map((m, i) => (i ? m[0].toLowerCase() + m.slice(1) : m)).join(', ')}.</Text> : null}
        {button(card.asks.edit)}
      </Section>

      {card.life || card.advice || card.asks.repairOrReplace || card.asks.save ? (
        <Section icon="calendar" title="Age">
          {card.life ? (
            <>
              <View style={styles.lifeHead}>
                <Text style={[body, styles.grow, card.life.past && { color: theme.caution }]}>{card.life.text}</Text>
                {lifePct !== null ? <Text style={[styles.small, styles.bold, NUMS, { color: lifePct >= 80 ? theme.caution : theme.brand }]}>{lifePct}%</Text> : null}
              </View>
              {card.life.share !== null ? (
                <View accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.track, { backgroundColor: theme.subtle }]}>
                  <View style={[styles.fill, { width: `${Math.max(3, Math.round(card.life.share * 100))}%`, backgroundColor: card.life.share >= 0.8 ? theme.caution : theme.brand }]} />
                </View>
              ) : null}
            </>
          ) : <Text style={small}>{installed ? `Installed ${installed}. Add its purchase date to see its age.` : 'Its purchase date isn’t recorded, so we can’t tell its age.'}</Text>}
          {card.advice ? (
            <View accessible>
              <Text style={[body, styles.bold]}>{card.advice.verdict}</Text>
              {card.advice.summary ? <Text style={body}>{card.advice.summary}</Text> : null}
              <Text style={small}>Worked out {card.advice.asOf}</Text>
            </View>
          ) : null}
          {(card.asks.repairOrReplace || card.asks.save) && nearing ? (
            <View style={styles.stack}>
              <Text style={[body, styles.bold]}>Before you budget</Text>
              {repair ? <Text style={body}>Recorded repair · {repair.cost} · {repair.date}</Text> : null}
              <Text style={small}>{coverage ? 'Warranty on file · ' + coverage.timing + '. Check what it covers before paying for work.'
                : card.warranties === null ? 'Coverage could not be checked.' : 'No current coverage confirmed. Check your policy before budgeting.'}</Text>
              <Text style={small}>Compare a current repair quote with the replacement estimate. Savings per month depend on the target date and what you’ve already set aside.</Text>
            </View>
          ) : null}
          <View style={styles.asks}>{button(card.asks.repairOrReplace)}{button(card.asks.save ?? null)}</View>
        </Section>
      ) : null}

      {coverFirst ? null : warranty}

      <Section icon="wrench" title="To do">
        {card.tasks === null ? unread('its tasks') : null}
        {card.tasks ? <Shown items={card.tasks.all} first={TASKS_SHOWN} what="tasks">{task => (
          <Entry key={task.id} title={task.title} line={task.timing} opens
            color={task.state === 'OVERDUE' ? toneColor(theme, 'CRITICAL') : task.state === 'DUE_SOON' ? toneColor(theme, 'CAUTION') : theme.muted}>
            {task.howTo ? <HowToSteps howTo={task.howTo} /> : null}
            {button({ label: 'Ask how to approach this task', operationId: 'GROUNDED_GUIDANCE', entityType: 'MAINTENANCE_TASK', entityId: task.id,
              message: 'What should I know before doing “' + task.title + '” for my ' + card.name + '? Explain when to call a professional.' })}
            <View style={styles.asks}>{task.asks.map(ask => <View key={ask.label}>{button(ask)}</View>)}</View>
          </Entry>
        )}</Shown> : null}
        {card.tasks?.all.length === 0 ? <Text style={small}>No open tasks are linked to it.</Text> : null}
      </Section>

      <Section icon="history" title="History">
        {card.history === null ? unread('its history') : <History propertyId={propertyId} itemId={card.id} history={card.history} />}
      </Section>

      <Section icon="document" title="Documents">
        {card.documents === null ? unread('its documents') : null}
        {card.documents ? <Documents propertyId={propertyId} documents={card.documents} discover model={card.facts.find(f => f.label === 'Model')?.value} /> : null}
        {card.documents?.length === 0 ? <Text style={small}>No manual, receipt or photo yet.</Text> : null}
        {button(card.asks.documents && card.documents?.length === 0 && /^add or remove documents$/i.test(card.asks.documents.label)
          ? { ...card.asks.documents, label: 'Add documents' }
          : card.asks.documents)}
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  record: { borderRadius: 22, padding: 16, marginTop: 6 },
  stack: { gap: 16 },
  section: { gap: 10, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
  alert: { gap: 10, padding: 14, borderWidth: 1.5, borderRadius: 20 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pair: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  label: { width: '34%' },
  grow: { flex: 1 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  statusPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  statusPillText: { fontSize: 12, fontWeight: '700' },
  lifeHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  entry: { gap: 8 },
  asks: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  more: { minHeight: 44, justifyContent: 'center' },
  document: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.6 },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  bold: { fontWeight: '700' },
});
