import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { HouseholdPerson, InspectionFindingRecord, PurchaseTask } from '../api/endpoints';
import { ApiError } from '../api/errors';
import { api } from '../services';
import { DateField } from '../ui/DateField';
import { Bone, Skeleton } from '../ui/Skeleton';
import { useTheme } from '../ui/theme';
import type { GroupedListItem } from './decode';
import { Choice } from './FormRows';
import { Btn } from './Interactions';

type Read<T> = { kind: 'loading' } | { kind: 'loaded'; value: T } | { kind: 'gone' } | { kind: 'failed'; retry(): void };

/** Reads one record each time its sheet opens, so it is never old. `key` null reads nothing. */
function useRecord<T>(key: string | null, read: (signal: AbortSignal) => Promise<T | null>): Read<T> | null {
  const [state, setState] = useState<Read<T>>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    const request = new AbortController();
    setState({ kind: 'loading' });
    read(request.signal).then(
      value => { if (!request.signal.aborted) setState(value ? { kind: 'loaded', value } : { kind: 'gone' }); },
      (error: unknown) => {
        if (!request.signal.aborted) setState(error instanceof ApiError && error.status === 404 ? { kind: 'gone' } : { kind: 'failed', retry: () => setAttempt(n => n + 1) });
      },
    );
    return () => request.abort();
    // The key names everything the read depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  return key ? state : null;
}

const CODES: Record<string, string> = {
  NOW: 'Do now', FIRST_30_DAYS: 'First 30 days', DAYS_31_TO_90: 'Days 31 to 90', RECURRING_HOME: 'Regular upkeep', MOVE_IN: 'Moving in', CLOSING_PREP: 'Getting ready to close',
  OPEN: 'Needs a decision', ACCEPTED_AS_IS: 'Accepted as it is', PRE_CLOSE_NEGOTIATION: 'Negotiate with the seller', POST_CLOSE_ACTION: 'Do after closing', VERIFIED_FACT: 'Noted as a fact', HVAC: 'HVAC',
};
const said = (code: string) => CODES[code] ?? code[0] + code.slice(1).toLowerCase().replace(/_/g, ' ');
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const nameOf = (person: { firstName: string | null; lastName?: string | null } | null | undefined) => [person?.firstName, person?.lastName].filter(Boolean).join(' ');

function Facts({ facts }: { facts: Array<[string, string | null | undefined]> }) {
  const theme = useTheme();
  return (
    <View style={[styles.facts, { borderColor: theme.border }]}>
      {facts.filter((f): f is [string, string] => !!f[1]).map(([label, value]) => (
        <View key={label} accessible accessibilityLabel={`${label}: ${value}`} style={styles.fact}>
          <Text style={[styles.small, { color: theme.muted }]}>{label}</Text>
          <Text style={[styles.body, styles.value, { color: theme.text }]}>{value}</Text>
        </View>
      ))}
    </View>
  );
}
function Said({ title, text }: { title: string; text: string | null | undefined }) {
  const theme = useTheme();
  return text ? <View style={styles.tight}><Text style={[styles.small, styles.strong, { color: theme.muted }]}>{title}</Text><Text style={[styles.body, { color: theme.text }]}>{text}</Text></View> : null;
}
/** What is shown instead of a record that is not here. */
function NotHere({ state, what, gone }: { state: Exclude<Read<unknown>, { kind: 'loaded' }>; what: string; gone: string }) {
  const theme = useTheme();
  if (state.kind === 'loading') return <Skeleton label={`Loading this ${what}`}><Bone width="82%" /><Bone width="54%" height={12} /><Bone width="70%" /></Skeleton>;
  return (
    <View style={styles.stack}>
      <Text accessibilityLiveRegion="polite" style={[styles.body, { color: theme.text }]}>{state.kind === 'gone' ? gone : `We couldn’t load this ${what}. Nothing was changed.`}</Text>
      {state.kind === 'failed' ? <Btn theme={theme} label="Try again" onPress={state.retry} /> : null}
    </View>
  );
}

export const usePurchaseTask = (home: string | null, taskId: string | null) =>
  useRecord<PurchaseTask>(home && taskId ? `${home}:${taskId}` : null, signal => api.ask.purchaseTask(home!, taskId!, signal));

/** What a task allows now; the list it was opened from may be older. The server checks again. */
const canChange = (task: PurchaseTask) => ['PENDING', 'IN_PROGRESS', 'BLOCKED'].includes(task.status) && task.applicability !== 'NOT_APPLICABLE' && task.editable !== false;

