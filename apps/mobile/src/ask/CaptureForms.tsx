import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { ExecutionAction } from '../api/endpoints';
import { TOUCH, useTheme, type Theme } from '../ui/theme';
import {
  activeFields, approxParts, approxText, buildAnswer, captureBody, DATE_PRECISIONS, editorAnswer, editorState, formProblems,
  needsSensitiveConsent, saveLabelOf,
  type ApproximateDate, type CaptureField, type CaptureForm, type DatePrecision, type EditorField, type Values,
} from './capture';
import { Btn, Panel, WorkStatus, type TurnWork } from './Interactions';
import { nativeMedia } from '../media/nativeMedia';
import { prepareUpload, UploadRejected, type PickedFile } from '../media/prepareUpload';
import { api } from '../services';
import { uploadPlan, uploadRecord, withUploaded } from './recordUpload';
import { useUploadHome } from './UploadHome';

export interface CaptureCardProps {
  form: CaptureForm;
  work?: TurnWork;
  onAct(action: ExecutionAction, body: Record<string, unknown>): void;
  onCheckAgain(): void;
}

/** One inline form the answer is waiting on (web: InlineCaptureCard). The server re-validates every answer. */
export function CaptureCard(props: CaptureCardProps) {
  const { form } = props;
  if (form.kind === 'editor') return <EditorCard {...props} form={form} />;
  return <FieldsCard {...props} form={form} />;
}

