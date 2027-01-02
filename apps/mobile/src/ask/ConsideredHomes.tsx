import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { AddressField } from '../home/AddressField';
import { STATES } from '../home/states';
import { api } from '../services';
import { didNotLoad, LoadFailed } from '../ui/controls';
import { FormSheet } from '../ui/FormSheet';
import { haptics } from '../ui/haptics';
import { Icon, IconTile } from '../ui/Icon';
import { TypingContext, useJump } from '../ui/jumpTo';
import { Group, Row } from '../ui/List';
import { BoneRows, Skeleton } from '../ui/Skeleton';
import { HEADING, NUMS, useTheme } from '../ui/theme';
import { arrived, costLine, costSoFar, dollars, lostReply, monthlyParts, HOME_FIELDS, HOME_GROUPS, homeChanges, homeLine, homeValues, readHome, type ConsideredHome, type HomeField, type HomeValues } from './buyerHomes';
import { ChoiceField } from './ChoiceField';
import { LoanTerm } from './LoanTerm';
import { FormCard, FormRow, NAME_FITS, RowName, TextRow } from './FormRows';
import { useComparison, useMove, useScenarios } from './HomePages';
import { Btn } from './Interactions';

/** The server routes the words exactly (candidateHomesReview.test.js). */
const COMPARE = 'Compare my candidate homes';
const SHOW = 'Show my candidate homes';
/** iOS drops what opens while another screen is still leaving; the question waits for that too. */
const AFTER = 350;

/** Needed to move it to "my homes"; asked for as soon as there is an address to finish. */
const PLACE = new Set<string>(['city', 'state', 'postalCode']);
type At = 'HOME' | 'SCENARIOS' | 'COMPARE' | 'MOVE' | 'MOVED';

