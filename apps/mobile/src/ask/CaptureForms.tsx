import { MaterialTypes } from './MaterialTypes';
import { nudged, WhatIfResult } from './WhatIfResult';
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { ExecutionAction } from '../api/endpoints';
import { FormSheet } from '../ui/FormSheet';
import { haptics } from '../ui/haptics';
import { TypingContext, useJump, type FieldView, type FormPage } from '../ui/jumpTo';
import { Icon, IconTile } from '../ui/Icon';
import { HEADING, TOUCH, useTheme, type Theme } from '../ui/theme';
import {
  activeFields, buildAnswer, captureBody, DATE_PRECISIONS, editorAnswer, editorState, formProblems, isMissing,
  AREA_FORM, narrowed, needsSensitiveConsent, sharedChoice, suggested, withSuggestion, saveLabelOf, stepOf, titleWithout,
  type ApproximateDate, type CaptureField, type CaptureForm, type EditorField, type Values,
  offeredOptions, firstEndDay, inUSD,
} from './capture';
import { useOpenIntake } from '../intake/IntakeContext';
import type { IntakeKind } from '../intake/useIntake';
import { ChoiceField, CHOICES_IN_ROW, CHOICES_ON_PAGE } from './ChoiceField';
import { ApproxDate, Choice, EditorRow, FormCard, FormRow, inDollars, Input, NAME_FITS, RowName, TextRow, useRoomForRows, YesNoRow } from './FormRows';
import { DateField, dateWords } from '../ui/DateField';
import { fillsFromLabel, LabelFill } from './LabelFill';
import { isNews } from './answerLayout';
import { repeatsLine } from './repeats';
import { choiceRuns, editorTucked, IN_VIEW, named, runs, saysNothingNew, tucked } from './formLayout';
import { Btn, isBusy, Panel, PickRow, WorkStatus, type TurnWork } from './Interactions';
import { useFilePick } from '../media/PageReview';
import type { PickSource } from '../media/pick';
import { nativeMedia } from '../media/nativeMedia';
import { prepareUpload, UploadRejected, type PickedFile } from '../media/prepareUpload';
import { api } from '../services';
import { uploadPlan, uploadRecord, withUploaded } from './recordUpload';
import { useUploadHome } from './UploadHome';

export interface CaptureCardProps {
  form: CaptureForm;
  work?: TurnWork;
  onAct(action: ExecutionAction, body: Record<string, unknown>): void;
  onCheckAgain(resend?: boolean): void;
  /**
   * How a longer form is shown. `open`: in its own full-height sheet, opened now because the answer just arrived; `closed`: the same
   * sheet, opened from its card; `beside`: it corrects a review shown with it, so leaving it leaves the review. Left out: on the page.
   */
  sheet?: 'open' | 'closed' | 'beside';
  /** The review beside this form has its own Edit button, which opens it. */
  opener?: { current: (() => void) | null };
  /** Why what was sent could not go on. The answer says it too, but the form covers the answer. */
  notice?: string;
}

/** A question with a short answer stays in the conversation; anything longer gets the screen to itself. */
export function wantsSheet(form: CaptureForm): boolean {
  if (form.kind !== 'fields') return true;
  return form.fields.length > 1;
}

const SCANS: Record<string, { kind: IntakeKind; label: string; hint: string }> = {
  INVENTORY_ITEM_CREATE_INPUTS: { kind: 'APPLIANCE_LABEL', label: 'Scan its label instead', hint: 'Reads the brand, model and serial number from a photo.' },
  INVENTORY_ITEM_SELECT_OR_CREATE: { kind: 'APPLIANCE_LABEL', label: 'Scan its label instead', hint: 'Reads the brand, model and serial number from a photo.' },
  WARRANTY_SELECT_OR_CREATE: { kind: 'WARRANTY', label: 'Scan the warranty instead', hint: 'Reads the provider and dates from a photo or PDF.' },
  INSURANCE_POLICY_SELECT_OR_CREATE: { kind: 'INSURANCE_POLICY', label: 'Scan the policy instead', hint: 'Reads the company, number and dates from a photo or PDF.' },
  INSURANCE_POLICY_INPUTS: { kind: 'INSURANCE_POLICY', label: 'Scan the policy instead', hint: 'Reads the company, number and dates from a photo or PDF.' },
  OWNERSHIP_COST_EXPENSE_INPUTS: { kind: 'RECEIPT', label: 'Scan a receipt instead', hint: 'Reads what was paid, how much and when from a photo or PDF.' },
};
/** What could be photographed instead of typed. This scan always adds something new, so a form that changes a record offers none; `LabelFill` fills in an item that exists. */
export const scanFor = (form: CaptureForm) => (form.kind === 'editor' || /^(?:change|edit|correct|update)\b/i.test(form.request.title) ? null : SCANS[form.request.captureKey] ?? null);

/** By what they hold: the form is read again when its answer is refreshed, which changes nothing the person did. */
const sameValues = (a: Values, b: Values) => a === b || [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => JSON.stringify(a[key]) === JSON.stringify(b[key]));

/** iOS drops a sheet that opens while another screen is still leaving. */
const OPEN_AFTER = 400;

