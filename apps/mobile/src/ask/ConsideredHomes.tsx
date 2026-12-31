import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/errors';
import { api } from '../services';
import { didNotLoad, LoadFailed } from '../ui/controls';
import { FormSheet } from '../ui/FormSheet';
import { haptics } from '../ui/haptics';
import { IconTile } from '../ui/Icon';
import { TypingContext, useJump } from '../ui/jumpTo';
import { Group, Row } from '../ui/List';
import { BoneRows, Skeleton } from '../ui/Skeleton';
import { HEADING, useTheme } from '../ui/theme';
import { More } from './CaptureForms';
import { arrived, HOME_FIELDS, HOME_GROUPS, homeChanges, homeLine, homeValues, readHome, type ConsideredHome, type HomeField, type HomeValues } from './buyerHomes';
import { FormCard, NAME_FITS, RowName, TextRow } from './FormRows';
import { Btn } from './Interactions';

/** The server routes the words exactly (candidateHomesReview.test.js). */
const COMPARE = 'Compare my candidate homes';
const SHOW = 'Show my candidate homes';
/** iOS drops what opens while another screen is still leaving; the question waits for that too. */
const AFTER = 350;

/** The homes someone might buy (web CandidateHomesDialog): a list, and one form to add or change a home. Put aside, it keeps what was typed. */
export function ConsideredHomes({ open, accountId, online, onClose, onAsk }: {
  open: boolean; accountId: string | null; online: boolean; onClose(): void; onAsk(question: string): void;
}) {
  const theme = useTheme();
  const list = useQuery({ queryKey: ['considered-homes', accountId], queryFn: ({ signal }) => api.ask.consideredHomes(signal), enabled: open && !!accountId, staleTime: 0, retry: false });
  const homes = list.data ?? [];
  /** undefined: the list; null: a new home. */
  const [editing, setEditing] = useState<ConsideredHome | null | undefined>(undefined);
  const [values, setValues] = useState<HomeValues>({});
  const [attempted, setAttempted] = useState(false);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** The reply to a new home was lost: what the list held before it was sent. */
  const [unsure, setUnsure] = useState<string[] | null>(null);
  const running = useRef(false);
  const alive = useRef(true);
  const asking = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (asking.current) clearTimeout(asking.current); }; }, []);
  const { page, fieldRef, inputRef, jumpTo } = useJump();

  const original = useMemo(() => homeValues(editing ?? null), [editing]);
  const read = readHome(values);
  const touched = HOME_FIELDS.some(f => (values[f.key] ?? '').trim() !== original[f.key]);
  const waits = (f: HomeField) => !f.first && !original[f.key];

  const start = (home: ConsideredHome | null) => { setEditing(home); setValues(homeValues(home)); setAttempted(false); setMore(false); setProblem(null); setDone(null); setUnsure(null); };
  const back = (said: string | null) => { setEditing(undefined); setProblem(null); setUnsure(null); setDone(said); };
  const cancel = () => {
    if (busy) return;
    if (editing === undefined) { setDone(null); return onClose(); }
    if (!touched) return back(null);
    Alert.alert('Leave this form?', unsure ? 'We couldn’t confirm whether this home was added.' : 'Nothing has been saved.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => back(null) }]);
  };
  const ask = (question: string) => { setDone(null); onClose(); asking.current = setTimeout(() => onAsk(question), AFTER); };

  const saved = (name: string, adding: boolean) => { haptics.done(); back(adding ? `Added ${name}.` : `Saved ${name}.`); };
  /** Whether a home whose reply was lost is there after all. Asked before it can be sent again, so it is not added twice. */
  const check = async (before: string[]) => {
    const now = await list.refetch();
    if (!alive.current) return;
    const found = now.data && !now.isError ? arrived(read.body, before, now.data) : null;
    if (found) return saved(found.label, true);
    if (now.isError || !now.data) { setUnsure(before); return setProblem('We lost the connection and can’t tell whether this home was added. Check before adding it again.'); }
    setUnsure(null);
    setProblem('This home was not added. What you entered is still here, so you can try again.');
  };

  const save = async () => {
    if (running.current || editing === undefined) return;
    setAttempted(true);
    const wrong = HOME_FIELDS.find(f => read.problems[f.key]);
    if (wrong) { if (waits(wrong)) setMore(true); return jumpTo(wrong.key, read.problems[wrong.key]); }
    const body = editing ? homeChanges(editing, read.body) : read.body;
    if (editing && !Object.keys(body).length) return back(null);
    if (!online) return setProblem('You’re offline. What you entered is kept here; save it once you’re connected.');
    running.current = true; setBusy(true); setProblem(null);
    const before = unsure ?? homes.map(h => h.id);
    try {
      if (!editing && unsure) await check(unsure);
      else {
        const home = editing ? await api.ask.changeConsideredHome(editing.id, body) : await api.ask.addConsideredHome(body);
        if (!alive.current) return;
        void list.refetch();
        saved(home.label, !editing);
      }
    } catch (error) {
      if (!alive.current) return;
      const lost = !(error instanceof ApiError) || error.isNetwork || (typeof error.status === 'number' && error.status >= 500);
      if (!lost) setProblem(error.message);
      else if (editing) setProblem('We couldn’t confirm your changes were saved. It’s safe to try again.');
      else await check(before);
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };

  const draw = (field: HomeField, first: boolean) => {
    const value = values[field.key] ?? '';
    return (
      <TypingContext.Provider key={field.key} value={inputRef(field.key)}><TextRow first={first} theme={theme} view={fieldRef(field.key)} short={field.label.length <= NAME_FITS} label={field.label} value={value} disabled={busy || !!unsure}
        name={<RowName theme={theme} label={field.label} required={field.required} changed={!!editing && value.trim() !== original[field.key]} />}
        note={field.note} problem={attempted ? read.problems[field.key] : null} multiline={field.key === 'notes'} maxLength={field.key === 'notes' ? 2000 : field.key === 'label' ? 120 : 300}
        keyboard={field.kind === 'text' ? 'default' : field.kind === 'whole' ? 'number-pad' : 'decimal-pad'} placeholder={field.required ? 'Required' : 'Optional'}
        onChange={text => setValues(v => ({ ...v, [field.key]: text }))} /></TypingContext.Provider>
    );
  };
  const lay = (fields: HomeField[]) => <FormCard theme={theme}>{fields.map((f, i) => draw(f, i === 0))}</FormCard>;
  const extra = HOME_FIELDS.filter(waits);
  const shown = HOME_FIELDS.filter(f => !waits(f));
  const underHeadings = (fields: HomeField[]) => HOME_GROUPS.filter(g => fields.some(f => f.group === g.id)).map(g => (
    <View key={g.id} style={styles.gap}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{g.title}</Text>
      {lay(fields.filter(f => f.group === g.id))}
    </View>
  ));
  const muted = [styles.note, { color: theme.muted }];

  if (editing !== undefined) {
    const blocked = attempted && Object.keys(read.problems).length > 0;
    return (
      <FormSheet visible={open} title={editing ? 'Edit ' + editing.label : 'Add a home'} page={page} onCancel={cancel} onAside={() => { if (!busy) onClose(); }}
        footer={<>
          {blocked ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fix the marked details to continue.</Text> : null}
          {problem ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}
          <Btn theme={theme} wide kind="primary" label={busy ? (unsure ? 'Checking…' : 'Saving…') : unsure ? 'Check whether it was added' : editing ? 'Save changes' : 'Add this home'} disabled={busy} onPress={() => void save()} />
        </>}>
        <Text style={muted}>Kept on your own list, apart from your home records. A blank is shown as “not entered”, never as zero.</Text>
        {shown.length > 6 ? underHeadings(shown) : lay(shown)}
        {extra.some(f => f.group === 'COSTS' || f.group === 'FINANCING') ? <Text style={muted}>Add taxes, insurance and your loan to see what it would cost to buy and own.</Text> : null}
        <More theme={theme} fields={extra} open={more} onToggle={() => setMore(m => !m)}><View style={styles.groups}>{underHeadings(extra)}</View></More>
      </FormSheet>
    );
  }
  return (
    <FormSheet visible={open} title="Homes I’m considering" cancelLabel="Close" onCancel={cancel} onAside={onClose}
      footer={<>
        {homes.length ? <Btn theme={theme} wide kind="primary" label={homes.length > 1 ? 'Compare my homes' : 'See what it would cost'} disabled={!online} onPress={() => ask(homes.length > 1 ? COMPARE : SHOW)} /> : null}
        <Btn theme={theme} wide kind={homes.length ? 'secondary' : 'primary'} label="Add a home" disabled={!list.data} onPress={() => start(null)} />
      </>}>
      {done ? <Text accessibilityLiveRegion="polite" style={[styles.note, styles.bold, { color: theme.positive }]}>{done}</Text> : null}
      {didNotLoad(list) ? <LoadFailed message="We couldn’t load the homes you’re considering." busy={list.isFetching} onRetry={() => void list.refetch()} />
        : !list.data ? <Skeleton label="Loading your homes"><BoneRows rows={3} /></Skeleton>
          : homes.length ? (
            <Group>{homes.map(home => <Row key={home.id} icon="home" label={home.label} detail={homeLine(home)} hint="Opens its details to change" onPress={() => start(home)} />)}</Group>
          ) : (
            <View style={[styles.empty, { backgroundColor: theme.surface }]}>
              <IconTile name="compare" size={54} />
              <Text accessibilityRole="header" style={[styles.emptyTitle, { color: theme.text }]}>Compare before you buy</Text>
              <Text style={[styles.body, { color: theme.muted }]}>Add the homes you might buy. With two or more, Cozy can compare them side by side and show what each would cost to buy and own, using your numbers.</Text>
            </View>
          )}
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  empty: { borderRadius: 28, padding: 20, gap: 12 },
  emptyTitle: { ...HEADING, fontSize: 21, lineHeight: 28 },
  groups: { gap: 18 },
  heading: { ...HEADING, fontSize: 16 },
  body: { fontSize: 16, lineHeight: 23 },
  note: { fontSize: 14, lineHeight: 20 },
  bold: { fontWeight: '700' },
});
