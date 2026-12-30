import { nudged, WhatIfResult } from './WhatIfResult';
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import type { ExecutionAction } from '../api/endpoints';
import { FormSheet } from '../ui/FormSheet';
import { haptics } from '../ui/haptics';
import { useJump, type FieldView, type FormPage } from '../ui/jumpTo';
import { Icon } from '../ui/Icon';
import { HEADING, TOUCH, useTheme, type Theme } from '../ui/theme';
import {
  activeFields, approxParts, approxText, buildAnswer, captureBody, DATE_PRECISIONS, editorAnswer, editorState, formProblems,
  narrowed, needsSensitiveConsent, saveLabelOf, stepOf, titleWithout,
  type ApproximateDate, type CaptureField, type CaptureForm, type DatePrecision, type EditorField, type Values,
} from './capture';
import { useOpenIntake } from '../intake/IntakeContext';
import type { IntakeKind } from '../intake/useIntake';
import { ChoiceField, CHOICES_ON_PAGE } from './ChoiceField';
import { DateField, dateWords, type DateGrain } from '../ui/DateField';
import { isNews } from './answerLayout';
import { choiceRuns, named, runs, saysNothingNew, tucked } from './formLayout';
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
/** What could be photographed instead of typed. A scan always adds something new, so a form that changes a record offers none. */
export const scanFor = (form: CaptureForm) => (form.kind === 'editor' || /^(?:change|edit|correct|update)\b/i.test(form.request.title) ? null : SCANS[form.request.captureKey] ?? null);

/** iOS drops a sheet that opens while another screen is still leaving. */
const OPEN_AFTER = 400;