/** A form on the page, or in its sheet with a card that says it is waiting. What was typed is kept while the sheet is away. */
function Shell({ sheet, opener, form, scan, title, eyebrow, touched, busy, onAct, footer, status, theme, page, pinned, children }: {
  sheet?: CaptureCardProps['sheet']; opener?: CaptureCardProps['opener']; form: CaptureForm; title: string; eyebrow?: string; touched: boolean; busy: boolean; onAct: CaptureCardProps['onAct'];
  footer: ReactNode; status: ReactNode; theme: Theme; children: ReactNode; scan?: ReturnType<typeof scanFor>; page?: FormPage; pinned?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const openIntake = useOpenIntake();
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (leaving.current) clearTimeout(leaving.current); }, []);
  const scanInstead = () => {
    setOpen(false);
    // The form has to be gone first; what was typed stays with its card.
    leaving.current = setTimeout(() => openIntake?.(scan!.kind), open ? OPEN_AFTER : 0);
  };
  const scanner = scan && openIntake ? (
    <Pressable accessibilityRole="button" accessibilityLabel={scan.label} accessibilityHint={scan.hint} accessibilityState={{ disabled: busy }}
      disabled={busy} onPress={scanInstead}
      style={({ pressed }) => [styles.scanBanner, { backgroundColor: theme.surface, borderColor: theme.border, opacity: busy ? 0.5 : pressed ? 0.75 : 1 }]}>
      <IconTile name="camera" size={38} />
      <View style={styles.settledWords}>
        <Text style={[styles.scanTitle, { color: theme.text }]}>{scan.label}</Text>
        <Text style={[styles.scanSub, { color: theme.muted }]}>{scan.hint}</Text>
      </View>
      <Icon name="next" size={18} color={theme.muted} />
    </Pressable>
  ) : null;
  const auto = useRef(sheet === 'open');
  useEffect(() => {
    if (!auto.current) return;
    const timer = setTimeout(() => setOpen(true), OPEN_AFTER);
    return () => clearTimeout(timer);
  }, []);
  const cleanTitle = title
    .replace(/^Start a review:\s*(.+?\breview)\s*$/i, (_, rest: string) => rest[0].toUpperCase() + rest.slice(1))
    .replace(/^Complete mortgage details$/i, 'Mortgage details');
  if (!sheet) {
    return (
      <Panel theme={theme} label={cleanTitle}>
        {eyebrow ? <Text style={[styles.eyebrow, { color: theme.brand }]}>{eyebrow}</Text> : null}
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{cleanTitle}</Text>
        {scanner}
        {children}
        {status}
        <View style={styles.finish}>{footer}</View>
      </Panel>
    );
  }
  const beside = sheet === 'beside';
  if (opener) opener.current = beside && !busy ? () => setOpen(true) : null;
  // A record being edited is named, whether or not the server sent more about it, unless the title already does.
  const about = form.request.about ?? (form.kind === 'editor' && !editorState(form, form.initial).adding && form.editor.recordLabel.trim() && !title.toLowerCase().includes(form.editor.recordLabel.toLowerCase()) ? { name: form.editor.recordLabel, detail: undefined } : null);
  // The answer replaces this card once it is cancelled. Taking the sheet's owner away while it is still sliding out can leave iOS with a screen that answers nothing, so it goes first.
  const drop = () => {
    setOpen(false);
    if (beside || busy || leaving.current) return;
    leaving.current = setTimeout(() => { leaving.current = null; onAct('cancel', {}); }, open ? OPEN_AFTER : 0);
  };
  const cancel = () => {
    if (!touched || beside) return drop();
    Alert.alert('Leave this form?', 'Nothing has been saved.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: drop }]);
  };
  return (
    <>
      {beside ? opener ? null : <Btn theme={theme} wide label="Change these details" disabled={busy} onPress={() => setOpen(true)} /> : (
        <Panel theme={theme} label={cleanTitle}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{cleanTitle}</Text>
          <Text style={[styles.note, { color: theme.muted }]}>{touched ? 'Draft kept here until you save.' : 'Nothing has been saved yet.'}</Text>
          {open ? null : status}
          <View style={styles.finish}>
            <Btn theme={theme} wide kind="primary" label={touched ? 'Continue editing' : 'Open the form'} onPress={() => setOpen(true)} />
            <Btn theme={theme} wide kind="quiet" label={touched ? 'Discard draft' : 'Never mind'} disabled={busy} hint="Nothing is saved." onPress={drop} />
          </View>
        </Panel>
      )}
      <FormSheet visible={open} title={about ? titleWithout(cleanTitle, about.name) : cleanTitle} step={stepOf(form)} onCancel={cancel} onAside={() => (touched || beside ? setOpen(false) : drop())} page={page} pinned={open ? pinned : null} footer={<>{status}{footer}</>}>
        {about ? (
          <View accessible accessibilityLabel={[about.name, about.detail].filter(Boolean).join(', ')} style={[styles.about, { backgroundColor: theme.tint }]}>
            <Text style={[styles.settledValue, { color: theme.onTint }]}>{about.name}</Text>
            {about.detail ? <Text style={[styles.small, { color: theme.text }]}>{about.detail}</Text> : null}
          </View>
        ) : null}
        {scanner}{children}
      </FormSheet>
    </>
  );
}

/** One inline form the answer is waiting on (web: InlineCaptureCard). The server re-validates every answer. */
export function CaptureCard(props: CaptureCardProps) {
  const { form } = props;
  if (props.sheet && !wantsSheet(form)) return <CaptureCard {...props} sheet={undefined} />;
  if (form.kind === 'editor') return <EditorCard {...props} form={form} />;
  return <FieldsCard {...props} form={form} />;
}

/** Some server forms ask for a day as text and say how to type it; the calendar writes it that way. */
const TYPED_DAY = /^Use YYYY-MM-DD\.?$/i;

/** "Optional." is said once, by where the field is. */
const withoutOptional = (help?: string | null) => help?.replace(/^Optional\b[.:]?\s*(\p{L})?/iu, (_, letter?: string) => (letter ?? '').toUpperCase()) || undefined;
/** A field that is one calendar day, whichever way the server asks for it. */
const isDay = (f: CaptureField) => (f.inputSchema.type === 'SHORT_TEXT' && TYPED_DAY.test(f.helpText?.trim() ?? ''))
  || (f.inputSchema.type === 'APPROXIMATE_DATE' && f.inputSchema.allowedPrecisions?.length === 1 && f.inputSchema.allowedPrecisions[0] === 'EXACT_DATE' && !withoutOptional(f.helpText));
/** Room for two dates on one line, at the size the person reads at. */
function useTwoAcross() {
  const { width, fontScale } = useWindowDimensions();
  return width >= 360 && fontScale <= 1.2;
}

type DocumentField = CaptureField & { inputSchema: Extract<CaptureField['inputSchema'], { type: 'DOCUMENT_MULTI_SELECT' }> };

/**
 * A document picker that can also keep a new file (web AttachEvidenceControl, store HOME_RECORDS). The file becomes a
 * household Home Record as soon as it is uploaded and is selected in the field; the form is still sent as usual.
 */