function Choice({ label, selected, onPress, disabled, theme, multiple }: {
  label: string; selected: boolean; onPress(): void; disabled?: boolean; theme: Theme; multiple?: boolean;
}) {
  return (
    <Pressable accessibilityRole={multiple ? 'checkbox' : 'radio'} accessibilityLabel={label}
      accessibilityState={multiple ? { checked: selected, disabled: !!disabled } : { selected, disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={[styles.option, { borderColor: selected ? theme.brand : theme.control, backgroundColor: selected ? theme.subtle : theme.surface, opacity: disabled ? 0.5 : 1 }]}>
      <Text style={[styles.small, { color: theme.text, fontWeight: selected ? '700' : '400' }]}>{label}</Text>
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

const DATE_HINT: Record<DatePrecision, string> = { EXACT_DATE: 'YYYY-MM-DD', MONTH: 'YYYY-MM', YEAR: 'YYYY', RANGE: 'YYYY-MM-DD', UNKNOWN: '' };

function ApproxDate({ label, value, precisions, onChange, theme, disabled }: {
  label: string; value: ApproximateDate; precisions: DatePrecision[]; onChange(v: ApproximateDate): void; theme: Theme; disabled?: boolean;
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
        <Text style={[styles.small, { color: theme.muted }]}>We’ll keep the date unknown and avoid inventing precision.</Text>
      ) : (
        <View style={styles.row}>
          <Input theme={theme} label={`${label} ${value.precision === 'RANGE' ? 'start' : 'value'}`} value={value.value ?? ''} disabled={disabled}
            keyboard={value.precision === 'YEAR' ? 'number-pad' : 'numbers-and-punctuation'} placeholder={DATE_HINT[value.precision]} maxLength={10}
            onChange={v => onChange({ ...value, value: v })} />
          {value.precision === 'RANGE' ? (
            <Input theme={theme} label={`${label} end`} value={value.rangeEnd ?? ''} disabled={disabled} keyboard="numbers-and-punctuation"
              placeholder="YYYY-MM-DD" maxLength={10} onChange={v => onChange({ ...value, rangeEnd: v })} />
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
  const [menu, setMenu] = useState(false);
  const alive = useRef(true);
  const running = useRef(false);
  useEffect(() => () => { alive.current = false; }, []);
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
  const photo = async (camera: boolean) => {
    setMenu(false);
    const permission = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setError(camera ? 'Allow camera access in Settings to take a photo.' : 'Allow photo access in Settings to choose a photo.'); return; }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: false };
    const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? null : result.assets[0];
    if (asset) await send({ uri: asset.uri, mimeType: asset.mimeType ?? null, name: asset.fileName ?? null, size: asset.fileSize ?? null });
  };
  const pdf = async () => {
    setMenu(false);
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    const asset = result.canceled ? null : result.assets[0];
    if (asset) await send({ uri: asset.uri, mimeType: asset.mimeType ?? 'application/pdf', name: asset.name, size: asset.size ?? null });
  };
  const blocked = disabled || uploading || Boolean(plan.blockedReason);
  return (
    <View style={styles.gap}>
      {plan.notice ? <Text style={[styles.note, { color: theme.muted }]}>{plan.notice}</Text> : null}
      {plan.blockedReason ? <Text style={[styles.note, { color: theme.muted }]}>{plan.blockedReason}</Text> : null}
      <Btn theme={theme} label={uploading ? 'Uploading…' : plan.label} disabled={blocked} onPress={() => setMenu(m => !m)} />
      {menu && !blocked ? (
        <View style={styles.options}>
          <Choice theme={theme} label="Take a photo" selected={false} onPress={() => void photo(true)} />
          <Choice theme={theme} label="Choose a photo" selected={false} onPress={() => void photo(false)} />
          <Choice theme={theme} label="Choose a PDF" selected={false} onPress={() => void pdf()} />
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{error}</Text> : null}
    </View>
  );
}

function FieldControl({ field, value, onChange, allowNotSure, theme, disabled, problem, values = {}, onBusy = () => undefined }: {
  field: CaptureField; value: unknown; onChange(v: unknown): void; allowNotSure: boolean; theme: Theme; disabled?: boolean; problem?: string;
  /** The whole form's values (an upload's record type can depend on another answer). */
  values?: Values;
  /** True while a document is uploading, so the form is not sent without it. */
  onBusy?(busy: boolean): void;
}) {
  // Files uploaded from this field, shown as choices beside the server's list until the next answer lists them.
  const [uploaded, setUploaded] = useState<Array<{ value: string; label: string }>>([]);
  const s = field.inputSchema;
  const text = typeof value === 'string' ? value : '';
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
      control = (
        <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
          {s.options.map(o => <Choice key={o.value} theme={theme} label={o.label} selected={value === o.value} disabled={disabled} onPress={() => onChange(o.value)} />)}
        </View>
      );
      break;
    case 'MULTI_SELECT':
    case 'DOCUMENT_MULTI_SELECT': {
      const current = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
      const choices = [...s.options, ...uploaded.filter(u => !s.options.some(o => o.value === u.value))];
      control = (
        <View style={styles.gap}>
          <View accessibilityLabel={field.label} style={styles.options}>
            {choices.map(o => {
              const selected = current.includes(o.value);
              return <Choice key={o.value} multiple theme={theme} label={o.label} selected={selected} disabled={disabled}
                onPress={() => onChange(selected ? current.filter(v => v !== o.value) : [...current, o.value].slice(0, s.maxItems))} />;
            })}
          </View>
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
      control = (
        <View style={styles.row}>
          {dollars ? <Text style={[styles.small, { color: theme.muted }]}>$</Text> : null}
          <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled}
            keyboard={s.type === 'INTEGER' ? 'number-pad' : 'decimal-pad'} maxLength={16} />
          {!dollars && s.unit ? <Text style={[styles.small, { color: theme.muted }]}>{s.unit}</Text> : null}
        </View>
      );
      break;
    }
    case 'SHORT_TEXT':
    case 'LONG_TEXT':
      control = <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled}
        multiline={s.type === 'LONG_TEXT'} maxLength={s.maxLength} />;
      break;
    case 'TIME':
      control = <Input theme={theme} label={field.label} value={text} onChange={onChange} disabled={disabled}
        keyboard="numbers-and-punctuation" placeholder="HH:MM (24-hour)" maxLength={5} />;
      break;
    case 'APPROXIMATE_DATE': {
      const allowed = (s.allowedPrecisions ?? DATE_PRECISIONS.map(p => p.value)).filter(p => allowNotSure || p !== 'UNKNOWN');
      const current = value && typeof value === 'object' && !Array.isArray(value) ? value as ApproximateDate : { precision: allowed[0] ?? 'EXACT_DATE' };
      control = <ApproxDate theme={theme} label={field.label} value={current} precisions={allowed} onChange={onChange} disabled={disabled} />;
      break;
    }
  }
  const offersNotSure = allowNotSure && s.type !== 'APPROXIMATE_DATE' && !(s.type === 'BOOLEAN' && s.unknownLabel)
    && !(s.type === 'SINGLE_SELECT' && s.options.some(o => o.value === 'UNKNOWN' || o.value === 'NOT_SURE'));
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{field.label}{field.required ? ' *' : ''}</Text>
      {field.helpText ? <Text style={[styles.note, { color: theme.muted }]}>{field.helpText}</Text> : null}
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

function FieldsCard({ form, work, onAct, onCheckAgain }: CaptureCardProps & { form: Extract<CaptureForm, { kind: 'fields' | 'select-create' }> }) {
  const theme = useTheme();
  const { request } = form;
  const [values, setValues] = useState<Values>(form.initial);
  const [consent, setConsent] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [uploading, setUploading] = useState(0);
  const busy = work?.state === 'working' || work?.state === 'pending';
  const fields = activeFields(form.fields, values);
  const problems = formProblems(form.fields, values, request.allowNotSure);
  const missing = Object.keys(problems).length > 0;
  const consentNeeded = needsSensitiveConsent(request);
  const submit = (answer: Record<string, unknown>) => onAct('captures', captureBody(request, answer, consentNeeded ? consent : undefined));
  const save = () => {
    setAttempted(true);
    if (busy || uploading > 0 || missing || (consentNeeded && !consent)) return;
    submit(buildAnswer(form, values));
  };
  // A missing required value is shown once they try to save; a malformed value is shown as soon as it is typed.
  const shownProblem = (key: string) => (problems[key] && (attempted || problems[key] !== 'Required.') ? problems[key] : undefined);
  const control = (field: CaptureField) => (
    <FieldControl key={field.key} field={field} value={values[field.key]} allowNotSure={request.allowNotSure} theme={theme} disabled={busy}
      problem={shownProblem(field.key)} onChange={v => setValues(c => ({ ...c, [field.key]: v }))}
      values={values} onBusy={on => setUploading(n => Math.max(0, n + (on ? 1 : -1)))} />
  );
  const grouped = form.kind === 'fields' && form.groups.length > 0;
  const inGroups = new Set(grouped ? form.groups.flatMap(g => g.fieldKeys) : []);
  const label = form.kind === 'select-create' ? form.createLabel : saveLabelOf(request);

  return (
    <Panel theme={theme} label={request.title}>
      <Text style={[styles.eyebrow, { color: theme.brand }]}>More information needed</Text>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{request.title}</Text>
      <Text style={[styles.small, { color: theme.text }]}>{request.question}</Text>
      {request.helpText ? <Text style={[styles.note, { color: theme.muted }]}>{request.helpText}</Text> : null}
      {/* The server asks for the tick on picking an existing record too, so it comes before the choices. */}
      {consentNeeded && form.kind === 'select-create' ? <Consent request={request} value={consent} onChange={setConsent} theme={theme} disabled={busy} /> : null}
      {form.kind === 'select-create' && form.options.length > 0 ? (
        <View style={styles.gap}>
          <Text style={[styles.label, { color: theme.muted }]}>{form.selectLabel}</Text>
          {form.options.map(o => (
            <Btn key={o.id} theme={theme} label={o.description ? `${o.label} · ${o.description}` : o.label} disabled={busy || (consentNeeded && !consent)}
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
            {groupFields.map(control)}
          </View>
        );
      }) : null}
      {fields.filter(f => !inGroups.has(f.key)).map(control)}
      {consentNeeded && form.kind !== 'select-create' ? <Consent request={request} value={consent} onChange={setConsent} theme={theme} disabled={busy} /> : null}
      {attempted && missing ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fill in the marked details to continue.</Text> : null}
      <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
      <View style={styles.row}>
        <Btn theme={theme} kind="primary" label={uploading > 0 ? 'Uploading…' : label} disabled={busy || uploading > 0 || (consentNeeded && !consent)} onPress={save} />
        {request.skippable ? (
          <Btn theme={theme} label="Skip for now" disabled={busy} hint="Nothing is saved. Ask moves to the next question."
            onPress={() => onAct('captures', captureBody(request, { $skip: true }))} />
        ) : null}
      </View>
    </Panel>
  );
}

function EditorFieldControl({ field, value, onChange, theme, disabled }: {
  field: EditorField; value: string; onChange(v: string): void; theme: Theme; disabled?: boolean;
}) {
  if (field.kind === 'SELECT') {
    const choices = [...(field.emptyLabel ? [{ label: field.emptyLabel, value: '' }] : []), ...(field.options ?? [])];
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
  return (
    <Input theme={theme} label={field.label} value={value} onChange={onChange} disabled={disabled} multiline={field.kind === 'TEXTAREA'}
      maxLength={field.maxLength ?? (field.kind === 'DATE' ? 10 : field.kind === 'MONEY' ? 11 : undefined)}
      placeholder={field.placeholder ?? (field.kind === 'DATE' ? 'YYYY-MM-DD' : field.kind === 'MONEY' ? '0.00' : undefined)}
      keyboard={field.kind === 'MONEY' ? 'decimal-pad' : field.kind === 'DATE' ? 'numbers-and-punctuation'
        : field.inputType === 'email' ? 'email-address' : field.inputType === 'tel' ? 'phone-pad' : 'default'} />
  );
}

/** One existing record edited as a whole (web RecordEditor): sections, what changed, and a save of the full record. */
function EditorCard({ form, work, onAct, onCheckAgain }: CaptureCardProps & { form: Extract<CaptureForm, { kind: 'editor' }> }) {
  const theme = useTheme();
  const { editor, request } = form;
  const [values, setValues] = useState<Record<string, string>>(form.initial);
  const [attempted, setAttempted] = useState(false);
  const [consent, setConsent] = useState(false);
  const state = useMemo(() => editorState(form, values), [form, values]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(editor.sections
    .filter(s => !s.collapsed || editor.fields.some(f => f.section === s.id && (editor.errors?.[f.key] || (!form.initial[f.key] && f.required))))
    .map(s => s.id)));
  const busy = work?.state === 'working' || work?.state === 'pending';
  const consentNeeded = needsSensitiveConsent(request);
  const dirty = state.changed.size > 0;
  const blockers = Object.keys(state.problems).length;
  const label = editor.saveLabel ?? (state.adding ? 'Continue to review' : 'Review changes');
  const save = () => {
    setAttempted(true);
    if (busy || !dirty || blockers > 0 || (consentNeeded && !consent)) {
      // Show the section holding the first problem, so the reason is visible.
      const first = editor.fields.find(f => state.problems[f.key]);
      if (first) setOpen(c => new Set(c).add(first.section));
      return;
    }
    onAct('captures', captureBody(request, editorAnswer(form, state.normalized), consentNeeded ? consent : undefined));
  };
  const problemOf = (f: EditorField) => editor.errors?.[f.key] ?? ((attempted || (state.normalized[f.key] && !state.problems[f.key]?.endsWith('is required.'))) ? state.problems[f.key] : undefined);
  return (
    <Panel theme={theme} label={request.title}>
      <Text style={[styles.eyebrow, { color: theme.brand }]}>{state.adding ? `New ${editor.recordLabel}` : `Edit ${editor.recordLabel}`}</Text>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{request.title}</Text>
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
            {expanded ? sectionFields.map(f => {
              const problem = problemOf(f);
              return (
                <View key={f.key} style={styles.field}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    {f.label}{f.required ? ' *' : ' (optional)'}{!state.adding && state.changed.has(f.key) ? ' · Changed' : ''}
                  </Text>
                  <EditorFieldControl field={f} theme={theme} value={values[f.key] ?? ''} disabled={busy || Boolean(f.disabledReason)}
                    onChange={v => setValues(c => ({ ...c, [f.key]: v }))} />
                  {f.disabledReason ? <Text style={[styles.note, { color: theme.muted }]}>{f.disabledReason}</Text> : null}
                  {f.helpText && !problem && !f.disabledReason ? <Text style={[styles.note, { color: theme.muted }]}>{f.helpText}</Text> : null}
                  {problem ? <Text style={[styles.note, { color: theme.critical }]}>{problem}</Text> : null}
                </View>
              );
            }) : null}
          </View>
        );
      })}
      {consentNeeded ? (
        <Consent request={{ ...request, confirmationText: request.confirmationText ?? 'I’m ready to review these financial details.' }}
          value={consent} onChange={setConsent} theme={theme} disabled={busy} />
      ) : null}
      {attempted && !dirty ? <Text style={[styles.note, { color: theme.muted }]}>Nothing has changed yet.</Text> : null}
      {attempted && blockers > 0 ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>Fix the marked details to continue.</Text> : null}
      <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
      <View style={styles.row}>
        <Btn theme={theme} kind="quiet" label="Cancel" disabled={busy} hint="Nothing is saved." onPress={() => onAct('cancel', {})} />
        <Btn theme={theme} kind="primary" label={label} disabled={busy || (consentNeeded && !consent)} onPress={save} />
      </View>
    </Panel>
  );
}

const styles = StyleSheet.create({
  eyebrow: { fontSize: 13, fontWeight: '700' },
  title: { fontSize: 17, fontWeight: '700' },
  section: { fontSize: 16, fontWeight: '700' },
  sectionHeader: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  small: { fontSize: 15, lineHeight: 21 },
  note: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '600' },
  gap: { gap: 8 },
  field: { gap: 6, paddingVertical: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minHeight: TOUCH, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, justifyContent: 'center' },
  input: { minHeight: TOUCH, minWidth: 140, flexGrow: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
  textarea: { minHeight: 96, paddingTop: 10, textAlignVertical: 'top' },
  consent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
