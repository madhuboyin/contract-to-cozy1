import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { api } from '../services';
import { DateField } from '../ui/DateField';
import { didNotLoad, LoadFailed } from '../ui/controls';
import { haptics } from '../ui/haptics';
import { Group, Row } from '../ui/List';
import { BoneRows, Skeleton } from '../ui/Skeleton';
import { HEADING, useTheme } from '../ui/theme';
import { carriedName, costLine, dollars, lostReply, moveWords, readScenario, SCENARIO_FIELDS, scenarioCost, scenarioLine, scenarioValues, type Comparison, type ConsideredHome, type Scenario, type ScenarioKey, type ScenarioValues } from './buyerHomes';
import { Choice, FormCard, FormRow, NAME_FITS, RowName, TextRow } from './FormRows';
import { Btn } from './Interactions';

/** One page of the considered-homes sheet. Every page is drawn by the one sheet, because iOS can drop a sheet that is replaced by another. */
export interface SheetPage { title: string; back: string; onBack(): void; body: ReactNode; footer: ReactNode }

const OFFLINE = 'You’re offline. Nothing was changed.';
const failure = (error: unknown) => (lostReply(error) ? 'We couldn’t confirm that was saved. It’s safe to try again.' : (error as Error).message);
const shortDay = (iso: string | null) => (iso && Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null);

/** Runs one change at a time, and says nothing to a page that has gone. */
function useWork(online: boolean) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const work = async (change: () => Promise<void>, failed: (error: unknown) => string | null | Promise<string | null> = failure) => {
    if (running.current) return;
    if (!online) return setProblem(OFFLINE);
    running.current = true; setBusy(true); setProblem(null);
    try { await change(); } catch (error) {
      const said = await failed(error);
      if (alive.current) setProblem(said);
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };
  return { busy, problem, setProblem, work };
}
const Problem = ({ text }: { text: string | null }) => { const theme = useTheme(); return text ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{text}</Text> : null; };