/** A form on the page, or in its sheet with a card that says it is waiting. What was typed is kept while the sheet is away. */
function Shell({ sheet, form, scan, title, eyebrow, touched, busy, onAct, footer, status, theme, page, pinned, children }: {
  sheet?: CaptureCardProps['sheet']; form: CaptureForm; title: string; eyebrow?: string; touched: boolean; busy: boolean; onAct: CaptureCardProps['onAct'];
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
    <View style={styles.gap}>
      <Btn theme={theme} label={scan.label} hint={scan.hint} disabled={busy} onPress={scanInstead} />
      <Text style={[styles.note, { color: theme.muted }]}>{scan.hint}</Text>
    </View>
  ) : null;
  const auto = useRef(sheet === 'open');
  useEffect(() => {
    if (!auto.current) return;
    const timer = setTimeout(() => setOpen(true), OPEN_AFTER);
    return () => clearTimeout(timer);
  }, []);
  if (!sheet) {
    return (
      <Panel theme={theme} label={title}>
        {eyebrow ? <Text style={[styles.eyebrow, { color: theme.brand }]}>{eyebrow}</Text> : null}
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
        {scanner}
        {children}
        {status}
        <View style={styles.finish}>{footer}</View>
      </Panel>
    );
  }
  const beside = sheet === 'beside';
  const { about } = form.request;
  const drop = () => { setOpen(false); if (!beside && !busy) onAct('cancel', {}); };
  const cancel = () => {
    if (!touched || beside) return drop();
    Alert.alert('Leave this form?', 'Nothing has been saved.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: drop }]);
  };
  return (
    <>
      {beside ? <Btn theme={theme} label="Change these details" disabled={busy} onPress={() => setOpen(true)} /> : (
        <Panel theme={theme} label={title}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
          <Text style={[styles.note, { color: theme.muted }]}>{touched ? 'Not saved yet. What you entered is kept here.' : 'Nothing is saved yet.'}</Text>
          {open ? null : status}
          <View style={styles.finish}>
            <Btn theme={theme} wide kind="primary" label={touched ? 'Continue' : 'Open the form'} onPress={() => setOpen(true)} />
            <Btn theme={theme} wide kind="quiet" label="Never mind" disabled={busy} hint="Nothing is saved." onPress={drop} />
          </View>
        </Panel>
      )}
      <FormSheet visible={open} title={about ? titleWithout(title, about.name) : title} step={stepOf(form)} onCancel={cancel} onAside={() => setOpen(false)} page={page} pinned={open ? pinned : null} footer={<>{status}{footer}</>}>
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

function Choice({ label, selected, onPress, disabled, theme, multiple }: {
  label: string; selected: boolean; onPress(): void; disabled?: boolean; theme: Theme; multiple?: boolean;
}) {
  return (
    <Pressable accessibilityRole={multiple ? 'checkbox' : 'radio'} accessibilityLabel={label}
      accessibilityState={multiple ? { checked: selected, disabled: !!disabled } : { selected, disabled: !!disabled }}
      disabled={disabled} onPress={() => { haptics.choose(); onPress(); }}
      style={[styles.option, { borderColor: selected ? theme.brand : theme.control, backgroundColor: selected ? theme.tint : theme.surface, opacity: disabled ? 0.5 : 1 }]}>
      {selected ? <Icon name="check" size={16} color={theme.onTint} strokeWidth={2.6} /> : null}
      <Text style={[styles.small, styles.optionText, { color: selected ? theme.onTint : theme.text, fontWeight: selected ? '700' : '400' }]}>{label}</Text>
    </Pressable>
  );
}

function Input({ label, value, onChange, theme, disabled, multiline, keyboard, placeholder, maxLength }: {
  label: string; value: string; onChange(v: string): void; theme: Theme; disabled?: boolean; multiline?: boolean;
  keyboard?: 'default' | 'number-pad' | 'decimal-pad' | 'numbers-and-punctuation' | 'email-address' | 'phone-pad';
  placeholder?: string; maxLength?: number;
}) {
  return (
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} editable={!disabled} multiline={multiline}
      keyboardType={keyboard ?? 'default'} placeholder={placeholder} placeholderTextColor={theme.muted} maxLength={maxLength}
      style={[styles.input, multiline && styles.textarea, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface, opacity: disabled ? 0.6 : 1 }]} />
  );
}

const GRAIN: Record<DatePrecision, DateGrain> = { EXACT_DATE: 'DAY', MONTH: 'MONTH', YEAR: 'YEAR', RANGE: 'DAY', UNKNOWN: 'DAY' };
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

function ApproxDate({ label, value, precisions, onChange, theme, disabled, past, compact }: {
  label: string; value: ApproximateDate; precisions: DatePrecision[]; onChange(v: ApproximateDate): void; theme: Theme; disabled?: boolean; past?: boolean; compact?: boolean;
}) {
  return (
    <View style={styles.gap}>
      {precisions.length > 1 ? (
        <View accessibilityRole="radiogroup" accessibilityLabel={`${label} precision`} style={styles.options}>
          {DATE_PRECISIONS.filter(p => precisions.includes(p.value)).map(p => (
            <Choice key={p.value} theme={theme} label={p.label} selected={value.precision === p.value} disabled={disabled}
              onPress={() => onChange({ precision: p.value })} />
          ))}
        </View>
      ) : null}
      {value.precision === 'UNKNOWN' ? (
        <Text style={[styles.small, { color: theme.muted }]}>That’s fine. The date is left blank, and you can add it later.</Text>
      ) : (
        <View style={styles.gap}>
          <DateField label={`${label} ${value.precision === 'RANGE' ? 'start' : 'value'}`} value={value.value ?? ''} disabled={disabled} past={past} compact={compact} grain={GRAIN[value.precision]}
            onChange={v => onChange({ ...value, value: v })} />
          {value.precision === 'RANGE' ? (
            <DateField label={`${label} end`} value={value.rangeEnd ?? ''} disabled={disabled} past={past} onChange={v => onChange({ ...value, rangeEnd: v })} />
          ) : null}
        </View>
      )}
    </View>
  );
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
          <Choice theme={theme} label="Choose a PDF" selected={false} onPress={() => choose('pdf')} />
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{error}</Text> : null}
      {error && settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
    </View>
  );
}