function DocumentUpload({ field, values, current, onChange, onBusy, theme, disabled, onUploaded }: {
  field: DocumentField; values: Values; current: string[]; onChange(v: string[]): void; onBusy(busy: boolean): void;
  theme: Theme; disabled?: boolean; onUploaded(option: { value: string; label: string }): void;
}) {
  const propertyId = useUploadHome();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [menu, setMenu] = useState(false);
  const alive = useRef(true);
  const running = useRef(false);
  useEffect(() => () => { alive.current = false; }, []);
  const files = useFilePick({ purpose: 'save', onFile: file => void send(file), onProblem: picked => { setError(picked.problem ?? null); setSettings(!!picked.settings); } });
  const plan = uploadPlan(field.inputSchema, field.label, values, current.length);
  if (!plan) return null;
  if (!propertyId) return <Text style={[styles.note, { color: theme.muted }]}>Uploading a new document is not available here.</Text>;

  const send = async (file: PickedFile) => {
    // One upload at a time, checked before any await, so a double tap keeps one file.
    if (running.current) return;
    running.current = true;
    setUploading(true); setError(null); onBusy(true);
    let prepared: Awaited<ReturnType<typeof prepareUpload>> | null = null;
    try {
      prepared = await prepareUpload(file, nativeMedia);
      // The same prepared bytes go out on a resend, so Home Records recognises them and keeps the file once.
      const outcome = await uploadRecord(api.homeRecords, propertyId, prepared, plan);
      if (!alive.current) return;
      if (outcome.kind === 'failed') { setError(outcome.message); return; }
      onUploaded({ value: outcome.recordId, label: prepared.name });
      onChange(withUploaded(current, outcome.recordId, field.inputSchema.maxItems));
    } catch (caught) {
      if (alive.current) setError(caught instanceof UploadRejected ? caught.message : 'The file could not be uploaded. Try again.');
    } finally {
      running.current = false;
      if (prepared?.temporary) await nativeMedia.remove(prepared.uri).catch(() => undefined);
      if (alive.current) setUploading(false);
      onBusy(false);
    }
  };
  const choose = (source: PickSource) => {
    setMenu(false);
    setError(null);
    setSettings(false);
    void files.choose(source);
  };
  const blocked = disabled || uploading || Boolean(plan.blockedReason);
  return (
    <View style={styles.gap}>
      {files.review}
      {plan.notice ? <Text style={[styles.note, { color: theme.muted }]}>{plan.notice}</Text> : null}
      {plan.blockedReason ? <Text style={[styles.note, { color: theme.muted }]}>{plan.blockedReason}</Text> : null}
      <Btn theme={theme} label={uploading ? 'Uploading…' : plan.label} disabled={blocked} onPress={() => setMenu(m => !m)} />
      {menu && !blocked ? (
        <View style={styles.options}>
          <Choice theme={theme} label="Take a photo" selected={false} onPress={() => choose('camera')} />
          <Choice theme={theme} label="Choose a photo" selected={false} onPress={() => choose('library')} />
          <Choice theme={theme} label="Browse files" selected={false} onPress={() => choose('file')} />
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{error}</Text> : null}
      {error && settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
    </View>
  );
}

/** The unit, unless the name already says it. */
const unitAfter = (unit: string | undefined, label: string) => {
  if (!unit || unit === 'year' || label.toLowerCase().includes(unit.toLowerCase())) return undefined;
  if (/^USD\/month$/i.test(unit)) return '$/mo';
  if (/^USD\/year$/i.test(unit)) return '$/yr';
  return unit;
};

const stepCount = (text: string, up: boolean, by: number) => String(Math.max(0, (Number(text) || 0) + (up ? by : -by)));

const SQ_FT_PER_ACRE = 43560;
/** A lot is known in acres as often as in square feet. It is recorded in square feet either way. */
function LotRow({ label, value, onChange, disabled, ...row }: { label: string; value: string; onChange(v: string): void; disabled?: boolean; first: boolean; note?: string | null; problem?: string | null; view?: Ref<FieldView>; theme: Theme }) {
  const [acres, setAcres] = useState<string | null>(null);
  const typed = (text: string) => {
    setAcres(text);
    const n = Number(text);
    onChange(text.trim() && Number.isFinite(n) ? String(Math.round(n * SQ_FT_PER_ACRE)) : text.trim());
  };
  const sqFt = Number(value.replace(/,/g, ''));
  return (
    <View>
      <TextRow {...row} name={<RowName theme={row.theme} label={label} />} short label={label} value={acres ?? value} onChange={acres === null ? onChange : typed} disabled={disabled} maxLength={16}
        after={acres === null ? 'sq ft' : 'acres'} placeholder="Optional" keyboard="decimal-pad" note={acres !== null && value && sqFt > 0 ? `${sqFt.toLocaleString('en-US')} sq ft` : row.note} />
      <Btn theme={row.theme} kind="quiet" label={acres === null ? 'Use acres' : 'Use square feet'} disabled={disabled}
        onPress={() => setAcres(acres === null ? (value && sqFt > 0 ? String(Math.round((sqFt / SQ_FT_PER_ACRE) * 100) / 100) : '') : null)} />
    </View>
  );
}

function FieldControl({ field, value, onChange, allowNotSure, theme, disabled, problem, values = {}, onBusy = () => undefined, compact, stepper, card, listed, hideLabel, ref }: {
  /** A row of a card, and whether it is the first. Left out: on the page. */
  card?: 'first' | 'next';
  /** One of many questions with the same answers: a line each. */
  listed?: boolean;
  /** The card's own title already asks this single field's question. */
  hideLabel?: boolean;
  ref?: Ref<FieldView>; field: CaptureField; value: unknown; onChange(v: unknown): void; allowNotSure: boolean; theme: Theme; disabled?: boolean; problem?: string;
  /** The whole form's values (an upload's record type can depend on another answer). */
  values?: Values;
  /** True while a document is uploading, so the form is not sent without it. */
  onBusy?(busy: boolean): void;
  /** A number tried up and down, so it has buttons for that. */
  stepper?: boolean;
  /** It shares its line with another date. */
  compact?: boolean;
}) {
  // Files uploaded from this field, shown as choices beside the server's list until the next answer lists them.
  const [uploaded, setUploaded] = useState<Array<{ value: string; label: string }>>([]);
  const s = field.inputSchema;
  const text = typeof value === 'string' ? value : '';
  const rowRoom = useRoomForRows();
  /** An answer that can be left blank is taken back by pressing it again. */
  const pick = (answer: unknown) => onChange(!field.required && value === answer ? undefined : answer);
  // A count of rooms is quicker to step than to type.
  const counted = 'unit' in s && (s.unit === 'bedrooms' || s.unit === 'bathrooms');
  const typedDay = s.type === 'SHORT_TEXT' && TYPED_DAY.test(field.helpText?.trim() ?? '');
  const narrow = narrowed(s, values);
  const offersNotSure = allowNotSure && s.type !== 'APPROXIMATE_DATE' && !(s.type === 'BOOLEAN' && s.unknownLabel)
    && !(s.type === 'SINGLE_SELECT' && s.options.some(o => o.value === 'UNKNOWN' || o.value === 'NOT_SURE'));
  const notSure = offersNotSure ? (
    value === null
      ? <Text style={[styles.note, card && styles.inCard, { color: theme.muted }]}>Marked as not sure. Choose or type an answer to change it.</Text>
      : <Btn theme={theme} kind="quiet" label="I’m not sure" hint={`Mark ${field.label} as not sure`} disabled={disabled} onPress={() => onChange(null)} />
  ) : null;
  if (card) {
    const shared = { first: card === 'first', note: typedDay ? null : withoutOptional(field.helpText), problem, view: ref, theme };
    const grow = <RowName grow theme={theme} label={field.label} required={field.required} />;
    const line = (() => {
      if (s.type === 'BOOLEAN' && !s.unknownLabel && rowRoom && s.trueLabel.length + s.falseLabel.length <= 8) {
        return <FormRow line {...shared}><YesNoRow name={grow} label={field.label} value={value} yes={s.trueLabel} no={s.falseLabel} optional={!field.required} disabled={disabled} theme={theme} onChange={onChange} /></FormRow>;
      }
      const compactSegment = (lbl: string) => {
        if (s.type !== 'SINGLE_SELECT') return lbl;
        if (s.options.length === 2 && lbl.includes(' / ')) return lbl.split(' / ')[0];
        return s.options.length >= 4 ? lbl.replace(/\bmonths\b/i, 'mo').replace(/\byears\b/i, 'yr') : lbl;
      };
      if (s.type === 'SINGLE_SELECT' && field.required && !narrow && !listed && rowRoom && s.options.length >= 2 && s.options.length <= 4 && s.options.every(o => compactSegment(o.label).length <= 10)) {
        return (
          <FormRow {...shared} name={<RowName theme={theme} label={field.label} required={field.required} />}>
            <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={[styles.segmentTrack, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
              {s.options.map(o => {
                const selected = text === o.value;
                return (
                  <Pressable key={o.value} accessibilityRole="radio" accessibilityLabel={o.label}
                    accessibilityState={{ selected, disabled: !!disabled }} disabled={disabled}
                    onPress={() => { haptics.choose(); onChange(o.value); }}
                    style={[styles.segment, selected && { backgroundColor: theme.surface, borderColor: theme.brand, borderWidth: 1 }, { opacity: disabled ? 0.5 : 1 }]}>
                    <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={[styles.segmentText, { color: selected ? theme.onTint : theme.muted, fontWeight: selected ? '600' : '500' }]}>
                      {compactSegment(o.label)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </FormRow>
        );
      }
      if (s.type === 'SINGLE_SELECT' && !narrow && !listed && /\bfloor\b/i.test(field.label) && s.options.length > 4) {
        const quick = s.options.slice(0, 4);
        const quickLabel = (lbl: string) => lbl.replace(/^Ground floor \(first floor\)$/i, '1st floor').replace(/^Second floor$/i, '2nd floor').replace(/^Third floor$/i, '3rd floor');
        const inQuick = quick.some(o => o.value === text);
        return (
          <FormRow {...shared} name={<RowName theme={theme} label={field.label} required={field.required} />}>
            <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
              {quick.map(o => <Choice key={o.value} theme={theme} label={quickLabel(o.label)} selected={text === o.value} disabled={disabled} onPress={() => pick(o.value)} />)}
            </View>
            <ChoiceField label={field.label} options={s.options} chosen={text && !inQuick ? [text] : []} placeholder="More floors…" disabled={disabled} onToggle={onChange} />
          </FormRow>
        );
      }
      if (s.type === 'SINGLE_SELECT' && !narrow && !listed && s.options.length > CHOICES_IN_ROW
        && ((s.options.length <= 10 && s.options.every(o => o.label.length <= 14)) || (s.options.length <= 6 && s.options.every(o => o.label.length <= 22)))) {
        return (
          <FormRow {...shared} name={<RowName theme={theme} label={field.label} required={field.required} />}>
            <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
              {s.options.map(o => <Choice key={o.value} theme={theme} label={o.label} selected={text === o.value} disabled={disabled} onPress={() => pick(o.value)} />)}
            </View>
          </FormRow>
        );
      }
      if (s.type === 'SINGLE_SELECT' && (narrow || listed || s.options.length > CHOICES_IN_ROW)) {
        return <FormRow line {...shared}><ChoiceField row={grow} label={field.label} options={narrow?.all ?? s.options} fitting={narrow?.fitting} chosen={text ? [text] : []} disabled={disabled} onToggle={onChange} /></FormRow>;
      }
      if (typedDay && !compact) return <FormRow line {...shared}><DateField row={grow} label={field.label} value={text} onChange={onChange} disabled={disabled} /></FormRow>;
      if (s.type === 'APPROXIMATE_DATE' && !compact && s.allowedPrecisions?.length === 1 && s.allowedPrecisions[0] === 'EXACT_DATE') {
        return <FormRow line {...shared}><DateField row={grow} min={firstEndDay(field.key, key => values[key])} label={field.label} past={s.allowFuture === false} disabled={disabled} onChange={v => onChange({ precision: 'EXACT_DATE', value: v })}
          value={value && typeof value === 'object' && !Array.isArray(value) ? (value as ApproximateDate).value ?? '' : ''} /></FormRow>;
      }
      const number = s.type === 'INTEGER' || s.type === 'DECIMAL' || s.type === 'NUMBER' || s.type === 'MONEY';
      if (number && 'unit' in s && s.unit === 'sq ft' && /^lot\b/i.test(field.label)) return <LotRow {...shared} label={field.label} value={text} onChange={v => onChange(v)} disabled={disabled} />;
      if (number && counted && rowRoom) {
        const nudge = (up: boolean) => (
          <Pressable accessibilityRole="button" accessibilityLabel={`${up ? 'More' : 'Less'}: ${field.label}`} disabled={disabled}
            onPress={() => { haptics.choose(); onChange(stepCount(text, up, 'unit' in s && s.unit === 'bathrooms' ? 0.5 : 1)); }}
            style={({ pressed }) => [styles.nudgeCompact, { borderColor: theme.control, backgroundColor: theme.surface, opacity: disabled ? 0.5 : pressed ? 0.6 : 1 }]}>
            <Text maxFontSizeMultiplier={1.4} style={[styles.nudgeCompactText, { color: theme.brand }]}>{up ? '+' : '−'}</Text>
          </Pressable>
        );
        return (
          <FormRow line {...shared}>
            <View style={styles.stepperRow}>
              {grow}
              <View style={styles.stepperControls}>
                {nudge(false)}
                <TextInput accessibilityLabel={field.label} value={text} onChangeText={onChange} editable={!disabled}
                  keyboardType={s.type === 'INTEGER' ? 'number-pad' : 'decimal-pad'} placeholder="0" placeholderTextColor={theme.muted} maxLength={5}
                  style={[styles.stepperValue, { color: theme.text }]} />
                {nudge(true)}
              </View>
            </View>
          </FormRow>
        );
      }
      if (typedDay || (number ? stepper || counted : s.type !== 'SHORT_TEXT' && s.type !== 'LONG_TEXT' && s.type !== 'TIME')) return null;
      const dollars = inUSD(field);
      const label = dollars ? inDollars(field.label) : field.label;
      // Long enough for a sentence, so it takes the full width and grows with what is typed instead of scrolling sideways.
      const sentence = s.type === 'SHORT_TEXT' && s.maxLength >= 300 && !/e-?mail/i.test(field.label);
      const isYear = s.type === 'INTEGER' && (/\byear\b/i.test(field.label) || (('min' in s && typeof s.min === 'number' && s.min >= 1000) && ('max' in s && typeof s.max === 'number' && s.max <= 2999)));
      const numericHint = field.key === 'currentMortgageBalanceUsd' ? 'e.g. 420,000'
        : field.key === 'interestRatePct' || field.key === 'targetRatePct' ? 'e.g. 6.5'
        : field.key === 'remainingTermYears' ? 'e.g. 25'
        : field.key === 'closingCostAmount' ? 'e.g. 6,000'
        : field.key === 'monthlyPaymentUsd' ? 'Optional (e.g. 2,700)'
        : field.key === 'taxYear' ? String(new Date().getFullYear())
        : field.key === 'totalAssessedValue' ? 'e.g. 550,000'
        : field.key === 'taxRatePercent' ? 'e.g. 1.18'
        : field.key === 'billAmount' ? 'e.g. 6,500'
        : field.key === 'parcelId' ? 'e.g. 154-22-018' : null;
      return <TextRow {...shared} amount={dollars} name={<RowName theme={theme} label={label} required={field.required} />} short={label.length <= NAME_FITS} label={field.label} value={text} onChange={onChange} disabled={disabled}
        multiline={s.type === 'LONG_TEXT' || sentence} grows maxLength={isYear ? 4 : number ? 16 : s.type === 'TIME' ? 9 : 'maxLength' in s ? s.maxLength : undefined} after={number && !dollars && 'unit' in s ? unitAfter(s.unit, field.label) : undefined}
        placeholder={s.type === 'TIME' ? 'e.g. 2:30 PM' : isYear ? 'e.g. 2008' : numericHint ?? (field.required ? 'Required' : 'Optional')}
        keyboard={s.type === 'INTEGER' ? 'number-pad' : number ? 'decimal-pad' : s.type === 'TIME' ? 'numbers-and-punctuation' : 'default'} />;
    })();
    const usual = suggested(s, values);
    const quickWork = !usual.length && s.type === 'SHORT_TEXT' && /^what work is it for\??$/i.test(field.label) ? ['Repair', 'Replacement', 'Install', 'Inspection'] : [];
    const thisYear = new Date().getFullYear();
    const quickPresets: Array<{ label: string; value: string }> = !usual.length && !quickWork.length
      ? s.type === 'TIME' ? ['9:00 AM', '10:00 AM', '11:00 AM', '1:00 PM', '2:00 PM', '3:00 PM', '4:00 PM'].map(t => ({ label: t, value: t }))
      : field.key === 'remainingTermYears' ? [{ label: '15 yrs', value: '15' }, { label: '20 yrs', value: '20' }, { label: '25 yrs', value: '25' }, { label: '30 yrs', value: '30' }]
      : field.key === 'closingCostAmount' ? [{ label: '$3,000', value: '3000' }, { label: '$5,000', value: '5000' }, { label: '$6,000', value: '6000' }, { label: '$8,000', value: '8000' }]
      : field.key === 'taxYear' ? [thisYear, thisYear - 1, thisYear - 2].map(y => ({ label: String(y), value: String(y) }))
      : [] : [];
    const chips = usual.length ? usual : quickWork;
    if (line && (chips.length || quickPresets.length)) {
      return <View>{line}<View accessibilityLabel={`Common answers for ${field.label}`} style={[styles.options, styles.inCard]}>
        {chips.map(o => <Choice key={o} theme={theme} label={o} selected={text.trim().toLowerCase() === o.toLowerCase()} disabled={disabled} onPress={() => onChange(text === o ? '' : o)} />)}
        {quickPresets.map(o => <Choice key={o.value} theme={theme} label={o.label} selected={text.replace(/,/g, '').trim() === o.value} disabled={disabled} onPress={() => onChange(text.replace(/,/g, '').trim() === o.value ? '' : o.value)} />)}
      </View></View>;
    }
    if (line) return notSure ? <View>{line}{notSure}</View> : line;
  }
  let control: React.ReactNode = null;
  switch (s.type) {
    case 'BOOLEAN':
      control = (
        <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
          {s.unknownLabel ? <Choice theme={theme} label={/^use current settings$/i.test(s.unknownLabel) ? 'Current' : s.unknownLabel} selected={value === null} disabled={disabled} onPress={() => onChange(null)} /> : null}
          <Choice theme={theme} label={s.trueLabel} selected={value === true} disabled={disabled} onPress={() => pick(true)} />
          <Choice theme={theme} label={s.falseLabel} selected={value === false} disabled={disabled} onPress={() => pick(false)} />
        </View>
      );
      break;
    case 'SINGLE_SELECT': {
      const inlinePills = !narrow && (s.options.length <= CHOICES_ON_PAGE || (!card && s.options.length <= 10 && s.options.every(o => o.label.length <= 22)));
      control = narrow ? <ChoiceField label={field.label} options={narrow.all} fitting={narrow.fitting} chosen={text ? [text] : []} disabled={disabled} onToggle={onChange} /> : !inlinePills ? <ChoiceField label={field.label} options={s.options} chosen={text ? [text] : []} disabled={disabled} onToggle={onChange} /> : (
        <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
          {s.options.map(o => <Choice key={o.value} theme={theme} label={/^use current settings$/i.test(o.label) ? 'Current' : o.label} selected={value === o.value} disabled={disabled} onPress={() => pick(o.value)} />)}
        </View>
      );
      break;
    }
    case 'MULTI_SELECT':
    case 'DOCUMENT_MULTI_SELECT': {
      const current = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
      const choices = [...s.options, ...uploaded.filter(u => !s.options.some(o => o.value === u.value))];
      const toggle = (v: string) => onChange(current.includes(v) ? current.filter(c => c !== v) : [...current, v].slice(0, s.maxItems));
      control = (
        <View style={styles.gap}>
          {choices.length > CHOICES_ON_PAGE ? <ChoiceField multiple max={s.maxItems} label={field.label} options={choices} chosen={current} disabled={disabled} onToggle={toggle} /> : (
            <View accessibilityLabel={field.label} style={styles.options}>
              {choices.map(o => <Choice key={o.value} multiple theme={theme} label={o.label} selected={current.includes(o.value)} disabled={disabled} onPress={() => toggle(o.value)} />)}
            </View>
          )}
          {s.type === 'DOCUMENT_MULTI_SELECT' ? (
            <DocumentUpload theme={theme} field={field as DocumentField} values={values} current={current} disabled={disabled}
              onBusy={onBusy} onChange={onChange} onUploaded={option => setUploaded(list => [...list.filter(u => u.value !== option.value), option])} />
          ) : null}
          {s.type === 'DOCUMENT_MULTI_SELECT' && current.length ? (
            <Text style={[styles.note, { color: theme.muted }]}>{current.length} document{current.length === 1 ? '' : 's'} selected</Text>
          ) : null}
        </View>
      );
      break;
    }
    case 'INTEGER':
    case 'DECIMAL':
    case 'NUMBER':
    case 'MONEY': {
      const dollars = inUSD(field);
      const nudge = (up: boolean) => (
        <Pressable accessibilityRole="button" accessibilityLabel={`${up ? 'More' : 'Less'}: ${field.label}`} disabled={disabled} onPress={() => { haptics.choose(); onChange(counted ? stepCount(text, up, s.unit === 'bathrooms' ? 0.5 : 1) : nudged(text, up, s)); }}
          style={({ pressed }) => [styles.nudge, { borderColor: theme.control, backgroundColor: theme.surface, opacity: disabled ? 0.5 : pressed ? 0.6 : 1 }]}>
          <Text maxFontSizeMultiplier={1.4} style={[styles.nudgeText, { color: theme.brand }]}>{up ? '+' : '−'}</Text>
        </Pressable>
      );
      control = (
        <View style={styles.row}>
          {stepper || counted ? nudge(false) : null}
          {dollars ? <Text style={[styles.small, { color: theme.muted }]}>$</Text> : null}
          <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled} amount={dollars}
            keyboard={s.type === 'INTEGER' ? 'number-pad' : 'decimal-pad'} maxLength={16} />
          {!dollars && unitAfter(s.unit, field.label) ? <Text style={[styles.small, { color: theme.muted }]}>{s.unit}</Text> : null}
          {stepper || counted ? nudge(true) : null}
        </View>
      );
      break;
    }
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
      control = typedDay ? <DateField compact={compact} label={field.label} value={text} onChange={onChange} disabled={disabled} /> : <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled}
        multiline={s.type === 'LONG_TEXT'} maxLength={s.maxLength} />;
      break;
    case 'TIME':
      control = <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled}
        keyboard="numbers-and-punctuation" placeholder="e.g. 2:30 PM" maxLength={9} />;
      break;
    case 'APPROXIMATE_DATE': {
      const allowed = (s.allowedPrecisions ?? DATE_PRECISIONS.map(p => p.value)).filter(p => allowNotSure || p !== 'UNKNOWN');
      const current = value && typeof value === 'object' && !Array.isArray(value) ? value as ApproximateDate : { precision: allowed[0] ?? 'EXACT_DATE' };
      control = <ApproxDate theme={theme} label={field.label} value={current} precisions={allowed} onChange={onChange} disabled={disabled} past={s.allowFuture === false} min={firstEndDay(field.key, key => values[key])} compact={compact} />;
      break;
    }
  }
  if (card) {
    return <FormRow first={card === 'first'} theme={theme} view={ref} problem={problem} note={typedDay ? null : field.helpText} name={<RowName theme={theme} label={field.label} required={field.required} />}>{control}{notSure}</FormRow>;
  }
  return (
    <View ref={ref} collapsable={false} style={styles.field}>
      {hideLabel || /^answer$/i.test(field.label) ? null : <Text style={[styles.label, { color: theme.text }]}>{field.label}{field.required ? ' *' : ''}</Text>}
      {field.helpText && !typedDay ? <Text style={[styles.note, { color: theme.muted }]}>{field.helpText}</Text> : null}
      {control}
      {notSure}
      {problem ? <Text style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}
    </View>
  );
}

function Consent({ request, value, onChange, theme, disabled }: {
  request: CaptureForm['request']; value: boolean; onChange(v: boolean): void; theme: Theme; disabled?: boolean;
}) {
  const label = request.confirmationText ?? 'I confirm this information can be saved to the home record.';
  return (
    <View style={[styles.consent, { backgroundColor: value ? theme.tint : theme.subtle, borderColor: value ? theme.brand : theme.border }]}>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled} />
      <Text style={[styles.small, { color: theme.text, flex: 1 }]}>{label}</Text>
    </View>
  );
}

/** The optional fields that can wait, behind one line that says what they are. */
export function More({ fields, open, onToggle, theme, children }: { fields: Array<{ label: string }>; open: boolean; onToggle(): void; theme: Theme; children: ReactNode }) {
  if (!fields.length) return null;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel="Additional details" accessibilityHint={named(fields)} onPress={onToggle}
        style={({ pressed }) => [styles.more, { opacity: pressed ? 0.6 : 1 }]}>
        <View style={styles.settledWords}>
          <Text style={[styles.section, { color: theme.brand }]}>Additional details</Text>
          {open ? null : <Text style={[styles.note, { color: theme.muted }]}>{named(fields)}</Text>}
        </View>
        <Icon name={open ? 'up' : 'down'} size={18} color={theme.brand} />
      </Pressable>
      {open ? children : null}
    </>
  );
}

function FieldsCard({ form, work, onAct, onCheckAgain, sheet, opener, notice }: CaptureCardProps & { form: Extract<CaptureForm, { kind: 'fields' | 'select-create' }> }) {
  const theme = useTheme();
  const { request } = form;
  const [values, setValues] = useState<Values>(form.initial);
  const [consent, setConsent] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [uploading, setUploading] = useState(0);
  const { page, fieldRef, inputRef, jumpTo } = useJump();
  const twoAcross = useTwoAcross();
  const [more, setMore] = useState(false);
  const area = request.captureKey === AREA_FORM;
  // Every detail of an area is optional, and each is worth seeing.
  const away = useMemo(() => (sheet && !area ? tucked(form.fields, form.initial, IN_VIEW[request.captureKey]) : new Set<string>()), [sheet, form, area]);
  const together = sharedChoice(form.fields);
  const [everyone, setEveryone] = useState<string | null>(null);
  const forAll = (who: string) => {
    setEveryone(who);
    // Only what is still open, or was filled in this way before: an answer given by hand stays.
    setValues(c => ({ ...c, ...Object.fromEntries((together?.keys ?? []).filter(key => !c[key] || c[key] === everyone).map(key => [key, who])) }));
  };
  const busy = isBusy(work);
  const live = sheet ? request.about?.itemId : undefined;
  const fields = activeFields(form.fields, values);
  const problems = formProblems(form.fields, values, request.allowNotSure);
  const missing = Object.keys(problems).length > 0;
  const consentNeeded = needsSensitiveConsent(request);
  const nothing = area && !missing && !Object.values(buildAnswer(form, values)).some(v => !(Array.isArray(v) && !v.length));
  /** What the notice is about: it goes once something is changed. */
  const [sent, setSent] = useState<Values>(form.initial);
  const submit = (answer: Record<string, unknown>) => { setSent(values); onAct('captures', captureBody(request, answer, consentNeeded ? consent : undefined)); };
  const save = () => {
    setAttempted(true);
    if (busy || uploading > 0) return;
    if (missing) {
      const first = ordered.find(f => problems[f.key])?.key;
      if (first && away.has(first)) setMore(true);
      return jumpTo(first, first && problems[first]);
    }
    if (consentNeeded && !consent) return;
    if (nothing) return;
    submit(buildAnswer(form, values));
  };
  /** What a label said goes into its fields, shown even when they were waiting out of sight. */
  const fillIn = (read: Record<string, string>) => { setValues(c => ({ ...c, ...read })); if (Object.keys(read).some(key => away.has(key))) setMore(true); };
  // In the order they are on the page.
  const ordered = [...(form.kind === 'fields' ? form.groups : []).flatMap(g => fields.filter(f => g.fieldKeys.includes(f.key))), ...fields];
  // A missing required value is shown once they try to save; a malformed value is shown as soon as it is typed.
  const waiting = (key: string) => { const field = fields.find(f => f.key === key); return !!field && isMissing(field, values[key]); };
  const shownProblem = (key: string) => (problems[key] && (attempted || !waiting(key)) ? problems[key] : undefined);
  // Its answers go to a review of what changes, where "not sure" and blank are the same thing.
  const blankIsFine = !!sheet && (area || request.captureKey === 'INVENTORY_ITEM_COMPLETE_DETAILS');
  const loneInline = !sheet && fields.length === 1;
  const repeatsTitle = (text?: string | null) => {
    if (!text) return false;
    const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(w => w.length > 3 && !/^(?:what|does|this|that|your|with|from)$/.test(w));
    const a = words(request.title);
    const b = words(text);
    return b.length > 0 && b.every(w => a.some(x => x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))));
  };
  const control = (field: CaptureField, place: { first?: boolean; compact?: boolean; listed?: boolean } = {}) => {
    const { compact } = place;
    return <TypingContext.Provider key={field.key} value={inputRef(field.key)}><FieldControl card={sheet ? (place.first ? 'first' : 'next') : undefined} listed={place.listed} hideLabel={loneInline && repeatsTitle(field.label)} ref={fieldRef(field.key)} compact={compact} field={away.has(field.key) || compact ? { ...field, helpText: withoutOptional(field.helpText) } : field} value={values[field.key]} allowNotSure={request.allowNotSure && !(blankIsFine && !field.required)} theme={theme} disabled={busy}
      problem={shownProblem(field.key)} stepper={!!live} onChange={v => setValues(c => withSuggestion(field, v, c))}
      values={values} onBusy={on => setUploading(n => Math.max(0, n + (on ? 1 : -1)))} /></TypingContext.Provider>;
  };
  const lay = (list: CaptureField[]) => {
    const laid = choiceRuns(list, f => !!sheet && twoAcross && isDay(f), request.allowNotSure && !blankIsFine).flatMap((run, i) => {
      if (run.kind === 'one') return [control(run.field, { first: i === 0 })];
      if (run.kind === 'pair') return [<View key={run.fields[0].key} style={[styles.pair, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>{run.fields.map(f => <View key={f.key} style={styles.half}>{control(f, { first: true, compact: true })}</View>)}</View>];
      return run.fields.map((f, n) => control(f, { first: i === 0 && n === 0, listed: true }));
    });
    return !laid.length ? null : sheet ? <FormCard theme={theme}>{laid}</FormCard> : laid;
  };
  const grouped = form.kind === 'fields' && form.groups.length > 0;
  const inGroups = new Set(grouped ? form.groups.flatMap(g => g.fieldKeys) : []);
  const loose = fields.filter(f => !inGroups.has(f.key));
  const repeats = request.captureKey === 'MAINTENANCE_TASK_INPUTS' ? repeatsLine(values) : null;
  const extra = [...ordered.filter(f => inGroups.has(f.key)), ...loose].filter((f, i, all) => away.has(f.key) && all.indexOf(f) === i);
  const picks = form.kind === 'select-create' && form.options.length > 0;
  const label = form.kind === 'select-create' ? form.createLabel : saveLabelOf(request);

  return (
    <Shell sheet={sheet} opener={opener} form={form} page={page} pinned={live ? <WhatIfResult itemId={live} answer={missing ? null : buildAnswer(form, values)} /> : null} scan={scanFor(form)} theme={theme} title={request.title} touched={!sameValues(values, form.initial)} busy={busy} onAct={onAct}
      status={<>
        {notice && !busy && sameValues(values, sent) ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{notice}</Text> : null}
        {attempted && nothing ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fill in at least one detail to continue.</Text> : null}
        {attempted && missing ? (
          <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>
            {Object.keys(problems).some(key => problems[key] && waiting(key)) ? 'Fill in the marked details to continue.' : 'Fix the marked details to continue.'}
          </Text>
        ) : null}
        {/* What was wrong with the last answer goes once it is changed. */}
        <WorkStatus work={work?.state === 'error' && !sameValues(values, sent) ? undefined : work} onCheckAgain={onCheckAgain} theme={theme} />
      </>}
      footer={<>
        <Btn theme={theme} wide kind="primary" label={uploading > 0 ? 'Uploading…' : label} disabled={busy || uploading > 0 || (consentNeeded && !consent)} onPress={save} />
        {request.skippable ? (
          <Btn theme={theme} wide kind="quiet" label="Skip for now" disabled={busy} hint="Nothing is saved. Ask moves to the next question."
            onPress={() => onAct('captures', captureBody(request, { $skip: true }))} />
        ) : null}
      </>}>
      {sheet && fillsFromLabel(request.captureKey, form.fields) ? <LabelFill theme={theme} fields={form.fields} values={values} disabled={busy} onFill={fillIn} /> : null}
      {!area && isNews(request.question, request.title) && !(loneInline && repeatsTitle(request.question)) && !(sheet && saysNothingNew(request.about ? request.question.replace(request.about.name, '') : request.question)) ? <Text style={[styles.small, { color: theme.text }]}>{request.question}</Text> : null}
      {isNews(request.helpText, request.title, request.question) ? <Text style={[styles.note, { color: theme.muted }]}>{request.helpText?.replace(/\band are not sent to an LLM\b/i, 'and stay private to your home record')}</Text> : null}
      {blankIsFine && !area && !/\b(?:blank|not sure)\b/i.test(`${request.question ?? ''} ${request.helpText ?? ''}`) ? <Text style={[styles.note, { color: theme.muted }]}>Leave anything you’re not sure about blank.</Text> : null}
      {/* The server asks for the tick on picking an existing record too, so it comes before the choices. */}
      {consentNeeded && picks ? <Consent request={request} value={consent} onChange={setConsent} theme={theme} disabled={busy} /> : null}
      {form.kind === 'select-create' && form.options.length > 0 ? (
        <View style={styles.gap}>
          <Text style={[styles.label, { color: theme.muted }]}>{form.selectLabel}</Text>
          {form.options.map(o => (
            <PickRow key={o.id} theme={theme} label={o.label} detail={o.description?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, day => dateWords(day))} disabled={busy || (consentNeeded && !consent)}
              onPress={() => submit({ mode: 'SELECT', entityId: o.id })} />
          ))}
          <Text style={[styles.label, { color: theme.muted }]}>{form.createLabel}</Text>
        </View>
      ) : null}
      {together ? (
        <View style={styles.gap}>
          <Text accessibilityRole="header" style={[styles.section, { color: theme.text }]}>{together.heading}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={together.heading} style={styles.options}>
            {together.options.map(o => <Choice key={o.value} theme={theme} label={o.label} selected={everyone === o.value} disabled={busy} onPress={() => forAll(o.value)} />)}
          </View>
          <Text style={[styles.note, { color: theme.muted }]}>Fills in the list below. Change any that are different before you continue.</Text>
        </View>
      ) : null}
      {grouped ? form.groups.map(group => {
        const groupFields = fields.filter(f => group.fieldKeys.includes(f.key) && !away.has(f.key));
        if (!groupFields.length) return null;
        return (
          <View key={group.id} style={styles.gap}>
            <Text accessibilityRole="header" style={[styles.section, { color: theme.text }]}>{group.title}</Text>
            {group.description ? <Text style={[styles.note, { color: theme.muted }]}>{group.description}</Text> : null}
            {lay(groupFields)}
          </View>
        );
      }) : null}
      {lay(loose.filter(f => !away.has(f.key)))}
      {repeats ? <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.muted }]}>{repeats}</Text> : null}
      <More theme={theme} fields={extra} open={more} onToggle={() => setMore(m => !m)}>{lay(extra)}</More>
      {live && !sameValues(values, form.initial) ? <Btn theme={theme} wide kind="quiet" label="Start over with the recorded numbers" disabled={busy} onPress={() => setValues(form.initial)} /> : null}
      {consentNeeded && !picks ? <Consent request={request} value={consent} onChange={setConsent} theme={theme} disabled={busy} /> : null}
    </Shell>
  );
}