/** The words the row's own button carries when it has nothing particular to ask. */
const PLAIN_UPDATE = 'Update this Buyer Plan task.';

/** One step of the purchase as it stands now, and what can be done about it. Every change is shown for a yes before it is saved. */
export function PurchaseTaskDetail({ state, home, item, disabled, ask }: {
  state: Read<PurchaseTask>; home: string; item: GroupedListItem; disabled?: boolean; ask(message: string, operationId: string): void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState<'date' | 'person' | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);
  const people = useRecord<HouseholdPerson[]>(open === 'person' ? home : null, signal => api.ask.householdPeople(home, signal));
  if (state.kind !== 'loaded') return <NotHere state={state} what="task" gone="This task is no longer in your purchase plan." />;
  const task = state.value;
  const complete = item.actions?.find(a => a.operationId === 'BUYER_TASK_COMPLETE');
  const notNeeded = item.actions?.find(a => a.id === 'buyer-task-not-needed');
  const update = item.actions?.find(a => a.operationId === 'BUYER_TASK_UPDATE' && a !== notNeeded);
  const may = canChange(task);
  const current = task.dueAt?.slice(0, 10) ?? '';
  const chosen = due ?? current;
  const assigned = nameOf(task.assignedTo) || (task.assignedToUserId ? 'Someone in your household' : 'No one yet');
  const addDays = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const quickDates = [
    { label: 'Tomorrow', value: addDays(1) },
    { label: 'In 3 days', value: addDays(3) },
    { label: 'Next week', value: addDays(7) },
  ];
  return (
    <View style={styles.stack}>
      <View style={styles.pillRow}>
        <View style={[styles.pill, { backgroundColor: task.status === 'BLOCKED' ? theme.caution + '20' : theme.subtle }]}>
          <Text style={[styles.pillText, { color: task.status === 'BLOCKED' ? theme.caution : theme.text }]}>{said(task.status)}</Text>
        </View>
        {task.blocking ? (
          <View style={[styles.pill, { backgroundColor: theme.caution + '20' }]}>
            <Text style={[styles.pillText, { color: theme.caution }]}>Blocks closing</Text>
          </View>
        ) : null}
      </View>
      {task.description ? <Text style={[styles.body, { color: theme.text }]}>{task.description}</Text> : null}
      {task.statusReason ? <Text style={[styles.body, { color: task.status === 'BLOCKED' ? theme.caution : theme.text }]}>{task.statusReason}</Text> : null}
      <Facts facts={[
        ['Status', said(task.status)], ['Due', task.dueAt ? day(task.dueAt) : 'No date yet'], ['Assigned to', assigned], ['When', task.phase ? said(task.phase) : null],
        ['Closing', task.blocking ? 'Has to be done before closing' : null], ['Estimated cost', task.estimatedCostCents == null ? null : dollars(task.estimatedCostCents)],
      ]} />
      <Said title="Why it matters" text={task.whyMatters} />
      <Said title="Done when" text={task.completionCriteria} />
      <Said title="Notes" text={task.notes} />
      {may && complete ? <Btn theme={theme} wide kind="primary" label="Mark complete" disabled={disabled} onPress={() => ask(complete.message, complete.operationId)} /> : null}
      {may && notNeeded ? <Btn theme={theme} wide label="Not needed" disabled={disabled} onPress={() => ask(notNeeded.message, notNeeded.operationId)} /> : null}
      {may && update ? (
        <>
          {update.message === PLAIN_UPDATE ? null : <Btn theme={theme} wide kind={complete ? 'secondary' : 'primary'} label="Review the change you asked for" disabled={disabled} onPress={() => ask(update.message, update.operationId)} />}
          <View style={styles.pair}>
            <Btn theme={theme} label="Change due date" disabled={disabled} onPress={() => setOpen(v => (v === 'date' ? null : 'date'))} />
            <Btn theme={theme} label="Assign to someone" disabled={disabled} onPress={() => setOpen(v => (v === 'person' ? null : 'person'))} />
          </View>
          {open === 'date' ? (
            <View style={styles.stack}>
              <View style={styles.pillRow}>
                {quickDates.map(q => {
                  const selected = chosen === q.value;
                  return (
                    <Pressable key={q.label} accessibilityRole="button" accessibilityLabel={`Set due date to ${q.label}`} accessibilityState={{ selected, disabled: !!disabled }} disabled={disabled}
                      onPress={() => setDue(q.value)} style={[styles.quickChip, { backgroundColor: selected ? theme.brand : theme.subtle }]}>
                      <Text style={[styles.pillText, { color: selected ? theme.brandText : theme.text }]}>{q.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <DateField label="New due date" value={chosen} onChange={setDue} disabled={disabled} />
              <Btn theme={theme} wide kind="primary" label="Review new date" disabled={disabled || !chosen || chosen === current} onPress={() => ask(`Reschedule this Buyer Plan task to ${chosen}`, update.operationId)} />
            </View>
          ) : null}
          {open === 'person' && people ? (people.kind !== 'loaded' ? <NotHere state={people} what="list of people" gone="No one else is in this household yet." /> : (
            <View style={styles.stack}>
              <View accessibilityRole="radiogroup" style={styles.choices}>
                {people.value.map(p => <Choice key={p.userId} theme={theme} label={p.displayName || nameOf(p.user) || p.user.email} selected={(person ?? task.assignedToUserId) === p.userId} disabled={disabled} onPress={() => setPerson(p.userId)} />)}
                {task.assignedToUserId ? <Choice theme={theme} label="No one" selected={person === 'none'} disabled={disabled} onPress={() => setPerson('none')} /> : null}
              </View>
              <Btn theme={theme} wide kind="primary" label="Review assignment" disabled={disabled || !person || person === task.assignedToUserId}
                onPress={() => {
                  const email = people.value.find(p => p.userId === person)?.user.email;
                  ask(person === 'none' || !email ? 'Unassign this Buyer Plan task' : `Assign this Buyer Plan task to ${email}`, update.operationId);
                }} />
            </View>
          )) : null}
          <Text style={[styles.small, { color: theme.muted }]}>Nothing changes until you confirm.</Text>
        </>
      ) : null}
      {!may && (complete || update) ? <Text style={[styles.small, { color: theme.muted }]}>This task can’t be changed right now.</Text> : null}
    </View>
  );
}

export type FindingRead = { finding: InspectionFindingRecord };
export const useFinding = (home: string | null, item: GroupedListItem | null) =>
  useRecord<FindingRead>(home && item?.parentId ? `${home}:${item.parentId}:${item.id}` : null, signal => api.ask.inspectionFinding(home!, item!.parentId!, item!.id, signal));

/** A button only for what this finding still allows: one dismissed or resolved since the list was made can't be again. */
export function findingAllows(actionId: string, finding: InspectionFindingRecord): boolean {
  if (actionId === 'finding-accept') return finding.status === 'OPEN' && finding.workDisposition !== 'ACCEPTED';
  return !['DISMISSED', 'RESOLVED'].includes(finding.status);
}

/** Everyone in the home sees what it is, how serious it is and what was decided; the inspector's words and the costs are the owner's. */
export function FindingDetail({ state }: { state: Read<FindingRead> }) {
  const theme = useTheme();
  if (state.kind !== 'loaded') return <NotHere state={state} what="finding" gone="This finding, or its report, is no longer in your records." />;
  const { finding } = state.value;
  const mine = finding.private === false;
  const { estimatedCostCentsLow: low, estimatedCostCentsHigh: high } = finding;
  const where = [said(finding.homeSystem), finding.subsystem, mine ? finding.location : null].filter(Boolean).join(', ');
  return (
    <View style={styles.stack}>
      {mine ? (
        <>
          <Said title="What the inspector found" text={finding.inspectorDescription} />
          <Said title="What they recommend" text={finding.inspectorRecommendation} />
          <Said title="In plain words" text={finding.aiInterpretation} />
        </>
      ) : null}
      <Facts facts={[
        ['Where', where], ['How serious', said(finding.severity)], ['Condition', finding.conditionRating ? said(finding.conditionRating) : null],
        ['Status', said(finding.status)], ['Decision', finding.workDisposition && finding.workDisposition !== 'PENDING_REVIEW' ? said(finding.workDisposition) : 'Not decided yet'],
        ['Estimated cost', !mine ? null : low && high && low !== high ? `${dollars(low)} to ${dollars(high)}` : low || high ? dollars((low || high)!) : null],
      ]} />
      {mine ? null : <Text style={[styles.small, { color: theme.muted }]}>The inspector’s note and cost estimates are only shown to the property owner.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  tight: { gap: 2 },
  choices: { gap: 8 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  facts: { gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 12 },
  fact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 16 },
  value: { flexShrink: 1, textAlign: 'right' },
  strong: { fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 20 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  quickChip: { borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7 },
  pillText: { fontSize: 13, fontWeight: '600' },
});