function FieldControl({ field, value, onChange, allowNotSure, theme, disabled, problem, values = {}, onBusy = () => undefined, compact, stepper, ref }: {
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
  const typedDay = s.type === 'SHORT_TEXT' && TYPED_DAY.test(field.helpText?.trim() ?? '');
  const narrow = narrowed(s, values);
  let control: React.ReactNode = null;
  switch (s.type) {
    case 'BOOLEAN':
      control = (
        <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
          <Choice theme={theme} label={s.trueLabel} selected={value === true} disabled={disabled} onPress={() => onChange(true)} />
          <Choice theme={theme} label={s.falseLabel} selected={value === false} disabled={disabled} onPress={() => onChange(false)} />
          {s.unknownLabel ? <Choice theme={theme} label={s.unknownLabel} selected={value === null} disabled={disabled} onPress={() => onChange(null)} /> : null}
        </View>
      );
      break;
    case 'SINGLE_SELECT':
      control = narrow ? <ChoiceField label={field.label} options={narrow.all} fitting={narrow.fitting} chosen={text ? [text] : []} disabled={disabled} onToggle={onChange} /> : s.options.length > CHOICES_ON_PAGE ? <ChoiceField label={field.label} options={s.options} chosen={text ? [text] : []} disabled={disabled} onToggle={onChange} /> : (
        <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
          {s.options.map(o => <Choice key={o.value} theme={theme} label={o.label} selected={value === o.value} disabled={disabled} onPress={() => onChange(o.value)} />)}
        </View>
      );
      break;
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
      const dollars = s.type === 'MONEY' ? s.currency === 'USD' : s.unit === 'USD';
      const nudge = (up: boolean) => (
        <Pressable accessibilityRole="button" accessibilityLabel={`${up ? 'More' : 'Less'}: ${field.label}`} disabled={disabled} onPress={() => { haptics.choose(); onChange(nudged(text, up, s)); }}
          style={({ pressed }) => [styles.nudge, { borderColor: theme.control, backgroundColor: theme.surface, opacity: disabled ? 0.5 : pressed ? 0.6 : 1 }]}>
          <Text maxFontSizeMultiplier={1.4} style={[styles.nudgeText, { color: theme.brand }]}>{up ? '+' : '−'}</Text>
        </Pressable>
      );
      control = (
        <View style={styles.row}>
          {stepper ? nudge(false) : null}
          {dollars ? <Text style={[styles.small, { color: theme.muted }]}>$</Text> : null}
          <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled}
            keyboard={s.type === 'INTEGER' ? 'number-pad' : 'decimal-pad'} maxLength={16} />
          {!dollars && s.unit ? <Text style={[styles.small, { color: theme.muted }]}>{s.unit}</Text> : null}
          {stepper ? nudge(true) : null}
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
        keyboard="numbers-and-punctuation" placeholder="HH:MM (24-hour)" maxLength={5} />;
      break;
    case 'APPROXIMATE_DATE': {
      const allowed = (s.allowedPrecisions ?? DATE_PRECISIONS.map(p => p.value)).filter(p => allowNotSure || p !== 'UNKNOWN');
      const current = value && typeof value === 'object' && !Array.isArray(value) ? value as ApproximateDate : { precision: allowed[0] ?? 'EXACT_DATE' };
      control = <ApproxDate theme={theme} label={field.label} value={current} precisions={allowed} onChange={onChange} disabled={disabled} past={s.allowFuture === false} compact={compact} />;
      break;
    }
  }
  const offersNotSure = allowNotSure && s.type !== 'APPROXIMATE_DATE' && !(s.type === 'BOOLEAN' && s.unknownLabel)
    && !(s.type === 'SINGLE_SELECT' && s.options.some(o => o.value === 'UNKNOWN' || o.value === 'NOT_SURE'));
  return (
    <View ref={ref} collapsable={false} style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{field.label}{field.required ? ' *' : ''}</Text>
      {field.helpText && !typedDay ? <Text style={[styles.note, { color: theme.muted }]}>{field.helpText}</Text> : null}
      {control}
      {offersNotSure ? (
        value === null
          ? <Text style={[styles.note, { color: theme.muted }]}>Marked as not sure. Choose or type an answer to change it.</Text>
          : <Btn theme={theme} kind="quiet" label="I’m not sure" hint={`Mark ${field.label} as not sure`} disabled={disabled} onPress={() => onChange(null)} />
      ) : null}
      {problem ? <Text style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}
    </View>
  );
}

function Consent({ request, value, onChange, theme, disabled }: {
  request: CaptureForm['request']; value: boolean; onChange(v: boolean): void; theme: Theme; disabled?: boolean;
}) {
  const label = request.confirmationText ?? 'I confirm this information can be saved to the home record.';
  return (
    <View style={styles.consent}>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} disabled={disabled} />
      <Text style={[styles.small, { color: theme.text, flex: 1 }]}>{label}</Text>
    </View>
  );
}