/** The homes someone might buy (web CandidateHomesDialog): a list, one form to add or change a home, and a page for each. Put aside, it keeps what was typed. */
export function ConsideredHomes({ open, accountId, online, onClose, onAsk, onOpenHome }: {
  open: boolean; accountId: string | null; online: boolean; onClose(): void; onAsk(question: string): void; /** Ask about one of the person's own homes: a home that was moved there. */ onOpenHome(propertyId: string): void;
}) {
  const theme = useTheme();
  const list = useQuery({ queryKey: ['considered-homes', accountId], queryFn: ({ signal }) => api.ask.consideredHomes(signal), enabled: open && !!accountId, staleTime: 0, retry: false });
  const homes = list.data ?? [];
  const moved = useQuery({ queryKey: ['considered-moved', accountId], queryFn: ({ signal }) => api.ask.movedHomes(signal), enabled: open && !!accountId, staleTime: 0, retry: false });
  /** Which page is open, and for which home. None: the list. */
  const [at, setAt] = useState<At | null>(null);
  const [chosen, setChosen] = useState<ConsideredHome | null>(null);
  // Once it has been moved, the list read before that no longer knows the most about it.
  const home = chosen?.promotedPropertyId ? chosen : homes.find(h => h.id === chosen?.id) ?? chosen;
  const turn = (page: At | null) => { setDone(null); setProblem(null); setAt(page); };
  /** undefined: the list; null: a new home. */
  const [editing, setEditing] = useState<ConsideredHome | null | undefined>(undefined);
  const [values, setValues] = useState<HomeValues>({});
  const [attempted, setAttempted] = useState(false);
  const [openGroups, setOpenGroups] = useState<Partial<Record<string, boolean>>>({});
  const [focusMissing, setFocusMissing] = useState<string[] | null>(null);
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
  const waits = (f: HomeField) => !f.first && !original[f.key] && !(PLACE.has(f.key) && !!values.addressLine?.trim());

  const start = (home: ConsideredHome | null, missingFields?: string[] | null) => {
    setEditing(home); setValues(homeValues(home)); setAttempted(false);
    setFocusMissing(missingFields?.length ? missingFields : null);
    setOpenGroups(missingFields?.length ? { HOME: true } : {});
    setProblem(null); setDone(null); setUnsure(null);
  };
  const back = (said: string | null) => { setEditing(undefined); setFocusMissing(null); setProblem(null); setUnsure(null); setDone(said); };
  const cancel = () => {
    if (busy) return;
    if (editing === undefined) { turn(null); return onClose(); }
    if (!touched) return back(null);
    Alert.alert('Leave this form?', unsure ? 'We couldn’t confirm whether this home was added.' : 'Nothing has been saved.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => back(null) }]);
  };
  const scenarios = useScenarios({ home, open: open && at === 'SCENARIOS', online, onBack: () => turn('HOME') });
  const comparison = useComparison({ homes, open: open && at === 'COMPARE', online, onBack: () => turn(null), onCompare: () => ask(COMPARE) });
  const move = useMove({ home, open: open && at === 'MOVE' && editing === undefined, online, onBack: () => turn('HOME'), onEdit: missing => start(home, missing), onMoved: propertyId => {
    setChosen(h => (h ? { ...h, promotedPropertyId: propertyId } : h)); turn('MOVED'); void list.refetch(); void moved.refetch();
  } });
  const cost = useQuery({ queryKey: ['considered-scenarios', home?.id], queryFn: ({ signal }) => api.ask.scenarios(home!.id, signal), enabled: open && at === 'HOME' && !!home, staleTime: 0, retry: false });
  const remove = (gone: ConsideredHome, wasMoved: boolean) => Alert.alert(wasMoved ? 'Remove this note?' : `Remove ${gone.label}?`,
    wasMoved ? 'Only the details you kept while deciding are deleted. The home itself is not changed.' : 'What you entered and its scenarios are deleted. This can’t be undone.',
    [{ text: 'Keep it', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void removeNow(gone, wasMoved) }]);
  const removeNow = async (gone: ConsideredHome, wasMoved: boolean) => {
    if (running.current) return;
    if (!online) return setProblem('You’re offline. Nothing was removed.');
    running.current = true; setBusy(true); setProblem(null);
    const from = wasMoved ? moved : list;
    try {
      let failed: unknown = null;
      try { await api.ask.removeConsideredHome(gone.id, wasMoved); } catch (error) { failed = error; }
      const now = await from.refetch();
      if (!alive.current) return;
      // A lost reply may still have removed it: the list says.
      if (failed && (now.isError || !now.data || now.data.some(h => h.id === gone.id))) return setProblem(lostReply(failed) ? 'We couldn’t confirm it was removed. It’s safe to try again.' : (failed as Error).message);
      haptics.done(); turn(null); setChosen(null); setDone(`Removed ${gone.label}.`);
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const openHome = (propertyId: string) => { turn(null); setChosen(null); onClose(); onOpenHome(propertyId); };
  const ask = (question: string) => { turn(null); onClose(); asking.current = setTimeout(() => onAsk(question), AFTER); };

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
    if (wrong) { if (waits(wrong)) setOpenGroups(g => ({ ...g, [wrong.group]: true })); return jumpTo(wrong.key, read.problems[wrong.key]); }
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
        setChosen(home);
        saved(home.label, !editing);
      }
    } catch (error) {
      if (!alive.current) return;
      if (!lostReply(error)) setProblem((error as Error).message);
      else if (editing) setProblem('We couldn’t confirm your changes were saved. It’s safe to try again.');
      else await check(before);
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };

  const draw = (field: HomeField, first: boolean) => {
    const value = values[field.key] ?? '';
    if (field.key === 'state') {
      // Whatever was saved before can be kept, even if it is not one of these.
      const options = !value || STATES.some(s => s.value === value) ? STATES : [{ value, label: value }, ...STATES];
      return <FormRow key={field.key} first={first} line theme={theme} view={fieldRef(field.key)}><ChoiceField row={<RowName grow theme={theme} label={field.label} changed={!!editing && value !== original.state} />} label={field.label} options={options} chosen={value ? [value] : []} disabled={busy || !!unsure}
        onToggle={state => setValues(v => ({ ...v, state }))} /></FormRow>;
    }
    if (field.key === 'mortgageTermMonths') return <LoanTerm key={`${field.key}:${editing?.id ?? 'new'}`} first={first} theme={theme} view={fieldRef(field.key)} value={value} disabled={busy || !!unsure} changed={!!editing && value !== original[field.key]}
      problem={attempted ? read.problems[field.key] : null} onChange={term => setValues(v => ({ ...v, mortgageTermMonths: term }))} />;
    return (
      <TypingContext.Provider key={field.key} value={inputRef(field.key)}>
        <TextRow first={first} theme={theme} view={fieldRef(field.key)} short={field.label.length <= NAME_FITS} label={field.label} value={value} disabled={busy || !!unsure}
          name={<RowName theme={theme} label={field.label} changed={!!editing && value.trim() !== original[field.key]} />}
          note={field.note} problem={attempted ? read.problems[field.key] : null} multiline={field.key === 'notes'} maxLength={field.key === 'notes' ? 2000 : field.key === 'label' ? 120 : field.key === 'postalCode' ? 5 : 300}
          amount={field.kind === 'dollars'} keyboard={field.key === 'listingUrl' ? 'url' : field.key === 'postalCode' ? 'number-pad' : field.kind === 'text' ? 'default' : field.kind === 'whole' ? 'number-pad' : 'decimal-pad'} placeholder={field.placeholder ?? 'Optional'}
          onChange={text => setValues(v => ({ ...v, [field.key]: text }))} />
        {field.presets?.length ? (
          <View style={styles.presets}>
            {field.presets.map(preset => {
              const active = value.trim() === preset;
              return (
                <Pressable key={preset} accessibilityRole="button" accessibilityLabel={`Set ${field.label} to ${preset}%`} accessibilityState={{ selected: active, disabled: busy || !!unsure }}
                  disabled={busy || !!unsure} onPress={() => { haptics.choose(); setValues(v => ({ ...v, [field.key]: preset })); }}
                  style={[styles.presetChip, { backgroundColor: active ? theme.brand : theme.subtle }]}>
                  <Text style={[styles.presetText, { color: active ? theme.brandText : theme.text }]}>{preset}%</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </TypingContext.Provider>
    );
  };
  const lay = (fields: HomeField[]) => <FormCard theme={theme}>{fields.map((f, i) => draw(f, i === 0))}</FormCard>;
  const extra = HOME_FIELDS.filter(waits);
  // The address has its own field above the rows, which looks it up.
  const shown = HOME_FIELDS.filter(f => f.key !== 'addressLine' && !waits(f));
  const underHeadings = (fields: HomeField[]) => HOME_GROUPS.filter(g => fields.some(f => f.group === g.id)).map(g => (
    <View key={g.id} style={styles.gap}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{g.title}</Text>
      {lay(fields.filter(f => f.group === g.id))}
    </View>
  ));
  const muted = [styles.note, { color: theme.muted }];

  if (editing !== undefined) {
    const blocked = attempted && Object.keys(read.problems).length > 0;
    const cost = costSoFar(read.body);
    const known = cost.cashToCloseCents !== null || cost.monthlyCents !== null;
    const isFocusedMissing = !!editing && !!focusMissing?.length;
    const missingPlaceFields = HOME_FIELDS.filter(f => PLACE.has(f.key));
    const extraGroups = HOME_GROUPS.filter(g => extra.some(f => f.group === g.id));
    return (
      <FormSheet visible={open} title={isFocusedMissing ? 'Add missing details' : editing ? 'Edit ' + editing.label : 'Add a home'} page={page} onCancel={cancel} onAside={() => { if (!busy) onClose(); }}
        footer={<>
          {!isFocusedMissing && known ? <Text testID="cost-so-far" style={[styles.note, styles.bold, { color: theme.text }]}>{[cost.cashToCloseCents === null ? null : `About ${dollars(cost.cashToCloseCents)} to close`, cost.monthlyCents === null ? null : `about ${dollars(cost.monthlyCents)} a month`].filter(Boolean).join(' · ').replace(/^a/, 'A')}</Text> : null}
          {blocked ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fix the marked details to continue.</Text> : null}
          {problem ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}
          <Btn theme={theme} wide kind="primary" label={busy ? (unsure ? 'Checking…' : 'Saving…') : unsure ? 'Check whether it was added' : isFocusedMissing ? 'Save and continue' : editing ? 'Save changes' : 'Add this home'} disabled={busy} onPress={() => void save()} />
        </>}>
        <Text style={muted}>{isFocusedMissing ? `Needed before moving ${editing.label} to your homes: ${focusMissing!.join(', ')}.` : 'Enter a street address or give this home a name. Everything else is optional — a blank stays “not entered”, never zero.'}</Text>
        {busy || unsure ? <Text style={[styles.body, { color: theme.text }]}>{values.addressLine}</Text> : <AddressField value={values.addressLine ?? ''} onChange={text => setValues(v => ({ ...v, addressLine: text }))}
          onFound={found => setValues(v => ({ ...v, addressLine: [found.address, found.unit].filter(Boolean).join(', '), city: found.city, state: found.state, postalCode: found.zipCode }))} />}
        {attempted && read.problems.addressLine ? <Text style={[styles.note, { color: theme.critical }]}>{read.problems.addressLine}</Text> : null}
        {isFocusedMissing ? lay(missingPlaceFields) : (
          <>
            {shown.length > 8 ? underHeadings(shown) : lay(shown)}
            {!known && !read.body.listPriceCents ? <Text style={muted}>Add the price, taxes, insurance and your loan to see what it would cost to buy and own.</Text>
              : <Text style={muted}>{known ? ['An estimate from your numbers, not a lender’s quote', costLine(cost).split('. ')[1]].filter(Boolean).join('. ') : costLine(cost)}.</Text>}
            {extraGroups.length ? (
              <View style={styles.groups}>
                {extraGroups.map(g => {
                  const groupFields = extra.filter(f => f.group === g.id);
                  const expanded = !!openGroups[g.id];
                  const filledCount = groupFields.filter(f => (values[f.key] ?? '').trim().length > 0).length;
                  return (
                    <View key={g.id} style={styles.gap}>
                      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setOpenGroups(prev => ({ ...prev, [g.id]: !prev[g.id] }))}
                        style={[styles.sectionToggle, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                        <View style={styles.sectionMeta}>
                          <Text style={[styles.heading, { color: theme.text }]}>{g.title}</Text>
                          <Text style={[styles.note, { color: theme.muted }]}>{filledCount ? `${filledCount} of ${groupFields.length} entered` : `${groupFields.length} optional ${groupFields.length === 1 ? 'field' : 'fields'}`}</Text>
                        </View>
                        <Icon name={expanded ? 'up' : 'down'} size={18} color={theme.muted} />
                      </Pressable>
                      {expanded ? lay(groupFields) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        )}
      </FormSheet>
    );
  }
  const sheet = at === 'SCENARIOS' ? scenarios : at === 'COMPARE' ? comparison : at === 'MOVE' ? move : null;
  if (sheet) return <FormSheet visible={open} title={sheet.title} cancelLabel={sheet.back} onCancel={sheet.onBack} onAside={onClose} footer={sheet.footer}>{sheet.body}</FormSheet>;
  if (home && (at === 'MOVED' || (at === 'HOME' && home.promotedPropertyId))) {
    const its = home.promotedPropertyId;
    return (
      <FormSheet visible={open} title={home.label} cancelLabel="Back" onCancel={() => { if (!busy) turn(null); }} onAside={onClose}
        footer={<>{problem ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}{its ? <Btn theme={theme} wide kind="primary" label="Open this home" disabled={busy || !online} onPress={() => openHome(its)} /> : null}</>}>
        <View accessibilityLiveRegion="polite" style={[styles.empty, { backgroundColor: theme.surface }]}>
          <IconTile name="home" size={54} />
          <Text accessibilityRole="header" style={[styles.emptyTitle, { color: theme.text }]}>{at === 'MOVED' ? 'It’s in your homes' : 'Already in your homes'}</Text>
          <Text style={[styles.body, { color: theme.muted }]}>It was moved as under contract. Open it for deadlines, inspection, loan and closing.</Text>
        </View>
        {at === 'HOME' ? <Group><Row icon="trash" danger label="Remove what I kept while deciding" detail="The home itself stays" onPress={() => remove(home, true)} /></Group> : null}
      </FormSheet>
    );
  }
  if (home && at === 'HOME') {
    const number = cost.data?.scenarios.length ?? 0;
    const est = cost.data?.asEntered;
    const specs = [
      typeof home.listPriceCents === 'number' ? dollars(home.listPriceCents) : null,
      typeof home.bedrooms === 'number' ? `${home.bedrooms} bed` : null,
      typeof home.bathrooms === 'number' ? `${home.bathrooms} bath` : null,
      typeof home.livingAreaSqFt === 'number' ? `${home.livingAreaSqFt.toLocaleString('en-US')} sq ft` : null,
    ].filter((s): s is string => !!s);
    const place = [home.addressLine, home.city, home.state].map(p => p?.trim()).filter(Boolean).join(', ');
    const parts = monthlyParts(home);
    const partsTotal = parts.reduce((sum, p) => sum + p.cents, 0);
    const palette = [theme.brand, theme.info, theme.tints[3].fg, theme.caution, theme.positive];
    return (
      <FormSheet visible={open} title={home.label} cancelLabel="Back" onCancel={() => { if (!busy) turn(null); }} onAside={onClose}
        footer={<>{problem ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}<Btn theme={theme} wide kind="primary" label="I’m under contract" disabled={busy || !online} onPress={() => turn('MOVE')} /></>}>
        {done ? <Text accessibilityLiveRegion="polite" style={[styles.note, styles.bold, { color: theme.positive }]}>{done}</Text> : null}
        <View style={[styles.empty, { backgroundColor: theme.surface }]}>
          {place && place !== home.label ? <Text style={[styles.note, { color: theme.muted }]}>{place}</Text> : null}
          {specs.length ? (
            <View style={styles.specRow}>
              {specs.map(spec => (
                <View key={spec} style={[styles.specChip, { backgroundColor: theme.subtle }]}>
                  <Text style={[styles.specText, { color: theme.text }]}>{spec}</Text>
                </View>
              ))}
            </View>
          ) : <Text style={[styles.body, { color: theme.text }]}>{homeLine(home)}</Text>}
          {est && (est.monthlyCents !== null || est.cashToCloseCents !== null) ? (
            <View style={[styles.kpiRow, { borderColor: theme.border }]}>
              {est.monthlyCents !== null ? (
                <View style={styles.kpiCell}>
                  <Text style={[styles.kpiLabel, { color: theme.muted }]}>Est. monthly</Text>
                  <Text style={[styles.kpiValue, NUMS, { color: theme.text }]}>{dollars(est.monthlyCents)}/mo</Text>
                </View>
              ) : null}
              {est.cashToCloseCents !== null ? (
                <View style={styles.kpiCell}>
                  <Text style={[styles.kpiLabel, { color: theme.muted }]}>Cash to close</Text>
                  <Text style={[styles.kpiValue, NUMS, { color: theme.text }]}>{dollars(est.cashToCloseCents)}</Text>
                </View>
              ) : null}
            </View>
          ) : est ? <Text style={[styles.note, { color: theme.muted }]}>{costLine(est)}</Text> : null}
          {parts.length >= 2 && partsTotal > 0 ? (
            <View style={styles.breakdown}>
              <View style={[styles.stackedBar, { backgroundColor: theme.subtle }]}>
                {parts.map((part, idx) => (
                  <View key={part.key} style={[styles.stackedSlice, { flex: Math.max((part.cents / partsTotal) * 100, 3), backgroundColor: palette[idx % palette.length] }]} />
                ))}
              </View>
              <View style={styles.legendRow}>
                {parts.map((part, idx) => (
                  <View key={part.key} style={styles.legendItem}>
                    <View style={[styles.legendDot, { backgroundColor: palette[idx % palette.length] }]} />
                    <Text style={[styles.legendText, NUMS, { color: theme.muted }]}>{part.label} {dollars(part.cents)}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}
          {home.notes ? <Text style={muted}>{home.notes}</Text> : null}
        </View>
        <Group>
          <Row icon="edit" label="Edit details" onPress={() => start(home)} />
          <Row icon="compare" label="Cost scenarios" detail={number ? `${number} saved` : 'Try a different offer, down payment or rate'} onPress={() => turn('SCENARIOS')} />
          <Row icon="chat" label="Ask Cozy about this home" detail="See full cost breakdown and trade-offs" onPress={() => ask(SHOW)} />
        </Group>
        <Group><Row icon="trash" danger label="Remove from my list" onPress={() => remove(home, false)} /></Group>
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
            <Group>{homes.map(home => <Row key={home.id} icon="home" label={home.label} detail={homeLine(home)} hint="Opens it" onPress={() => { turn('HOME'); setChosen(home); }} />)}</Group>
          ) : (
            <View style={[styles.empty, { backgroundColor: theme.surface }]}>
              <IconTile name="compare" size={54} />
              <Text accessibilityRole="header" style={[styles.emptyTitle, { color: theme.text }]}>Compare before you buy</Text>
              <Text style={[styles.body, { color: theme.muted }]}>Add the homes you might buy. With two or more, Cozy can compare them side by side and show what each would cost to buy and own, using your numbers.</Text>
            </View>
          )}
      {homes.length > 1 ? <Group><Row icon="compare" label="Choose what to compare" detail="Which homes, and what matters to you" onPress={() => turn('COMPARE')} /></Group> : null}
      {moved.data?.length ? <Group title="Moved to your homes">{moved.data.map(h => <Row key={h.id} icon="home" label={h.label} detail="Open it, or remove what you kept" onPress={() => { turn('HOME'); setChosen(h); }} />)}</Group> : null}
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
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingBottom: 12 },
  presetChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  presetText: { fontSize: 13, fontWeight: '600' },
  specRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  specChip: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  specText: { fontSize: 13, fontWeight: '600' },
  kpiRow: { flexDirection: 'row', gap: 16, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  kpiCell: { flex: 1, gap: 2 },
  kpiLabel: { fontSize: 13, lineHeight: 18 },
  kpiValue: { ...HEADING, fontSize: 20, lineHeight: 26 },
  breakdown: { gap: 8, paddingTop: 2 },
  stackedBar: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', gap: 2 },
  stackedSlice: { height: '100%' },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendText: { fontSize: 12, lineHeight: 16 },
  sectionToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  sectionMeta: { flex: 1, gap: 2 },
});