const WORTH_HEADINGS = 7;
type Entered = { values: Record<string, string>; /** The fields a choice filled in, which another choice may change. What a person answered is never among them. */ filled: ReadonlySet<string> };
/** One answer, and what it says about another field unless the person has answered that one themselves. */
function answered({ values, filled }: Entered, field: EditorField, value: string): Entered {
  const next = { ...values, [field.key]: value };
  const auto = new Set(filled);
  auto.delete(field.key);
  const target = field.options?.find(o => o.fills)?.fills?.field;
  if (target && (!values[target] || auto.has(target))) {
    const fills = field.options?.find(o => o.value === value)?.fills;
    // Another thing, with no place of its own: the last one's place goes too.
    if (fills) { next[target] = fills.value; auto.add(target); } else if (auto.delete(target)) next[target] = '';
  }
  return { values: next, filled: auto };
}
/** One existing record edited as a whole (web RecordEditor): what it holds, what changed, and a save of the full record. */
function EditorCard({ form, work, onAct, onCheckAgain, sheet, opener }: CaptureCardProps & { form: Extract<CaptureForm, { kind: 'editor' }> }) {
  const theme = useTheme();
  const { editor, request } = form;
  const [{ values }, setEntered] = useState<Entered>({ values: form.initial, filled: new Set() });
  const setValues = (next: Record<string, string> | ((now: Record<string, string>) => Record<string, string>)) => setEntered(c => ({ values: typeof next === 'function' ? next(c.values) : next, filled: typeof next === 'function' ? c.filled : new Set() }));
  const [attempted, setAttempted] = useState(false);
  const [consent, setConsent] = useState(false);
  const { page, fieldRef, inputRef, jumpTo } = useJump();
  const twoAcross = useTwoAcross();
  const state = useMemo(() => editorState(form, values), [form, values]);
  const away = useMemo(() => editorTucked(editor, form.initial, request.captureKey), [editor, form.initial, request.captureKey]);
  const [more, setMore] = useState(false);
  // The next step of the same form asks other things: it starts clean, not marked as if it had already been tried.
  const step = editor.fields.map(f => f.key).join();
  const [shownStep, setShownStep] = useState(step);
  if (shownStep !== step) { setShownStep(step); setValues(form.initial); setAttempted(false); setConsent(false); setMore(false); }
  useEffect(() => { page.scroll.current?.scrollTo({ y: 0, animated: false }); }, [step, page]);
  const busy = isBusy(work);
  const consentNeeded = needsSensitiveConsent(request);
  const dirty = state.changed.size > 0;
  const blockers = Object.keys(state.problems).length;
  const label = editor.saveLabel ?? 'Continue to review';
  const inOrder = editor.sections.flatMap(s => editor.fields.filter(f => f.section === s.id && state.shown.has(f.key)));
  const save = () => {
    setAttempted(true);
    if (busy || !dirty || blockers > 0 || (consentNeeded && !consent)) {
      const first = inOrder.find(f => state.problems[f.key]);
      if (first) { if (away.has(first.key)) setMore(true); jumpTo(first.key, state.problems[first.key]); }
      return;
    }
    onAct('captures', captureBody(request, editorAnswer(form, state.normalized), consentNeeded ? consent : undefined));
  };
  const changeType = () => {
    const back = () => onAct('captures', captureBody(request, { category: '' }));
    if (!dirty) return back();
    Alert.alert('Choose another type?', 'What you entered here will be cleared.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Change type', style: 'destructive', onPress: back }]);
  };
  /** What a label said goes into its fields, shown even when they were waiting out of sight. */
  const fillIn = (read: Record<string, string>) => { setValues(c => ({ ...c, ...read })); if (Object.keys(read).some(key => away.has(key))) setMore(true); };
  /** What the server found wrong with an answer stands until that answer, or the one it depends on, changes. */
  const asSent = (key: string) => (values[key] ?? '') === (form.initial[key] ?? '');
  const problemOf = (f: EditorField) => (asSent(f.key) && (!f.requiredWith || asSent(f.requiredWith.field)) ? editor.errors?.[f.key] : undefined) ?? ((attempted || (state.normalized[f.key] && !state.problems[f.key]?.endsWith('is required.'))) ? state.problems[f.key] : undefined);
  const draw = (field: EditorField, first: boolean, half?: boolean) => {
    if (request.captureKey === 'MATERIAL_SPEC_INPUTS' && field.key === 'category' && !field.disabledReason) return (
      <FormRow key={field.key} first={first} view={fieldRef(field.key)} theme={theme} problem={problemOf(field)}>
        <MaterialTypes options={field.options ?? []} value={values.category ?? ''} disabled={busy} onChange={v => setValues(c => ({ ...c, category: v }))} />
      </FormRow>
    );
    const f = field.options ? { ...field, options: offeredOptions(field.options, undefined, key => state.normalized[key]).options } : field;
    // Something settled already is said in a line, not as a page of choices nobody can press.
    if (f.disabledReason && f.kind === 'SELECT') return (
      <FormRow key={f.key} first={first} view={fieldRef(f.key)} theme={theme} note={state.adding ? null : f.disabledReason}>
        <View style={styles.settled}>
          <View style={styles.settledWords}>
            <Text style={[styles.label, { color: theme.muted }]}>{f.label}</Text>
            <Text style={[styles.settledValue, { color: theme.text }]}>{f.options?.find(o => o.value === values[f.key])?.label ?? f.emptyLabel ?? 'Not set'}</Text>
          </View>
          {state.adding && request.captureKey === 'MATERIAL_SPEC_INPUTS' && f.key === 'category' ? <Btn theme={theme} kind="quiet" label="Change" hint="Goes back to choosing the type" disabled={busy} onPress={changeType} /> : null}
        </View>
      </FormRow>
    );
    const row = <TypingContext.Provider key={f.key} value={inputRef(f.key)}><EditorRow field={f} min={firstEndDay(f.key, key => state.normalized[key])} first={first} half={half} theme={theme} value={values[f.key] ?? ''} disabled={busy || Boolean(f.disabledReason)} view={fieldRef(f.key)} problem={problemOf(f)}
      changed={!state.adding && state.changed.has(f.key)} onChange={v => setEntered(c => answered(c, field, v))} /></TypingContext.Provider>;
    if (request.captureKey === 'MATERIAL_SPEC_INPUTS' && f.key === 'finish' && values.category === 'PAINT' && !f.disabledReason) {
      const current = (values[f.key] ?? '').trim().toLowerCase();
      return (
        <View key={f.key}>
          {row}
          <View accessibilityLabel="Common paint finishes" style={[styles.options, styles.inCard]}>
            {['Flat', 'Eggshell', 'Satin', 'Semi-gloss', 'Gloss'].map(fin => (
              <Choice key={fin} theme={theme} label={fin} selected={current === fin.toLowerCase()} disabled={busy}
                onPress={() => setEntered(c => answered(c, field, current === fin.toLowerCase() ? '' : fin))} />
            ))}
          </View>
        </View>
      );
    }
    return row;
  };
  const lay = (list: EditorField[]) => (list.length ? (
    <FormCard theme={theme}>
      {runs(list, f => !!sheet && twoAcross && f.kind === 'DATE' && !f.disabledReason && !f.helpText).flatMap((run, i) => (run.kind === 'one' ? [draw(run.field, i === 0)]
        : [<View key={run.fields[0].key} style={[styles.pair, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>{run.fields.map(f => <View key={f.key} style={styles.half}>{draw(f, true, true)}</View>)}</View>]))}
    </FormCard>
  ) : null);
  /** Under their headings only where there are enough of them to need finding. */
  const parts = (list: EditorField[]) => {
    const used = editor.sections.filter(s => list.some(f => f.section === s.id));
    if (used.length < 2 || list.length < WORTH_HEADINGS) return lay(list);
    return used.map(s => (
      <View key={s.id} style={styles.gap}>
        <Text accessibilityRole="header" style={[styles.section, { color: theme.text }]}>{s.title}</Text>
        {lay(list.filter(f => f.section === s.id))}
      </View>
    ));
  };
  const extra = inOrder.filter(f => away.has(f.key));
  return (
    <Shell sheet={sheet} opener={opener} form={form} page={page} theme={theme} title={request.title} eyebrow={state.adding ? `New ${editor.recordLabel}` : `Edit ${editor.recordLabel}`}
      touched={dirty} busy={busy} onAct={onAct}
      status={<>
        {attempted && !dirty ? <Text style={[styles.note, { color: theme.muted }]}>Nothing has changed yet.</Text> : null}
        {attempted && blockers > 0 ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fix the marked details to continue.</Text> : null}
        <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
      </>}
      footer={<>
        <Btn theme={theme} wide kind="primary" label={label} disabled={busy || (consentNeeded && !consent)} onPress={save} />
        {sheet ? null : <Btn theme={theme} wide kind="quiet" label="Cancel" disabled={busy} hint="Nothing is saved." onPress={() => onAct('cancel', {})} />}
      </>}>
      {!state.adding && fillsFromLabel(request.captureKey, editor.fields) ? <LabelFill theme={theme} fields={editor.fields} values={values} disabled={busy} onFill={fillIn} /> : null}
      {parts(inOrder.filter(f => !away.has(f.key)))}
      <More theme={theme} fields={extra} open={more} onToggle={() => setMore(m => !m)}>{parts(extra)}</More>
      {consentNeeded ? (
        <Consent request={{ ...request, confirmationText: request.confirmationText ?? 'I’m ready to review these financial details.' }}
          value={consent} onChange={setConsent} theme={theme} disabled={busy} />
      ) : null}
    </Shell>
  );
}

const styles = StyleSheet.create({
  eyebrow: { fontSize: 13, fontWeight: '700' },
  title: { ...HEADING, fontSize: 17, lineHeight: 23 },
  section: { fontSize: 16, fontWeight: '700' },
  small: { fontSize: 15, lineHeight: 21 },
  note: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '600' },
  gap: { gap: 8 },
  field: { gap: 6, paddingVertical: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  inCard: { paddingHorizontal: 14, paddingBottom: 10 },
  pair: { flexDirection: 'row', alignItems: 'flex-start' },
  half: { flex: 1 },
  more: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4, paddingVertical: 6 },
  nudge: { width: TOUCH, height: 48, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  nudgeText: { fontSize: 22, lineHeight: 26, fontWeight: '600' },
  stepperRow: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 6 },
  stepperControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nudgeCompact: { width: 38, height: 38, borderWidth: 1, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  nudgeCompactText: { fontSize: 20, lineHeight: 22, fontWeight: '600' },
  stepperValue: { minWidth: 42, height: 38, textAlign: 'center', fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  about: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, gap: 2 },
  scanBanner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1 },
  scanTitle: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  scanSub: { fontSize: 13, lineHeight: 18 },
  settled: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  settledWords: { flex: 1, gap: 2 },
  settledValue: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  segmentTrack: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  segmentText: { fontSize: 13, lineHeight: 18 },
  finish: { gap: 2, marginTop: 4 },
  consent: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10 },
});