function FieldsCard({ form, work, onAct, onCheckAgain, sheet }: CaptureCardProps & { form: Extract<CaptureForm, { kind: 'fields' | 'select-create' }> }) {
  const theme = useTheme();
  const { request } = form;
  const [values, setValues] = useState<Values>(form.initial);
  const [consent, setConsent] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [uploading, setUploading] = useState(0);
  const { page, fieldRef, jumpTo } = useJump();
  const twoAcross = useTwoAcross();
  const [more, setMore] = useState(false);
  const away = useMemo(() => (sheet && !(form.kind === 'fields' && form.groups.length) ? tucked(form.fields, form.initial) : new Set<string>()), [sheet, form]);
  const busy = isBusy(work);
  const live = sheet ? request.about?.itemId : undefined;
  const fields = activeFields(form.fields, values);
  const problems = formProblems(form.fields, values, request.allowNotSure);
  const missing = Object.keys(problems).length > 0;
  const consentNeeded = needsSensitiveConsent(request);
  const submit = (answer: Record<string, unknown>) => onAct('captures', captureBody(request, answer, consentNeeded ? consent : undefined));
  const save = () => {
    setAttempted(true);
    if (busy || uploading > 0) return;
    if (missing) {
      const first = ordered.find(f => problems[f.key])?.key;
      if (first && away.has(first)) setMore(true);
      return jumpTo(first);
    }
    if (consentNeeded && !consent) return;
    submit(buildAnswer(form, values));
  };
  // In the order they are on the page.
  const ordered = [...(form.kind === 'fields' ? form.groups : []).flatMap(g => fields.filter(f => g.fieldKeys.includes(f.key))), ...fields];
  // A missing required value is shown once they try to save; a malformed value is shown as soon as it is typed.
  const shownProblem = (key: string) => (problems[key] && (attempted || problems[key] !== 'Required.') ? problems[key] : undefined);
  const control = (field: CaptureField, compact?: boolean) => (
    <FieldControl key={field.key} ref={fieldRef(field.key)} compact={compact} field={away.has(field.key) || compact ? { ...field, helpText: withoutOptional(field.helpText) } : field} value={values[field.key]} allowNotSure={request.allowNotSure} theme={theme} disabled={busy}
      problem={shownProblem(field.key)} stepper={!!live} onChange={v => setValues(c => ({ ...c, [field.key]: v }))}
      values={values} onBusy={on => setUploading(n => Math.max(0, n + (on ? 1 : -1)))} />
  );
  const lay = (list: CaptureField[]) => choiceRuns(list, f => !!sheet && twoAcross && isDay(f), request.allowNotSure).map(run => {
    if (run.kind === 'one') return control(run.field);
    if (run.kind === 'pair') return <View key={run.fields[0].key} style={styles.pair}>{run.fields.map(f => <View key={f.key} style={styles.half}>{control(f, true)}</View>)}</View>;
    return (
      <View key={run.fields[0].key} style={[styles.list, { borderColor: theme.control, backgroundColor: theme.surface }]}>
        {run.fields.map((f, i) => (
          <View key={f.key} ref={fieldRef(f.key)} collapsable={false} style={i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }}>
            <ChoiceField row label={f.required ? `${f.label} *` : f.label} options={f.inputSchema.type === 'SINGLE_SELECT' ? f.inputSchema.options : []} chosen={typeof values[f.key] === 'string' ? [values[f.key] as string] : []}
              disabled={busy} onToggle={v => setValues(c => ({ ...c, [f.key]: v }))} />
            {shownProblem(f.key) ? <Text style={[styles.note, styles.rowProblem, { color: theme.critical }]}>{shownProblem(f.key)}</Text> : null}
          </View>
        ))}
      </View>
    );
  });
  const grouped = form.kind === 'fields' && form.groups.length > 0;
  const inGroups = new Set(grouped ? form.groups.flatMap(g => g.fieldKeys) : []);
  const loose = fields.filter(f => !inGroups.has(f.key));
  const extra = loose.filter(f => away.has(f.key));
  const picks = form.kind === 'select-create' && form.options.length > 0;
  const label = form.kind === 'select-create' ? form.createLabel : saveLabelOf(request);

  return (
    <Shell sheet={sheet} form={form} page={page} pinned={live ? <WhatIfResult itemId={live} answer={missing ? null : buildAnswer(form, values)} /> : null} scan={scanFor(form)} theme={theme} title={request.title} touched={values !== form.initial} busy={busy} onAct={onAct}
      status={<>
        {attempted && missing ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fill in the marked details to continue.</Text> : null}
        <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
      </>}
      footer={<>
        <Btn theme={theme} wide kind="primary" label={uploading > 0 ? 'Uploading…' : label} disabled={busy || uploading > 0 || (consentNeeded && !consent)} onPress={save} />
        {request.skippable ? (
          <Btn theme={theme} wide kind="quiet" label="Skip for now" disabled={busy} hint="Nothing is saved. Ask moves to the next question."
            onPress={() => onAct('captures', captureBody(request, { $skip: true }))} />
        ) : null}
      </>}>
      {isNews(request.question, request.title) && !(sheet && saysNothingNew(request.about ? request.question.replace(request.about.name, '') : request.question)) ? <Text style={[styles.small, { color: theme.text }]}>{request.question}</Text> : null}
      {isNews(request.helpText, request.title, request.question) ? <Text style={[styles.note, { color: theme.muted }]}>{request.helpText}</Text> : null}
      {/* The server asks for the tick on picking an existing record too, so it comes before the choices. */}
      {consentNeeded && picks ? <Consent request={request} value={consent} onChange={setConsent} theme={theme} disabled={busy} /> : null}
      {form.kind === 'select-create' && form.options.length > 0 ? (
        <View style={styles.gap}>
          <Text style={[styles.label, { color: theme.muted }]}>{form.selectLabel}</Text>
          {form.options.map(o => (
            <PickRow key={o.id} theme={theme} label={o.label} detail={o.description?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, dateWords)} disabled={busy || (consentNeeded && !consent)}
              onPress={() => submit({ mode: 'SELECT', entityId: o.id })} />
          ))}
          <Text style={[styles.label, { color: theme.muted }]}>{form.createLabel}</Text>
        </View>
      ) : null}
      {grouped ? form.groups.map(group => {
        const groupFields = fields.filter(f => group.fieldKeys.includes(f.key));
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
      {extra.length ? (
        <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: more }} accessibilityLabel="Additional details" accessibilityHint={named(extra)} onPress={() => setMore(m => !m)}
            style={({ pressed }) => [styles.more, { borderColor: theme.border, opacity: pressed ? 0.6 : 1 }]}>
            <View style={styles.settledWords}>
              <Text style={[styles.section, { color: theme.brand }]}>Additional details</Text>
              {more ? null : <Text style={[styles.note, { color: theme.muted }]}>{named(extra)}</Text>}
            </View>
            <Icon name={more ? 'up' : 'down'} size={18} color={theme.brand} />
          </Pressable>
          {more ? lay(extra) : null}
        </>
      ) : null}
      {live && values !== form.initial ? <Btn theme={theme} wide kind="quiet" label="Start over with the recorded numbers" disabled={busy} onPress={() => setValues(form.initial)} /> : null}
      {consentNeeded && !picks ? <Consent request={request} value={consent} onChange={setConsent} theme={theme} disabled={busy} /> : null}
    </Shell>
  );
}