/** What one home would cost with a different offer or loan. The figures are the server's, from the person's own numbers. */
export function useScenarios({ home, open, online, onBack }: { home: ConsideredHome | null; open: boolean; online: boolean; onBack(): void }): SheetPage {
  const theme = useTheme();
  const { busy, problem, setProblem, work } = useWork(online);
  const list = useQuery({ queryKey: ['considered-scenarios', home?.id], queryFn: ({ signal }) => api.ask.scenarios(home!.id, signal), enabled: open && !!home, staleTime: 0, retry: false });
  /** undefined: the list; null: a new one. */
  const [editing, setEditing] = useState<Scenario | null | undefined>(undefined);
  const [values, setValues] = useState<ScenarioValues>(scenarioValues(null));
  const [attempted, setAttempted] = useState(false);
  const [blurred, setBlurred] = useState<Partial<Record<ScenarioKey, boolean>>>({});
  const start = (s: Scenario | null) => { setEditing(s); setValues(scenarioValues(s)); setAttempted(false); setBlurred({}); setProblem(null); };
  const done = async () => { haptics.done(); await list.refetch(); setEditing(undefined); };
  const read = readScenario(values, editing ?? null);

  if (editing !== undefined && home) {
    const original = scenarioValues(editing);
    const touched = (Object.keys(original) as Array<keyof ScenarioValues>).some(key => original[key] !== values[key].trim());
    const save = () => { setAttempted(true); if (!Object.keys(read.problems).length) void work(async () => { await api.ask.saveScenario(home.id, editing?.id ?? null, read.body); await done(); }, async error => {
      if (!lostReply(error) || editing) return failure(error);
      // A new one may have been saved even though the reply was lost: look before it can be added twice.
      const had = new Set((list.data?.scenarios ?? []).map(s => s.id));
      const now = await list.refetch();
      if (now.data && !now.isError && now.data.scenarios.some(s => !had.has(s.id) && s.label === read.body.label)) { setEditing(undefined); return null; }
      return 'We couldn’t confirm that was saved. Check the list before adding it again.';
    }); };
    const field = (key: keyof ScenarioValues, label: string, more: { first?: boolean; amount?: boolean; number?: boolean; note?: string } = {}) => (
      <TextRow key={key} first={!!more.first} theme={theme} short={label.length <= NAME_FITS} label={label} name={<RowName theme={theme} label={label} />} value={values[key]} disabled={busy} amount={more.amount} note={more.note}
        problem={(attempted || blurred[key]) ? read.problems[key] : null} keyboard={more.number ? 'decimal-pad' : 'default'} multiline={key === 'notes'} maxLength={key === 'notes' ? 2000 : 120} placeholder="Optional"
        onLeave={() => setBlurred(b => ({ ...b, [key]: true }))} onChange={text => setValues(v => ({ ...v, [key]: text }))} />
    );
    const live = scenarioCost(home, read.body.inputs);
    const base = list.data?.asEntered;
    const hasLive = live.cashToCloseCents !== null || live.monthlyCents !== null;
    const effectivePriceCents = typeof read.body.inputs.offerPriceUsd === 'number' ? Math.round(read.body.inputs.offerPriceUsd * 100) : (home.listPriceCents ?? null);
    const effectiveDownPct = typeof read.body.inputs.downPaymentPercent === 'number' ? read.body.inputs.downPaymentPercent : (home.downPaymentPercent ?? null);
    const downDollarsNote = effectivePriceCents !== null && effectiveDownPct !== null && !read.problems.downPaymentPercent
      ? `Equals ${dollars(Math.round((effectivePriceCents * effectiveDownPct) / 100))} down` : undefined;
    const delta = live.monthlyCents !== null && base?.monthlyCents != null ? live.monthlyCents - base.monthlyCents : null;
    const deltaText = delta === null || delta === 0 ? null : `${delta > 0 ? '+' : '-'}${dollars(Math.abs(delta))}/mo vs baseline`;
    const preview = hasLive ? [
      live.cashToCloseCents === null ? null : `About ${dollars(live.cashToCloseCents)} to close`,
      live.monthlyCents === null ? null : `about ${dollars(live.monthlyCents)} a month`,
    ].filter(Boolean).join(' · ').replace(/^a/, 'A') : null;
    return {
      title: editing ? 'Edit scenario' : 'Try different numbers', back: 'Cancel',
      onBack: () => (busy ? undefined : touched ? Alert.alert('Leave this form?', 'Nothing has been saved.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => setEditing(undefined) }]) : setEditing(undefined)),
      body: <>
        <Text style={[styles.note, { color: theme.muted }]}>Change what you want to try. Anything left blank uses what you entered for {home.label}, which stays as it is.</Text>
        <FormCard theme={theme}>{SCENARIO_FIELDS.map((f, i) => field(f.key, f.label, { first: !i, amount: f.kind === 'dollars', number: true, note: f.key === 'downPaymentPercent' ? downDollarsNote : undefined }))}</FormCard>
        <FormCard theme={theme}>{field('label', 'Name', { first: true, note: 'Left blank, it is named by its numbers.' })}{field('notes', 'Notes')}</FormCard>
        {editing ? <Btn theme={theme} kind="danger" label="Delete this scenario" disabled={busy} onPress={() => Alert.alert('Delete this scenario?', 'This can’t be undone.', [{ text: 'Keep it', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void work(async () => { await api.ask.removeScenario(home.id, editing.id); await done(); }) }])} /> : null}
      </>,
      footer: <>
        {preview ? <Text style={[styles.note, styles.bold, { color: theme.text }]}>{preview}</Text> : null}
        {deltaText ? <Text style={[styles.note, { color: delta! < 0 ? theme.positive : theme.caution }]}>{deltaText}</Text> : null}
        <Problem text={problem} />
        <Btn theme={theme} wide kind="primary" label={busy ? 'Saving…' : editing ? 'Save changes' : 'Save and see the cost'} disabled={busy} onPress={save} />
      </>,
    };
  }
  const scenarios = list.data?.scenarios ?? [];
  const entered = list.data?.asEntered;
  return {
    title: 'Cost scenarios', back: 'Back', onBack,
    body: didNotLoad(list) ? <LoadFailed message="We couldn’t load your scenarios." busy={list.isFetching} onRetry={() => void list.refetch()} />
      : !list.data ? <Skeleton label="Loading your scenarios"><BoneRows rows={3} /></Skeleton>
        : <>
          <Text style={[styles.note, { color: theme.muted }]}>Estimates from your own numbers, not a lender’s. They leave out anything you have not entered.</Text>
          {entered && home ? <Group title="As you entered it"><Row icon="home" label={home.label} detail={costLine(entered)} /></Group> : null}
          {scenarios.length ? <Group title="What if">{scenarios.map(s => (
            <Row key={s.id} icon="compare" label={s.label} detail={[s.label === scenarioLine(s.inputs) ? null : scenarioLine(s.inputs), s.cost ? costLine(s.cost) : null].filter(Boolean).join('\n') || undefined} hint="Opens it to change" onPress={() => start(s)} />
          ))}</Group> : <Text style={[styles.body, { color: theme.text }]}>See how a different offer, down payment or rate would change what you need to close and pay each month.</Text>}
        </>,
    footer: <Btn theme={theme} wide kind="primary" label="Try different numbers" disabled={!list.data} onPress={() => start(null)} />,
  };
}

const MOST = 6;
/** Which homes to compare, and what about them. Kept, so asking to compare uses it next time too. */
export function useComparison({ homes, open, online, onBack, onCompare }: { homes: ConsideredHome[]; open: boolean; online: boolean; onBack(): void; onCompare(): void }): SheetPage {
  const theme = useTheme();
  const { busy, problem, work } = useWork(online);
  const saved = useQuery({ queryKey: ['considered-comparison'], queryFn: ({ signal }) => api.ask.comparison(signal), enabled: open, staleTime: 0, gcTime: 0, retry: false });
  const [picked, setPicked] = useState<Comparison | null>(null);
  // What was saved stands until something is pressed here.
  useEffect(() => { if (!open) setPicked(null); }, [open]);
  const choice = picked ?? saved.data?.saved ?? { candidateIds: homes.slice(0, MOST).map(h => h.id), dimensions: [] };
  const ids = choice.candidateIds.filter(id => homes.some(h => h.id === id));
  const flip = (list: string[], key: string) => (list.includes(key) ? list.filter(k => k !== key) : [...list, key]);
  return {
    title: 'What to compare', back: 'Back', onBack,
    body: didNotLoad(saved) ? <LoadFailed message="We couldn’t load what you chose before." busy={saved.isFetching} onRetry={() => void saved.refetch()} />
      : !saved.data ? <Skeleton label="Loading your choices"><BoneRows rows={4} /></Skeleton>
        : <>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>Homes</Text>
          <Text style={[styles.note, { color: theme.muted }]}>{ids.length >= MOST ? `${MOST} is the most at once. Take one away to add another.` : `Choose 2 to ${MOST}.`}</Text>
          <View style={styles.choices}>{homes.map(h => { const on = ids.includes(h.id); return <Choice key={h.id} multiple theme={theme} label={h.label} selected={on} disabled={busy || (!on && ids.length >= MOST)} onPress={() => setPicked({ ...choice, candidateIds: flip(ids, h.id) })} />; })}</View>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>What matters to you</Text>
          <Text style={[styles.note, { color: theme.muted }]}>{choice.dimensions.length ? 'Only these will be compared.' : 'Compare all standard details, or select the ones that matter most to you.'}</Text>
          <View style={styles.dimControls}>
            <Btn theme={theme} label="Select all" disabled={busy || choice.dimensions.length === saved.data.dimensions.length} onPress={() => setPicked({ candidateIds: ids, dimensions: saved.data.dimensions.map(d => d.key) })} />
            <Btn theme={theme} label="Clear selection" disabled={busy || !choice.dimensions.length} onPress={() => setPicked({ candidateIds: ids, dimensions: [] })} />
          </View>
          <View style={styles.choices}>{saved.data.dimensions.map(d => <Choice key={d.key} multiple theme={theme} label={d.label} selected={choice.dimensions.includes(d.key)} disabled={busy} onPress={() => setPicked({ candidateIds: ids, dimensions: flip(choice.dimensions, d.key) })} />)}</View>
          {saved.data.saved ? <Btn theme={theme} label="Go back to all homes and the usual things" disabled={busy} onPress={() => void work(async () => { await api.ask.saveComparison(null); setPicked(null); await saved.refetch(); })} /> : null}
        </>,
    footer: <><Problem text={problem} /><Btn theme={theme} wide kind="primary" label={busy ? 'Saving…' : 'Compare these'} disabled={busy || !saved.data || ids.length < 2} onPress={() => void work(async () => { if (picked) await api.ask.saveComparison({ candidateIds: ids, dimensions: choice.dimensions }); onCompare(); })} /></>,
  };
}

/** "I'm under contract": what would be created and what would not, then one deliberate press. */
export function useMove({ home, open, online, onBack, onEdit, onMoved }: { home: ConsideredHome | null; open: boolean; online: boolean; onBack(): void; onEdit(missing?: string[]): void; onMoved(propertyId: string): void }): SheetPage {
  const theme = useTheme();
  const { busy, problem, setProblem, work } = useWork(online);
  const [closing, setClosing] = useState('');
  useEffect(() => { if (!open) { setClosing(''); setProblem(null); } }, [open, setProblem]);
  const query = useQuery({ queryKey: ['considered-move', home?.id], queryFn: ({ signal }) => api.ask.reviewMove(home!.id, signal), enabled: open && !!home, staleTime: 0, gcTime: 0, retry: false });
  const review = query.data;
  const link = review?.existingHome ?? null;
  const go = () => home && review && void work(async () => {
    const result = await api.ask.moveHome(home.id, { token: review.token, linkToExistingHome: !!link, targetCloseDate: closing && !link ? new Date(closing).toISOString() : null });
    haptics.done();
    onMoved(result.propertyId);
  }, async error => {
    if (lostReply(error)) {
      // It may have been moved all the same. Trying again carries on from where it stopped; it never makes a second home.
      const moved = await api.ask.movedHomes().then(list => list.find(h => h.id === home.id), () => null);
      if (moved?.promotedPropertyId) { onMoved(moved.promotedPropertyId); return null; }
      return 'We couldn’t confirm it was moved. It’s safe to try again.';
    }
    void query.refetch();
    return (error as Error).message;
  });
  return {
    title: 'Under contract', back: 'Not now', onBack: () => { if (!busy) onBack(); },
    body: didNotLoad(query) ? <LoadFailed message="We couldn’t check this home." busy={query.isFetching} onRetry={() => void query.refetch()} />
      : !review ? <Skeleton label="Checking this home"><BoneRows rows={4} /></Skeleton>
        : <>
          <Text style={[styles.body, { color: theme.text }]}>{moveWords(review)}</Text>
          {review.canPromote && !link ? <FormCard theme={theme}><FormRow first line theme={theme} note="You can add or change it later."><DateField row={<RowName grow theme={theme} label="Target closing date" />} label="Target closing date" value={closing} disabled={busy} onChange={setClosing} /></FormRow></FormCard> : null}
          {review.proposal.fields.length && !link ? <Group title="Carried over">{review.proposal.fields.map(f => (
            <Row key={f.field} label={carriedName(f.field)} value={String(f.value)} detail={f.source === 'LISTING' ? ['From the listing', shortDay(f.asOf)].filter(Boolean).join(', ') : f.source === 'USER_ENTERED' ? ['Entered by you', shortDay(f.asOf)].filter(Boolean).join(', ') : undefined} />
          ))}</Group> : null}
          {review.canPromote && !link ? <Group title="Not carried over">{review.proposal.notCarriedOver.map(item => <Row key={item} label={item} />)}</Group> : null}
        </>,
    footer: <><Problem text={problem} />{!review ? null : review.canPromote ? <Btn theme={theme} wide kind="primary" label={busy ? 'Moving…' : link ? 'Link to my existing home' : 'Add it as under contract'} disabled={busy} onPress={go} />
      : review.blockedReason ? null : <Btn theme={theme} wide kind="primary" label="Add what’s missing" onPress={() => onEdit(review.proposal.missingRequired)} />}</>,
  };
}

const styles = StyleSheet.create({
  heading: { ...HEADING, fontSize: 17, lineHeight: 23 },
  body: { fontSize: 16, lineHeight: 23 },
  note: { fontSize: 14, lineHeight: 20 },
  bold: { fontWeight: '700' },
  dimControls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choices: { gap: 8 },
});