function EditorFieldControl({ field, value, onChange, theme, disabled, compact }: {
  compact?: boolean; field: EditorField; value: string; onChange(v: string): void; theme: Theme; disabled?: boolean;
}) {
  if (field.kind === 'SELECT') {
    const choices = [...(field.emptyLabel ? [{ label: field.emptyLabel, value: '' }] : []), ...(field.options ?? [])];
    if (choices.length > CHOICES_ON_PAGE) return <ChoiceField label={field.label} options={choices} chosen={[value]} disabled={disabled} onToggle={onChange} />;
    return (
      <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
        {choices.map(o => <Choice key={o.value || 'empty'} theme={theme} label={o.label} selected={value === o.value} disabled={disabled} onPress={() => onChange(o.value)} />)}
      </View>
    );
  }
  if (field.kind === 'APPROX_DATE') {
    return <ApproxDate theme={theme} label={field.label} value={approxParts(value || 'EXACT_DATE|')} disabled={disabled}
      precisions={['EXACT_DATE', 'MONTH', 'YEAR', 'RANGE']} onChange={d => onChange(approxText(d))} />;
  }
  if (field.kind === 'DATE') return <DateField compact={compact} label={field.label} value={value} onChange={onChange} disabled={disabled} />;
  return (
    <Input theme={theme} label={field.label} value={value} onChange={onChange} disabled={disabled} multiline={field.kind === 'TEXTAREA'}
      maxLength={field.maxLength ?? (field.kind === 'MONEY' ? 11 : undefined)}
      placeholder={field.placeholder ?? (field.kind === 'MONEY' ? '0.00' : undefined)}
      keyboard={field.kind === 'MONEY' ? 'decimal-pad'
        : field.inputType === 'email' ? 'email-address' : field.inputType === 'tel' ? 'phone-pad' : 'default'} />
  );
}

/** One existing record edited as a whole (web RecordEditor): sections, what changed, and a save of the full record. */
function EditorCard({ form, work, onAct, onCheckAgain, sheet }: CaptureCardProps & { form: Extract<CaptureForm, { kind: 'editor' }> }) {
  const theme = useTheme();
  const { editor, request } = form;
  const [values, setValues] = useState<Record<string, string>>(form.initial);
  const [attempted, setAttempted] = useState(false);
  const [consent, setConsent] = useState(false);
  const { page, fieldRef, jumpTo } = useJump();
  const twoAcross = useTwoAcross();
  const state = useMemo(() => editorState(form, values), [form, values]);
  // Adding something, the parts with nothing that has to be filled in wait until they are wanted.
  const has = (id: string, test: (f: EditorField) => boolean) => editor.fields.some(f => f.section === id && test(f));
  const waits = (id: string) => !!sheet && state.adding && editor.fields.some(f => f.required) && !has(id, f => f.required || !!form.initial[f.key]);
  const opened = () => new Set(editor.sections
    .filter(s => !(s.collapsed || waits(s.id)) || editor.fields.some(f => f.section === s.id && (editor.errors?.[f.key] || (!form.initial[f.key] && f.required))))
    .map(s => s.id));
  const [open, setOpen] = useState<Set<string>>(opened);
  // The next step of the same form asks other things: it starts clean, not marked as if it had already been tried.
  const step = editor.fields.map(f => f.key).join();
  const [shownStep, setShownStep] = useState(step);
  if (shownStep !== step) { setShownStep(step); setValues(form.initial); setAttempted(false); setConsent(false); setOpen(opened()); }
  useEffect(() => { page.scroll.current?.scrollTo({ y: 0, animated: false }); }, [step, page]);
  const busy = isBusy(work);
  const consentNeeded = needsSensitiveConsent(request);
  const dirty = state.changed.size > 0;
  const blockers = Object.keys(state.problems).length;
  const label = editor.saveLabel ?? (state.adding ? 'Continue to review' : 'Review changes');
  const save = () => {
    setAttempted(true);
    if (busy || !dirty || blockers > 0 || (consentNeeded && !consent)) {
      // Show the section holding the first problem, so the reason is visible.
      const first = editor.sections.flatMap(s => editor.fields.filter(f => f.section === s.id)).find(f => state.problems[f.key]);
      if (first) { setOpen(c => new Set(c).add(first.section)); jumpTo(first.key); }
      return;
    }
    onAct('captures', captureBody(request, editorAnswer(form, state.normalized), consentNeeded ? consent : undefined));
  };
  const changeType = () => {
    const back = () => onAct('captures', captureBody(request, { category: '' }));
    if (!dirty) return back();
    Alert.alert('Choose another type?', 'What you entered here will be cleared.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Change type', style: 'destructive', onPress: back }]);
  };
  const problemOf = (f: EditorField) => editor.errors?.[f.key] ?? ((attempted || (state.normalized[f.key] && !state.problems[f.key]?.endsWith('is required.'))) ? state.problems[f.key] : undefined);
  return (
    <Shell sheet={sheet} form={form} page={page} theme={theme} title={request.title} eyebrow={state.adding ? `New ${editor.recordLabel}` : `Edit ${editor.recordLabel}`}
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
      {editor.sections.map(section => {
        const sectionFields = editor.fields.filter(f => f.section === section.id && state.shown.has(f.key));
        if (!sectionFields.length) return null;
        const expanded = open.has(section.id);
        return (
          <View key={section.id} style={styles.gap}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={section.title}
              onPress={() => setOpen(c => { const n = new Set(c); if (n.has(section.id)) n.delete(section.id); else n.add(section.id); return n; })}
              style={styles.sectionHeader}>
              <Text style={[styles.section, { color: theme.text }]}>{section.title}</Text>
              <Text style={[styles.note, { color: theme.muted }]}>{expanded ? 'Hide' : 'Show'}</Text>
            </Pressable>
            {expanded ? runs(sectionFields, f => !!sheet && twoAcross && f.kind === 'DATE' && !f.disabledReason && !f.helpText).map(run => {
              const draw = (f: EditorField, compact?: boolean) => {
              const problem = problemOf(f);
              // Something settled already is said in a line, not as a page of choices nobody can press.
              if (f.disabledReason && f.kind === 'SELECT') return (
                <View key={f.key} ref={fieldRef(f.key)} collapsable={false} style={styles.field}>
                  <View style={styles.settled}>
                    <View style={styles.settledWords}>
                      <Text style={[styles.label, { color: theme.muted }]}>{f.label}</Text>
                      <Text style={[styles.settledValue, { color: theme.text }]}>{f.options?.find(o => o.value === values[f.key])?.label ?? f.emptyLabel ?? 'Not set'}</Text>
                    </View>
                    {state.adding && request.captureKey === 'MATERIAL_SPEC_INPUTS' && f.key === 'category' ? <Btn theme={theme} kind="quiet" label="Change" hint="Goes back to choosing the type" disabled={busy} onPress={changeType} /> : null}
                  </View>
                  {state.adding ? null : <Text style={[styles.note, { color: theme.muted }]}>{f.disabledReason}</Text>}
                </View>
              );
              return (
                <View key={f.key} ref={fieldRef(f.key)} collapsable={false} style={styles.field}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    {f.label}{f.required ? ' *' : ' (optional)'}{!state.adding && state.changed.has(f.key) ? ' · Changed' : ''}
                  </Text>
                  <EditorFieldControl compact={compact} field={f} theme={theme} value={values[f.key] ?? ''} disabled={busy || Boolean(f.disabledReason)}
                    onChange={v => setValues(c => ({ ...c, [f.key]: v }))} />
                  {f.disabledReason ? <Text style={[styles.note, { color: theme.muted }]}>{f.disabledReason}</Text> : null}
                  {f.helpText && !problem && !f.disabledReason ? <Text style={[styles.note, { color: theme.muted }]}>{f.helpText}</Text> : null}
                  {problem ? <Text style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}
                </View>
              );
              };
              return run.kind === 'one' ? draw(run.field) : <View key={run.fields[0].key} style={styles.pair}>{run.fields.map(f => <View key={f.key} style={styles.half}>{draw(f, true)}</View>)}</View>;
            }) : null}
          </View>
        );
      })}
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
  sectionHeader: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  small: { fontSize: 15, lineHeight: 21 },
  note: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '600' },
  gap: { gap: 8 },
  field: { gap: 6, paddingVertical: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  half: { flex: 1 },
  list: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  rowProblem: { paddingHorizontal: 14, paddingBottom: 10 },
  more: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 10 },
  nudge: { width: TOUCH, height: 48, borderWidth: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  nudgeText: { fontSize: 22, lineHeight: 26, fontWeight: '600' },
  about: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, gap: 2 },
  settled: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  settledWords: { flex: 1, gap: 2 },
  settledValue: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  optionText: { flexShrink: 1 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH, maxWidth: '100%', borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, justifyContent: 'center' },
  finish: { gap: 2, marginTop: 4 },
  input: { minHeight: TOUCH, minWidth: 140, flexGrow: 1, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, fontSize: 16 },
  textarea: { minHeight: 96, paddingTop: 10, textAlignVertical: 'top' },
  consent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
