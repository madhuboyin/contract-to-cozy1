import { formatDay } from '../documents/documents';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { IntakeConfig } from '../api/endpoints';
import type { AskIntakeCandidate, AskIntakeView } from '../ask/contracts';
import { useFilePick } from '../media/PageReview';
import type { Picked, PickSource } from '../media/pick';
import type { PickedFile } from '../media/prepareUpload';
import { useOnline } from '../state/connection';
import { api } from '../services';
import { ConnectionBanner } from '../state/ConnectionBanner';
import { SOURCES } from '../media/sources';
import { RoundButton } from '../ui/controls';
import { Icon, IconTile } from '../ui/Icon';
import { useInsets } from '../ui/insets';
import { DateField } from '../ui/DateField';
import { HEADING, lift, TOUCH, useTheme, type Theme } from '../ui/theme';
import {
  canAddToHome, confidenceLabel, formatBytes, formatCostRange, kindLabel, ORIGINAL_QUESTION, RECOMMENDATION_LABELS, REPORT_TYPE_LABELS,
  audienceOf, REPORT_IN_PHOTOS, reportInPhotos, RESULT_DONE, resultQuestion, VISIBILITY_CHOICES, statusLabel,
} from './intakeFlow';
import { useIntake, type Batch, type IntakeKind } from './useIntake';

export interface IntakeSheetProps {
  open: boolean;
  propertyId: string | null;
  /** Set by an answer's "add a file" action; an appliance label is read straight away, on our own server. */
  presetKind?: IntakeKind;
  onClose(): void;
  /** Asks about what was added, as the next turn of the conversation behind the sheet (the sheet closes first). */
  onAsk(question: string): void;
  /** Opens the reviewed edit of a kept file, where an owner changes who can see it. */
  onEdit?(recordId: string): void;
  /** The signed-in account. Every upload and step is kept on the device under it before it is sent. */
  accountId: string | null;
  /** Opens this kept file where it was left (a step recovered after the app was closed). */
  resumeRecordId?: string | null;
  /** It was opened to be read, from its own row. */
  toRead?: boolean;
  /** That file is on screen (not merely asked for), so its recovery notice is no longer needed. */
  onResumed?(recordId: string): void;
  /** Uploads and files an earlier operation still holds (`scopeOf`): they offer nothing until it is settled. */
  held?: ReadonlySet<string>;
}

function Btn({ label, spoken, onPress, disabled, primary, danger, center, theme, hint }: { /** A button as wide as the screen, with its words in the middle. */ center?: boolean; label: string; /** Said instead, where several buttons read the same. */ spoken?: string; onPress(): void; disabled?: boolean; primary?: boolean; danger?: boolean; theme: Theme; hint?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken ?? label} accessibilityHint={hint} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={[styles.button, center && styles.middle, { backgroundColor: primary ? theme.brand : danger ? 'transparent' : theme.tint, opacity: disabled ? 0.5 : 1 }]}>
      <Text style={[styles.buttonText, { color: primary ? theme.brandText : danger ? theme.critical : theme.onTint }]}>{label}</Text>
    </Pressable>
  );
}

function Radio({ label, detail, selected, onPress, theme, disabled }: { label: string; detail?: string; selected: boolean; onPress(): void; theme: Theme; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={detail ? `${label}. ${detail}` : label} accessibilityState={{ selected, disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={[styles.radio, { borderColor: selected ? theme.brand : theme.border, backgroundColor: theme.surface }]}>
      <View style={styles.radioWords}>
        <Text style={[styles.body, styles.semibold, { color: theme.text }]}>{label}</Text>
        {detail ? <Text style={[styles.small, { color: theme.muted }]}>{detail}</Text> : null}
      </View>
      {selected ? <Icon name="check" color={theme.brand} strokeWidth={2.4} /> : null}
    </Pressable>
  );
}

function Note({ children, theme, tone = 'muted' }: { children: React.ReactNode; theme: Theme; tone?: 'muted' | 'caution' | 'critical' | 'text' }) {
  const color = tone === 'muted' ? theme.muted : tone === 'caution' ? theme.caution : tone === 'critical' ? theme.critical : theme.text;
  return <Text style={[styles.small, { color }]}>{children}</Text>;
}

/** Step 1: choose a file and who can see it. The camera is one way in, never the only one. */
function Picker({ onFiles, config, busy, saving, labelScan, inspection, saved, visibility, onVisibility: setVisibility, onFile, theme }: { visibility: string; onVisibility(value: string): void; config: IntakeConfig; busy: boolean; saving: boolean; labelScan: boolean; inspection: boolean; saved?: React.ReactNode; onFiles(files: PickedFile[], visibility: string): void; onFile(file: PickedFile, visibility: string): void; theme: Theme }) {
  const choices = VISIBILITY_CHOICES.filter(c => config.visibilities?.includes(c.value));
  const [problem, setProblem] = useState<Picked | null>(null);
  const audience = choices.length > 1 ? choices.find(c => c.value === visibility)?.label : undefined;
  // A label is read from one photo; a document can be several pages, and photos chosen together can be several documents. A report is always one PDF.
  const files = useFilePick({
    purpose: 'save', single: labelScan, asPdf: inspection, audience, onFile: file => onFile(file, visibility), onProblem: setProblem,
    onFiles: labelScan || inspection ? undefined : chosen => onFiles(chosen, visibility),
  });
  const choose = (source: PickSource) => { setProblem(null); void files.choose(source); };
  return (
    <View style={styles.gap}>
      {files.review}
      <Text style={[styles.eyebrow, { color: theme.brand }]}>{labelScan ? 'Step 1 of 2 · Photo of the label' : inspection ? 'Step 1 of 3 · Choose the report' : 'PDF, JPG, PNG, or HEIC'}</Text>
      <Text style={[styles.body, styles.bold, { color: theme.text }]}>{labelScan ? 'Photograph the appliance’s rating plate or label.' : inspection ? 'Choose the inspector’s report. The PDF they sent works best: photos are kept as a PDF too, but Cozy can’t read the words in them yet.' : 'Choose one file, or several at once.'}</Text>
      <Note theme={theme}>{labelScan
        ? 'It is read on our own server, not by an AI service. You check the details before anything is added to your inventory.'
        : inspection ? `It is saved to Home Records first. Cozy won’t read it until you give the inspection date and approve. Up to ${formatBytes(config.maxBytes)}.`
        : `Cozy reads a file only if you ask it to. A warranty, receipt, insurance policy, inspection report or appliance label, up to ${formatBytes(config.maxBytes)}.`}</Note>
      {problem ? <Note theme={theme} tone="critical">{problem.problem}</Note> : null}
      {problem?.settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
      {/* Chosen before the file: a PDF is saved as soon as it is picked, and photos once they have been checked. */}
      {choices.length > 1 ? (
        <Disclosure theme={theme} title="Who can see this file" value={choices.find(c => c.value === visibility)?.label}>
          <View accessibilityRole="radiogroup" style={styles.gap}>
            {choices.map(choice => (
              <Radio key={choice.value} theme={theme} label={choice.label} detail={choice.hint} selected={visibility === choice.value}
                disabled={busy} onPress={() => setVisibility(choice.value)} />
            ))}
          </View>
        </Disclosure>
      ) : <Note theme={theme}>Everyone in your household can open this file.</Note>}
      <View style={styles.sources}>
        {(inspection ? [...SOURCES].sort((a, b) => Number(b.source === 'file') - Number(a.source === 'file')) : SOURCES).filter(s => !labelScan || s.source !== 'file').map(({ source, icon, name, label }) => (
          <Pressable key={source} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => choose(source)}
            style={({ pressed }) => [styles.source, { backgroundColor: theme.surface, opacity: busy ? 0.5 : pressed ? 0.7 : 1 }, lift(theme)]}>
            <IconTile name={icon} />
            <Text style={[styles.sourceText, { color: theme.text }]}>{name}</Text>
          </Pressable>
        ))}
      </View>
      {saving ? (
        <View style={[styles.savingBanner, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
          <ActivityIndicator size="small" color={theme.brand} />
          <Text style={[styles.small, styles.semibold, { color: theme.text }]}>Saving to Home Records…</Text>
        </View>
      ) : null}
      {saved}
      <Disclosure theme={theme} title="How storage and security work">
        <Note theme={theme} tone="text">{config.disclosures.retention}</Note>
        <Note theme={theme} tone="text">{config.disclosures.sharing}</Note>
        <Note theme={theme} tone={config.safetyChecks.engine === 'NONE' ? 'caution' : 'text'}>{config.safetyChecks.statement}</Note>
      </Disclosure>
    </View>
  );
}

/** PDFs already in Home Records, so a report saved earlier is not added twice. Looked up only when asked for. */
const SAVED_SHOWN = 10;
const FIND_SAVED_FROM = 5;
function SavedFiles({ propertyId, busy, onPick, theme }: { propertyId: string; busy: boolean; onPick(recordId: string): void; theme: Theme }) {
  const [files, setFiles] = useState<Array<{ id: string; title: string; added: string; words: string }> | null>(null);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(SAVED_SHOWN);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    void api.homeRecords.list(propertyId).then(records => {
      if (gone) return;
      setFiles(records.filter(r => r.currentVersion?.mimeType === 'application/pdf' && r.currentVersion.availability === 'AVAILABLE')
        .map(r => ({ id: r.id, title: r.title, added: formatDay(r.createdAt), words: `${r.title} ${r.currentVersion?.originalFileName ?? ''}`.toLowerCase().replace(/_/g, ' ') })));
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [propertyId]);
  if (failed) return <Note theme={theme} tone="caution">Your saved files could not be loaded. Close this and open it again to retry.</Note>;
  if (!files) return <ActivityIndicator color={theme.brand} />;
  if (!files.length) return <Note theme={theme}>There are no PDFs in Home Records yet.</Note>;
  const words = query.toLowerCase().replace(/_/g, ' ').split(/\s+/).filter(Boolean);
  const found = files.filter(f => words.every(w => f.words.includes(w)));
  return (
    <View style={styles.gap}>
      {files.length >= FIND_SAVED_FROM ? (
        <TextInput accessibilityLabel="Search your saved PDFs" placeholder="Search by name or file name" placeholderTextColor={theme.muted} value={query} onChangeText={setQuery} autoCorrect={false} clearButtonMode="while-editing" returnKeyType="search"
          style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
      ) : null}
      {found.slice(0, shown).map(file => (
        <Radio key={file.id} theme={theme} label={file.title} detail={`Added ${file.added}`} selected={false} disabled={busy} onPress={() => onPick(file.id)} />
      ))}
      {!found.length ? <Note theme={theme}>None of your saved PDFs is named “{query.trim()}”.</Note> : null}
      {found.length > shown ? <><Note theme={theme}>{shown} of {found.length} are shown.</Note><Btn theme={theme} label="Show more" onPress={() => setShown(n => n + 20)} /></> : null}
    </View>
  );
}

function Disclosure({ title, value, children, theme }: { title: string; value?: string; children: React.ReactNode; theme: Theme }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.disclosure, { backgroundColor: theme.surface }, lift(theme)]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(o => !o)} style={styles.disclosureHead}>
        <Text style={[styles.body, styles.semibold, { color: theme.text, flex: 1 }]}>{title}</Text>
        {value ? <Text style={[styles.body, { color: theme.muted }]}>{value}</Text> : null}
        <Icon name={open ? 'up' : 'down'} size={16} color={theme.muted} />
      </Pressable>
      {open ? <View style={styles.gap}>{children}</View> : null}
    </View>
  );
}

/** What a person can call a file, the usual ones first. The same names as the edit form on the saved document. */
const TYPES: Array<[value: string, label: string]> = [
  ['RECEIPT', 'Receipt'], ['WARRANTY', 'Warranty'], ['MANUAL', 'Manual'], ['INSURANCE_POLICY', 'Insurance policy'], ['INSPECTION_REPORT', 'Inspection report'],
  ['INVOICE', 'Invoice'], ['CONTRACT', 'Contract'], ['PERMIT', 'Permit'], ['PHOTO', 'Photo'], ['OTHER', 'Something else'],
];

/** Short choices side by side, each only as wide as its words. */
function Chips({ label, options, value, onChange, disabled, theme }: { label: string; options: Array<[value: string, label: string]>; value: string; onChange(value: string): void; disabled: boolean; theme: Theme }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.chips}>
      {options.map(([v, name]) => (
        <Pressable key={v} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ selected: v === value, disabled }} disabled={disabled} onPress={() => onChange(v)}
          style={[styles.chip, { backgroundColor: v === value ? theme.brand : theme.surface, borderColor: v === value ? theme.brand : theme.border }]}>
          <Text style={[styles.small, styles.semibold, { color: v === value ? theme.brandText : theme.text }]}>{name}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** What closing now would lose; null when nothing. `save` is there when it can be saved instead. */
type Leaving = { current: { busy: boolean; save?(): Promise<boolean> } | null };

/** The file is saved and nothing else has to happen. Naming it and having it read are both up to the person. */
function SavedStep({ view, existing, asReport, leaving, onReplace, busy, online, onDescribe, onDone, onRead, onShow, onAnother, onDiscard, theme }: {
  view: AskIntakeView; /** It was kept before this upload. */ existing: boolean; /** It was added as an inspection report. */ asReport: boolean; leaving: Leaving;
  /** Starts again with the inspector's own PDF. */ onReplace(): void; busy: boolean; online: boolean; theme: Theme;
  onDescribe(details: { title?: string; recordType?: string }): Promise<boolean>; onDone(): void; onRead(): void; onShow(): void; onAnother(): void; onDiscard(): void;
}) {
  const [title, setTitle] = useState(view.title);
  // Tapping a choice again takes it back to what is recorded; that itself can be changed but not cleared.
  const recorded = view.kind && TYPES.some(([v]) => v === view.kind) ? view.kind : '';
  const [type, setType] = useState<string>(recorded || (asReport ? 'INSPECTION_REPORT' : ''));
  const { mimeType, sizeBytes, fileName } = view.provenance.original;
  const unreadable = type === 'INSPECTION_REPORT' && reportInPhotos(mimeType, fileName);
  const off = busy || !online;
  const named = title.trim();
  const changes = { ...(named && named !== view.title ? { title: named } : {}), ...(type && type !== view.kind ? { recordType: type } : {}) };
  const edited = Object.keys(changes).length > 0;
  // The sheet's own Close saves the same way "Done" does.
  useEffect(() => {
    leaving.current = edited ? { busy, save: online ? () => onDescribe(changes) : undefined } : null;
    return () => { leaving.current = null; };
  });
  // What was typed is saved on the way out, whichever way that is.
  const then = (go: () => void) => { if (!edited) go(); else void onDescribe(changes).then(ok => { if (ok) go(); }); };
  return (
    <View style={styles.gap}>
      <View style={styles.savedHead}>
        <IconTile name="check" />
        <View style={styles.fill}>
          <Text accessibilityRole="header" style={[styles.body, styles.bold, { color: theme.text }]}>{existing ? 'Already in your Home Records' : 'Saved to your Home Records'}</Text>
          <Note theme={theme}>{[mimeType === 'application/pdf' ? 'PDF' : 'Photo', formatBytes(sizeBytes), audienceOf(view.visibility)].filter(Boolean).join(' · ')}</Note>
        </View>
      </View>
      <View style={styles.gapSmall}>
        <Text style={[styles.label, { color: theme.text }]}>Name</Text>
        <TextInput accessibilityLabel="Name" value={title} onChangeText={setTitle} maxLength={240} editable={!busy} selectTextOnFocus clearButtonMode="while-editing" returnKeyType="done"
          style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
      </View>
      <Text style={[styles.label, { color: theme.text }]}>What is it? <Text style={[styles.small, { color: theme.muted }]}>Optional</Text></Text>
      <Chips label="What is it?" theme={theme} options={TYPES} value={type} disabled={busy} onChange={v => setType(t => (t === v ? recorded : v))} />
      <Btn theme={theme} primary center label={busy ? 'Saving…' : 'Done'} disabled={busy || (!online && edited)} onPress={() => then(onDone)} />
      <View style={[styles.callout, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
        <Text style={[styles.body, styles.semibold, { color: theme.text }]}>{unreadable ? 'Saved, but it can’t be read' : 'Would you like Cozy to read it?'}</Text>
        <Note theme={theme}>{unreadable ? REPORT_IN_PHOTOS : 'It can pick out dates, amounts and findings for you to check. You say yes on the next step before anything is sent.'}</Note>
        <View style={styles.row}>{unreadable ? <Btn theme={theme} label="Add the inspector’s PDF" disabled={off} onPress={() => then(onReplace)} />
          : <Btn theme={theme} label="Read it with Cozy" disabled={off} onPress={() => then(onRead)} />}</View>
      </View>
      <View style={styles.row}>
        <Btn theme={theme} label="Show it in my documents" disabled={busy} onPress={() => then(onShow)} />
        <Btn theme={theme} label="Add another file" disabled={busy} onPress={() => then(onAnother)} />
      </View>
      <Btn theme={theme} danger center label="Remove file" disabled={off} onPress={onDiscard} />
    </View>
  );
}

/** A file kept before keeps its own audience, which may not be the one just chosen. */
function OtherAudience({ visibility, chosen, title, disabled, onEdit, theme }: { visibility?: string; chosen: string; title: string; disabled: boolean; onEdit?(): void; theme: Theme }) {
  const now = audienceOf(visibility);
  if (!now || visibility === chosen) return null;
  return (
    <View style={styles.gapSmall}>
      <Note theme={theme} tone="caution">You chose “{audienceOf(chosen)}”, but this file was saved before and that didn’t change: {now.toLowerCase()} can open it.</Note>
      {onEdit ? <View style={styles.row}><Btn theme={theme} label="Change who can see it" spoken={`Change who can see ${title}`} disabled={disabled} onPress={onEdit} /></View> : null}
    </View>
  );
}

/** Several separate documents: which were kept, which were not, and another try for those. */
function BatchStep({ batch, sending, busy, chosen, onEdit, onRetry, onShow, onAnother, theme }: {
  batch: Batch; sending: boolean; busy: boolean; /** What was chosen for the new files. */ chosen: string; onEdit?(recordId: string): void; onRetry(): void; onShow(): void; onAnother(): void; theme: Theme;
}) {
  const { total, saved, failed } = batch;
  const before = saved.filter(f => f.existing).length;
  const added = saved.length - before;
  return (
    <View style={styles.gap}>
      <View style={styles.savedHead}>
        {sending ? <ActivityIndicator color={theme.brand} /> : <IconTile name={failed.length ? 'alert' : 'check'} />}
        <View style={styles.fill}>
          <Text accessibilityRole="header" style={[styles.body, styles.bold, { color: theme.text }]}>
            {sending ? `Saving ${Math.min(saved.length + failed.length + 1, total)} of ${total}…` : failed.length ? `${added} of ${total} documents saved` : added ? `${added} ${added === 1 ? 'document' : 'documents'} saved to your Home Records` : 'These were already in your Home Records'}
          </Text>
          <Note theme={theme}>{sending ? 'Keep this open until they are all saved.' : `${before && (added || failed.length) ? `${before} ${before === 1 ? 'was' : 'were'} already in your Home Records, and ${before === 1 ? 'is' : 'are'} unchanged. ` : ''}You can rename each one in your documents.`}</Note>
        </View>
      </View>
      {saved.map((f, i) => (
        <View key={f.recordId + i} style={styles.savedHead}>
          <Icon name="check" size={18} color={f.existing ? theme.muted : theme.positive} />
          <View style={styles.fill}>
            <Text style={[styles.small, styles.semibold, { color: theme.text }]}>{f.title}</Text>
            {f.existing || audienceOf(f.visibility) ? <Note theme={theme}>{[f.existing ? 'Already saved, not changed' : null, audienceOf(f.visibility)].filter(Boolean).join(' · ')}</Note> : null}
            {f.existing && !sending ? <OtherAudience theme={theme} title={f.title} visibility={f.visibility} chosen={chosen} disabled={busy} onEdit={onEdit && (() => onEdit(f.recordId))} /> : null}
          </View>
        </View>
      ))}
      {failed.map((f, i) => (
        <View key={f.name + i} style={styles.savedHead}>
          <Icon name="alert" size={18} color={theme.caution} />
          <View style={styles.fill}><Text style={[styles.small, styles.semibold, { color: theme.text }]}>{f.name}</Text><Note theme={theme}>{f.message}</Note></View>
        </View>
      ))}
      {sending ? null : (
        <View style={styles.row}>
          {failed.length ? <Btn theme={theme} primary label={failed.length === 1 ? 'Try it again' : `Try those ${failed.length} again`} disabled={busy} onPress={onRetry} /> : null}
          {saved.length ? <Btn theme={theme} primary={!failed.length} label="Show them in my documents" disabled={busy} onPress={onShow} /> : null}
          <Btn theme={theme} label="Add another file" disabled={busy} onPress={onAnother} />
        </View>
      )}
    </View>
  );
}

/** Say what the file is and agree to it being read. The one question asked is the one the server could not answer. */
function ReadStep({ view, config, busy, pending, presetKind, onRead, onKeep, onReplace, theme }: {
  view: AskIntakeView; config: IntakeConfig; busy: boolean; pending?: boolean; presetKind?: IntakeKind; theme: Theme;
  onRead(kind: IntakeKind | 'AUTO', acknowledged: boolean, inspection?: { reportType: string; inspectionDate: string }): void; onKeep(): void; onReplace(): void;
}) {
  const isPdf = view.provenance.original.mimeType === 'application/pdf';
  const fixed = view.choice?.options.map(o => o.kind);
  const options = config.kinds.filter(o => (fixed ? fixed.includes(o.kind) : isPdf ? o.kind !== 'APPLIANCE_LABEL' : o.acceptsImages));
  // Already said, here or on the saved document.
  const known = presetKind ?? view.kind;
  const [kind, setKind] = useState<IntakeKind | 'AUTO'>(view.needsDetails ? 'INSPECTION_REPORT'
    : fixed ? options[0]?.kind ?? 'AUTO' : known && options.some(o => o.kind === known) ? known : 'AUTO');
  const [acknowledged, setAcknowledged] = useState(false);
  const [reportType, setReportType] = useState('GENERAL');
  const [inspectionDate, setInspectionDate] = useState('');
  const readsLocally = kind === 'APPLIANCE_LABEL';
  const needsDate = kind === 'INSPECTION_REPORT';
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(inspectionDate) && !Number.isNaN(Date.parse(inspectionDate));
  const unreadable = needsDate && reportInPhotos(view.provenance.original.mimeType, view.provenance.original.fileName);
  const ready = (readsLocally || acknowledged) && (!needsDate || dateOk);
  return (
    <View style={styles.gap}>
      <Note theme={theme} tone="text">{view.title} is saved. It has not been read yet.</Note>
      {view.choice || view.needsDetails ? (
        <Note theme={theme} tone="caution">{view.choice?.reason ?? 'An inspection report needs its type and the date the inspection happened.'}</Note>
      ) : null}
      {view.needsDetails ? null : (
        <>
          <Text accessibilityRole="header" style={[styles.label, { color: theme.text }]}>What is this file?</Text>
          <Chips label="What is this file?" theme={theme} value={kind} disabled={busy} onChange={v => setKind(v as IntakeKind | 'AUTO')}
            options={[...(fixed ? [] : [['AUTO', 'Let Cozy decide'] as [string, string]]), ...options.map((o): [string, string] => [o.kind, o.label])]} />
        </>
      )}
      {unreadable ? (
        <>
          <Note theme={theme} tone="caution">{REPORT_IN_PHOTOS}</Note>
          <View style={styles.row}>
            <Btn theme={theme} primary label="Add the inspector’s PDF" disabled={busy} onPress={onReplace} />
            <Btn theme={theme} label="Keep without reading" disabled={busy} onPress={onKeep} />
          </View>
        </>
      ) : <>
      {needsDate ? (
        <>
          <Text style={[styles.label, { color: theme.text }]}>Inspection date <Text style={[styles.small, { color: theme.muted }]}>Needed</Text></Text>
          <DateField label="Inspection date" value={inspectionDate} onChange={setInspectionDate} disabled={busy} />
          <Text style={[styles.label, { color: theme.text }]}>Report type</Text>
          <Chips label="Report type" theme={theme} value={reportType} disabled={busy} onChange={setReportType}
            options={(view.needsDetails?.reportTypes ?? config.reportTypes).map((type): [string, string] => [type, REPORT_TYPE_LABELS[type] ?? type])} />
        </>
      ) : null}
      {readsLocally ? null : (
        <View style={[styles.consent, styles.callout, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
          <Switch accessibilityLabel="I understand this file will be sent to an AI service to be read." value={acknowledged} onValueChange={setAcknowledged} disabled={busy} />
          <Text style={[styles.small, styles.bold, { color: theme.text, flex: 1 }]}>I understand this file will be sent to an AI service to be read.</Text>
        </View>
      )}
      <Note theme={theme} tone="text">{readsLocally ? config.disclosures.localProcessing : config.disclosures.modelProcessing}</Note>
      <View style={styles.row}>
        {pending ? null : (
          <Btn theme={theme} primary label={busy ? 'Reading…' : 'Read this file'} disabled={busy || !ready}
            onPress={() => onRead(kind, acknowledged, needsDate ? { reportType, inspectionDate } : undefined)} />
        )}
        <Btn theme={theme} label="Keep without reading" disabled={busy} onPress={onKeep} />
      </View>
      <Disclosure theme={theme} title="What happens to what it finds"><Note theme={theme} tone="text">{config.disclosures.confirmation}</Note></Disclosure>
      </>}
    </View>
  );
}

function CandidateRow({ candidate, busy, editable, onReview, theme }: {
  candidate: AskIntakeCandidate; busy: boolean; editable: boolean; theme: Theme; onReview(action: 'CONFIRM' | 'CORRECT' | 'REJECT', value?: string): void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(candidate.effectiveValue ?? candidate.proposedValue ?? '');
  const confidence = confidenceLabel(candidate.confidence);
  const rejected = candidate.reviewStatus === 'REJECTED';
  const cost = candidate.finding ? formatCostRange(candidate.finding.costRangeCents) : null;
  const evidence = candidate.evidence;
  return (
    <View style={[styles.candidate, { borderColor: theme.border }]}>
      <Text style={[styles.label, { color: theme.muted }]}>{candidate.label}{candidate.required ? ' (needed)' : ''}</Text>
      <Text style={[styles.small, { color: confidence.low ? theme.caution : theme.muted }]}>{statusLabel(candidate)} · {confidence.text}</Text>
      {editing ? (
        <View style={styles.gap}>
          <TextInput accessibilityLabel={candidate.label} value={draft} onChangeText={setDraft} maxLength={2000} editable={!busy}
            style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
          <View style={styles.row}>
            <Btn theme={theme} primary label="Save" disabled={busy || !draft.trim()} onPress={() => { onReview('CORRECT', draft.trim()); setEditing(false); }} />
            <Btn theme={theme} label="Cancel" onPress={() => setEditing(false)} />
          </View>
        </View>
      ) : (
        <>
          <Text style={[styles.body, { color: rejected ? theme.muted : theme.text, textDecorationLine: rejected ? 'line-through' : 'none' }]}>
            {candidate.proposedValue ?? 'Nothing found'}
            {candidate.reviewStatus === 'CORRECTED' && candidate.effectiveValue ? ` → ${candidate.effectiveValue}` : ''}
          </Text>
          {candidate.finding ? (
            <Note theme={theme} tone="text">
              {[candidate.finding.location, RECOMMENDATION_LABELS[candidate.finding.recommendation] ?? candidate.finding.recommendation, cost ? `Estimated ${cost}` : null].filter(Boolean).join(' · ')}
              {candidate.finding.interpretation ? `\n${candidate.finding.interpretation}` : ''}
            </Note>
          ) : null}
          <Note theme={theme}>
            {evidence.status === 'NOT_RECORDED' ? evidence.reason
              : `${evidence.value.description || 'Location recorded'}${evidence.value.basis === 'MODEL_REPORTED' ? ' (reported by the reader, not checked)' : ' (found in the file’s text)'}${evidence.value.excerpt ? `: “…${evidence.value.excerpt}…”` : ''}`}
          </Note>
          <View style={styles.row}>
            <Btn theme={theme} label="Accept" hint={`Accept ${candidate.label}`} disabled={busy || candidate.reviewStatus === 'CONFIRMED' || !candidate.proposedValue} onPress={() => onReview('CONFIRM')} />
            {editable ? <Btn theme={theme} label="Edit" hint={`Edit ${candidate.label}`} disabled={busy} onPress={() => { setDraft(candidate.effectiveValue ?? candidate.proposedValue ?? ''); setEditing(true); }} /> : null}
            <Btn theme={theme} label="Reject" hint={`Reject ${candidate.label}`} disabled={busy || rejected} onPress={() => onReview('REJECT')} />
          </View>
        </>
      )}
    </View>
  );
}

function MissingDetail({ label, busy, onSupply, theme }: { label: string; busy: boolean; onSupply(value: string): void; theme: Theme }) {
  const [value, setValue] = useState('');
  return (
    <View style={[styles.candidate, { borderColor: theme.border }]}>
      <Text style={[styles.label, { color: theme.muted }]}>{label} (needed)</Text>
      <Note theme={theme} tone="text">Cozy could not find this in the file. Type it in from the document.</Note>
      <TextInput accessibilityLabel={label} value={value} onChangeText={setValue} maxLength={2000} editable={!busy}
        style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
      <Btn theme={theme} primary label={`Add ${label.toLowerCase()}`} disabled={busy || !value.trim()} onPress={() => onSupply(value.trim())} />
    </View>
  );
}

/** Step 3 (documents): accept, edit, reject or leave each detail. Nothing is added until "Add to my home". */
function Candidates({ view, busy, onReview, onSupply, onAdd, onDiscard, theme }: {
  view: AskIntakeView; busy: boolean; theme: Theme; onAdd(): void; onDiscard(): void;
  onReview(id: string, action: 'CONFIRM' | 'CORRECT' | 'REJECT', value?: string): void; onSupply(fieldKey: string, value: string): void;
}) {
  const typedIn = (view.missingRequiredFields ?? []).filter(f => !f.hasRow);
  const allowed = canAddToHome(view);
  const inspection = view.kind === 'INSPECTION_REPORT';
  const accepted = view.candidates.filter(c => c.reviewStatus === 'CONFIRMED').length;
  const undecided = view.candidates.filter(c => c.reviewStatus === 'PENDING').length;
  return (
    <View style={styles.gap}>
      <Note theme={theme} tone="text">
        Cozy read this as {kindLabel(view.kind)}{view.classification ? ` (${confidenceLabel(view.classification.confidence).text})` : ''}.{' '}
        {inspection ? 'Accept the findings you want. Only those are added, as a new inspection report.' : 'Check each detail. Nothing is added to your home until you choose to.'}
      </Note>
      {!view.candidates.length ? <Note theme={theme} tone="caution">{inspection ? 'No findings could be read from this report, so there is nothing to add.' : 'Nothing could be read from this file.'}</Note> : null}
      {view.candidates.map(c => (
        <CandidateRow key={`${c.id}:${c.reviewStatus}:${c.effectiveValue}`} theme={theme} candidate={c} busy={busy} editable={!inspection}
          onReview={(action, value) => onReview(c.id, action, value)} />
      ))}
      {typedIn.map(f => <MissingDetail key={f.fieldKey} theme={theme} label={f.label} busy={busy} onSupply={value => onSupply(f.fieldKey, value)} />)}
      {view.missingRequired.length ? <Note theme={theme} tone="caution">Still needed before this can be added: {view.missingRequired.join(', ')}.</Note> : null}
      {!inspection && !view.missingRequired.length && !allowed ? <Note theme={theme}>Accept or edit the details marked “needed” to continue. Others can stay undecided.</Note> : null}
      {inspection && view.candidates.length ? <Note theme={theme}>{accepted} accepted · {undecided} undecided · {view.candidates.length - accepted - undecided} rejected</Note> : null}
      <View style={styles.row}>
        <Btn theme={theme} primary disabled={busy || !allowed} onPress={onAdd}
          label={inspection ? `Create the report from ${accepted} accepted ${accepted === 1 ? 'finding' : 'findings'}` : 'Add to my home'} />
        <Btn theme={theme} label="Remove file" disabled={busy} onPress={onDiscard} />
      </View>
    </View>
  );
}

const CORE_LABEL_FIELDS = new Set(['manufacturer', 'modelNumber', 'serialNumber', 'brand', 'model', 'serialNo']);

/** Expandable photo preview for checking scanned label details against the original image. */
function LabelPhotoPreview({ photoUri, propertyId, recordId, online, theme }: { photoUri: string | null; propertyId: string; recordId: string; online: boolean; theme: Theme }) {
  const [uri, setUri] = useState<string | null>(photoUri);
  const [large, setLarge] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  useEffect(() => { if (photoUri) setUri(photoUri); }, [photoUri]);
  const loadKept = async () => {
    setState('loading');
    try {
      const { currentVersion } = await api.homeRecords.get(propertyId, recordId);
      if (!currentVersion?.downloadUrl) return setState('failed');
      void api.homeRecords.registerDownload(propertyId, recordId, currentVersion.id).catch(() => undefined);
      setUri(currentVersion.downloadUrl);
      setState('idle');
    } catch { setState('failed'); }
  };
  if (uri) {
    return (
      <Pressable accessibilityRole="imagebutton" accessibilityLabel="Photo of the label" accessibilityHint={large ? 'Makes it smaller' : 'Shows all of it, larger'}
        onPress={() => setLarge(l => !l)} style={[styles.photoWrap, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
        <Image source={{ uri }} resizeMode={large ? 'contain' : 'cover'} onError={() => { setUri(null); setState('failed'); }}
          style={[styles.photo, { height: large ? 380 : 165 }]} />
        <View pointerEvents="none" style={[styles.photoBadge, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.photoBadgeText, { color: theme.text }]}>{large ? 'Smaller' : 'Tap to enlarge'}</Text>
        </View>
      </Pressable>
    );
  }
  return (
    <View style={styles.gapSmall}>
      {state === 'failed' ? <Note theme={theme} tone="critical">We couldn’t show the photo.</Note> : null}
      <View style={styles.row}>
        <Btn theme={theme} label={state === 'loading' ? 'Getting the photo…' : state === 'failed' ? 'Try the photo again' : 'See the photo'}
          disabled={!online || state === 'loading'} onPress={() => void loadKept()} />
      </View>
    </View>
  );
}

/** Step 3 (label): the draft inventory item. It is only an inventory item after "Add to inventory". */
function LabelReview({ leaving, view, photoUri, propertyId, online, busy, onSaveAndConfirm, onConfirm, onReject, theme }: {
  leaving: Leaving; view: AskIntakeView; photoUri: string | null; propertyId: string; online: boolean; busy: boolean; theme: Theme;
  onSaveAndConfirm(patch: Record<string, string | null>): void; onConfirm(): void; onReject(): void;
}) {
  const draft = view.labelDraft!;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(draft.fields.map(f => [f.key, f.value ?? ''])));
  const [name, setName] = useState(draft.name ?? '');
  const [roomId, setRoomId] = useState(draft.roomId ?? '');
  const rooms = draft.rooms ?? [];
  const nameChanged = name.trim() !== (draft.name ?? '').trim();
  const roomChanged = roomId !== (draft.roomId ?? '');
  const dirty = draft.fields.some(f => (values[f.key] ?? '') !== (f.value ?? '')) || roomChanged || nameChanged;
  useEffect(() => { leaving.current = dirty ? { busy } : null; return () => { leaving.current = null; }; });
  const empty = draft.fields.every(f => !(values[f.key] ?? '').trim());
  const visibleFields = draft.fields.filter(f => (values[f.key] ?? '').trim() || f.value || CORE_LABEL_FIELDS.has(f.key));
  const buildPatch = () => ({
    ...Object.fromEntries(draft.fields.map(f => [f.key, values[f.key]?.trim() || null])),
    ...(nameChanged ? { name: name.trim() || null } : {}), ...(roomChanged ? { roomId: roomId || null } : {}),
  });
  const submit = () => {
    if (dirty) onSaveAndConfirm(buildPatch());
    else onConfirm();
  };
  const field = (key: string, label: string, value: string, onChange: (v: string) => void, note?: string, placeholder?: string) => (
    <View key={key} style={styles.gapSmall}>
      <Text style={[styles.label, { color: theme.text }]}>{label}{note ? <Text style={[styles.small, { color: theme.muted }]}>  {note}</Text> : null}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={theme.muted} maxLength={160} editable={!busy}
        autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
    </View>
  );
  return (
    <View style={styles.gap}>
      <Note theme={theme} tone="text">Cozy read these details from the label. Check them against the photo. This is a draft; it is not in your inventory yet.</Note>
      <LabelPhotoPreview photoUri={photoUri} propertyId={propertyId} recordId={view.recordId} online={online} theme={theme} />
      {empty ? <Note theme={theme} tone="caution">No details could be read from this photo. You can type them in, or reject it.</Note> : null}
      {field('name', 'Name (optional)', name, setName, undefined, 'Left blank, it’s named from the label')}
      {visibleFields.map(f => field(f.key, f.label, values[f.key] ?? '', v => setValues(c => ({ ...c, [f.key]: v })),
        f.confidence === null ? undefined : confidenceLabel(f.confidence).text))}
      {rooms.length ? (
        <View style={styles.gap}>
          <Text style={[styles.label, { color: theme.text }]}>Room</Text>
          <View accessibilityRole="radiogroup" style={styles.row}>
            <Radio theme={theme} label="No room yet" selected={!roomId} disabled={busy} onPress={() => setRoomId('')} />
            {rooms.map(r => <Radio key={r.id} theme={theme} label={r.name} selected={roomId === r.id} disabled={busy} onPress={() => setRoomId(r.id)} />)}
          </View>
        </View>
      ) : null}
      <View style={styles.row}>
        <Btn theme={theme} primary label={busy ? 'Adding…' : dirty ? 'Save & add to inventory' : 'Add to inventory'} disabled={busy || empty} onPress={submit} />
        <Btn theme={theme} label="Reject" disabled={busy} onPress={onReject} />
      </View>
    </View>
  );
}

function Provenance({ view, onOriginal, theme }: { view: AskIntakeView; onOriginal(): void; theme: Theme }) {
  const { original, reader, pageAndRegion } = view.provenance;
  return (
    <Disclosure theme={theme} title="Where this came from">
      <Note theme={theme} tone="text">Original: {original.fileName} · {formatBytes(original.sizeBytes)} · added {formatDay(original.uploadedAt)}</Note>
      <Note theme={theme} tone="text">Checks: {original.contentChecks}</Note>
      <Note theme={theme} tone="text">Read by: {reader.status === 'AVAILABLE' ? reader.value.name : reader.reason}</Note>
      <Note theme={theme} tone="text">Page and place: {pageAndRegion.status === 'NOT_RECORDED' ? pageAndRegion.reason : `Recorded for ${pageAndRegion.value.located} of ${pageAndRegion.value.total} details`}</Note>
      <Btn theme={theme} label="Show the original in my documents" onPress={onOriginal} />
    </Disclosure>
  );
}

/** Add a file to the home (web AskIntakeDialog): kept first, read only with consent, reviewed detail by detail, then added. */
export function IntakeSheet({ open, propertyId, presetKind: asked, onClose, onAsk, onEdit, accountId, resumeRecordId = null, toRead = false, onResumed, held }: IntakeSheetProps) {
  const theme = useTheme();
  const insets = useInsets();
  const intake = useIntake(propertyId, open, accountId);
  const { resume } = intake;
  // Once per opening: a file removed or finished afterwards is not reopened.
  const resumed = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { resumed.current = null; return; }
    if (!resumeRecordId || resumed.current === resumeRecordId) return;
    resumed.current = resumeRecordId;
    void resume(resumeRecordId).then(shown => { if (shown) onResumed?.(resumeRecordId); });
  }, [open, resumeRecordId, resume]); // eslint-disable-line react-hooks/exhaustive-deps
  const { view, config, busy } = intake;
  const online = useOnline();
  const waiting = !!held?.has(view ? `step:${view.recordId}` : 'upload');
  // Whether the step that reads the file is open. Undecided (null): only when that is what the person came for, or the server asked something.
  const [reading, setReading] = useState<boolean | null>(null);
  // Kept for every file added in one sitting: going back to everyone without saying so would share a private file.
  const [visibility, setVisibility] = useState('HOUSEHOLD');
  // A report in photos was kept, and its PDF is being added instead.
  const [report, setReport] = useState(false);
  // Local URI of the picked photo, kept for side-by-side label review.
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const presetKind = report ? 'INSPECTION_REPORT' as const : asked;
  const leaving: Leaving = useRef(null);
  const labelScan = presetKind === 'APPLIANCE_LABEL';
  const inspection = presetKind === 'INSPECTION_REPORT';
  useEffect(() => { if (!open) { setReading(null); setReport(false); setVisibility('HOUSEHOLD'); setPhotoUri(null); } }, [open]);
  useEffect(() => { setVisibility('HOUSEHOLD'); setPhotoUri(null); }, [propertyId]);
  // A label photo is read on our own server, so there is no AI consent to give: it is read as soon as it is kept (web).
  const autoRead = useRef<string | null>(null);
  useEffect(() => {
    if (!open || !labelScan || !view || view.state !== 'UPLOADED' || busy || waiting || !online || autoRead.current === view.recordId) return;
    if (!view.provenance.original.mimeType.startsWith('image/')) return;
    autoRead.current = view.recordId;
    void intake.read('APPLIANCE_LABEL', false);
  }, [open, labelScan, view, busy, waiting, online]); // eslint-disable-line react-hooks/exhaustive-deps
  const askAbout = (question: string) => { onClose(); onAsk(question); };
  const startOver = () => { intake.reset(); setReading(null); setReport(false); setPhotoUri(null); };
  const replace = () => { startOver(); setReport(true); };
  const edit = onEdit && (config?.visibilities?.length ?? 0) > 1 ? (recordId: string) => { onClose(); onEdit(recordId); } : undefined;
  const saving = busy === 'SAVING';
  /** Close, a swipe and Android back: nothing typed and no file still to be sent is dropped without a word. */
  const close = () => {
    const { batch } = intake;
    const unsent = batch && !view ? batch.total - batch.saved.length : 0;
    if (batch && unsent > 0) {
      const sending = busy === 'UPLOADING' || intake.pending;
      const files = `${unsent} of ${batch.total} ${batch.total === 1 ? 'file' : 'files'}`;
      Alert.alert(sending ? 'Stop adding files?' : 'Leave without them?', sending ? `${files} ${unsent === 1 ? 'isn’t' : 'aren’t'} saved yet. One that is on its way may still be saved; the rest won’t be.` : `${files} ${unsent === 1 ? 'wasn’t' : 'weren’t'} saved.`,
        [{ text: sending ? 'Keep adding' : 'Stay', style: 'cancel' }, { text: sending ? 'Stop' : 'Leave', style: 'destructive', onPress: onClose }]);
      return;
    }
    const edits = leaving.current;
    if (!edits) return onClose();
    // Already being saved: it closes, or says why not, when that is done.
    if (edits.busy) return;
    const ask = (why: string) => Alert.alert('Leave without saving?', why, [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard changes', style: 'destructive', onPress: onClose }]);
    if (!edits.save) return ask(online ? 'What you changed here hasn’t been saved.' : 'You’re offline, so your changes can’t be saved now. The file itself is saved.');
    void edits.save().then(ok => { if (ok) onClose(); else ask('Your changes couldn’t be saved. The file itself is saved.'); });
  };
  const original = view?.provenance.original;
  // Nothing that step could do: the words of a report in photos can't be read.
  const unreadable = !!original && (view?.kind === 'INSPECTION_REPORT' || (inspection && !reading)) && reportInPhotos(original.mimeType, original.fileName);
  const asksMore = Boolean(view?.choice || view?.needsDetails);
  const question = view ? resultQuestion(view) : null;

  let body: React.ReactNode;
  if (!propertyId) body = <Note theme={theme} tone="text">Select a home to add a file to it.</Note>;
  else if (!config) body = intake.configFailed
    ? <View style={styles.gap}><Note theme={theme} tone="caution">This could not be loaded.</Note><Btn theme={theme} label="Try again" onPress={intake.reloadConfig} /></View>
    : <ActivityIndicator color={theme.brand} />;
  else if (!view && busy === 'READING') body = <ActivityIndicator color={theme.brand} />;
  else if (waiting) body = <Note theme={theme} tone="text">{view
    ? 'A step you sent earlier on this file hasn’t been confirmed yet. You can go on with it once that’s settled.'
    : 'A file you added earlier hasn’t been confirmed yet. You can add another once that’s settled. Close this to see where it stands.'}</Note>;
  else if (!view && intake.batch) body = (
    <BatchStep theme={theme} batch={intake.batch} sending={busy === 'UPLOADING' || intake.pending} busy={Boolean(busy) || intake.pending || !online} chosen={visibility} onEdit={edit}
      onRetry={() => void intake.uploadAll(intake.batch!.failed.map(f => f.file), visibility)} onShow={() => askAbout(ORIGINAL_QUESTION)} onAnother={startOver} />
  );
  else if (!view) body = <Picker theme={theme} visibility={visibility} onVisibility={setVisibility} config={config} saving={busy === 'UPLOADING'} busy={busy === 'UPLOADING' || !online} labelScan={labelScan} inspection={inspection}
    saved={inspection ? <Disclosure theme={theme} title="Choose one already saved"><SavedFiles theme={theme} propertyId={propertyId} busy={Boolean(busy) || !online} onPick={id => void resume(id)} /></Disclosure> : null}
    onFile={(file, visibility) => { setPhotoUri(file.mimeType?.startsWith('image/') ? file.uri : null); void intake.upload(file, visibility); }}
    onFiles={(files, visibility) => void intake.uploadAll(files, visibility)} />;
  else if (view.state === 'DISCARDED') body = (
    <View style={styles.gap}>
      <Note theme={theme} tone="text">The file was removed. It stays in the Home Records trash for 30 days in case you change your mind.</Note>
      <Btn theme={theme} label="Add another file" onPress={startOver} />
    </View>
  );
  else if (busy === 'READING' && (labelScan || view.kind === 'APPLIANCE_LABEL')) body = (
    <View style={[styles.callout, styles.readingCard, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
      <ActivityIndicator size="small" color={theme.brand} />
      <View style={styles.fill}>
        <Text style={[styles.body, styles.semibold, { color: theme.text }]}>Reading the label…</Text>
        <Note theme={theme}>Checking brand, model and serial number. This can take a few seconds.</Note>
      </View>
    </View>
  );
  else if (view.state === 'UPLOADED' && (unreadable || !(reading ?? (inspection || labelScan || toRead || asksMore)))) body = (
    <SavedStep key={view.recordId} theme={theme} view={view} existing={intake.existing} asReport={inspection} leaving={leaving} onReplace={replace} busy={saving} online={online} onDescribe={intake.describe} onDone={onClose} onRead={() => setReading(true)}
      onShow={() => askAbout(ORIGINAL_QUESTION)} onAnother={startOver} onDiscard={() => void intake.discard()} />
  );
  else if (view.state === 'UPLOADED') body = (
    <ReadStep key={`${view.recordId}:${view.choice?.reason ?? ''}:${Boolean(view.needsDetails)}`} theme={theme} view={view} config={config}
      busy={busy === 'READING' || saving || !online} pending={intake.pending} presetKind={view.kind ?? presetKind}
      onRead={(kind, acknowledged, inspection) => void intake.read(kind, acknowledged, inspection)} onKeep={() => { intake.setReadAside(); setReading(false); }} onReplace={replace} />
  );
  else if (view.state === 'REVIEW' && view.labelDraft) body = (
    <LabelReview leaving={leaving} key={view.generatedAt} theme={theme} view={view} photoUri={photoUri} propertyId={propertyId} online={online} busy={saving || !online}
      onSaveAndConfirm={patch => void intake.saveAndConfirmLabel(patch)} onConfirm={() => void intake.confirmLabel()} onReject={() => void intake.rejectLabel()} />
  );
  else if (view.state === 'REVIEW' && view.inspection) body = (
    <View style={styles.gap}>
      <Note theme={theme} tone="text">
        An inspection report was created with the {view.inspection.findingCount} {view.inspection.findingCount === 1 ? 'finding' : 'findings'} you accepted. Go through them to decide what to do about each one.
      </Note>
      <View style={styles.row}>
        {question ? <Btn theme={theme} primary label="Review the findings" onPress={() => askAbout(question)} /> : null}
        <Btn theme={theme} label="Add another file" onPress={startOver} />
      </View>
    </View>
  );
  else if (view.state === 'REVIEW') body = (
    <Candidates theme={theme} view={view} busy={saving || !online}
      onReview={(id, action, value) => void intake.review(id, action, value)} onSupply={(key, value) => void intake.supply(key, value)}
      onAdd={() => void intake.addToHome()} onDiscard={() => void intake.discard()} />
  );
  else body = (
    <View style={styles.gap}>
      <Note theme={theme} tone="text">{view.result ? RESULT_DONE[view.result.entityType].done
        : view.labelDraft?.status === 'CONFIRMED' ? 'This label was added to your inventory before, but that item has since been deleted. The original is still in your Home Records.'
        : 'Rejected. Nothing was added to your home. The original is still in your Home Records.'}</Note>
      <View style={styles.row}>
        {question && view.result ? <Btn theme={theme} primary label="Show it in my home record" onPress={() => askAbout(question)} /> : null}
        {!view.result && (view.labelDraft?.status === 'DISMISSED' || view.labelDraft?.status === 'CONFIRMED')
          ? <Btn theme={theme} primary label="Read the label again" disabled={Boolean(busy) || !online} onPress={() => void intake.readLabelAgain()} /> : null}
        <Btn theme={theme} label="Add another file" onPress={startOver} />
      </View>
    </View>
  );

  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <View style={styles.header}>
          <View style={styles.fill}>
            <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{labelScan ? 'Scan an appliance label' : inspection ? 'Add an inspection report' : 'Add a file to your home'}</Text>
            <Note theme={theme}>{labelScan ? 'Cozy reads the brand, model and serial number; you check them before the item is added.' : inspection ? 'Cozy lists what the inspector found; you decide what is kept.' : 'It is kept in your Home Records. Having Cozy read it is up to you.'}</Note>
          </View>
          <RoundButton icon="close" label="Close" onPress={close} />
        </View>
        <ConnectionBanner />
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
          <View accessibilityLiveRegion="polite" style={styles.gap}>
            {intake.notice ? <Note theme={theme} tone="text">{intake.notice}</Note> : null}
            {view && intake.existing ? <OtherAudience theme={theme} title={view.title} visibility={view.visibility} chosen={visibility} disabled={Boolean(busy) || !online} onEdit={edit && (() => edit(view.recordId))} /> : null}
            {body}
            {intake.error || intake.pending ? (
              <View style={[styles.callout, { backgroundColor: theme.subtle, borderColor: intake.pending ? theme.caution : theme.critical }]}>
                <View style={styles.alertHead}>
                  <Icon name="alert" size={18} color={intake.pending ? theme.caution : theme.critical} />
                  {intake.error ? <Text accessibilityRole="alert" style={[styles.small, styles.fill, { color: intake.pending ? theme.text : theme.critical }]}>{intake.error}</Text> : null}
                </View>
                {intake.pending ? <Btn theme={theme} center primary={!intake.unresolved} label="Check again" disabled={Boolean(busy) || !online} onPress={() => void intake.checkAgain()} /> : null}
                {intake.unresolved ? <Btn theme={theme} center primary label="Try again" hint="Sends the same request again; it can’t happen twice" disabled={Boolean(busy) || !online} onPress={() => void intake.tryAgain()} /> : null}
              </View>
            ) : null}
            {view && view.state !== 'DISCARDED' && view.state !== 'UPLOADED' ? <Provenance theme={theme} view={view} onOriginal={() => askAbout(ORIGINAL_QUESTION)} /> : null}
          </View>
        </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 16 },
  content: { padding: 16, paddingBottom: 40 },
  title: { ...HEADING, fontSize: 22, lineHeight: 30 },
  eyebrow: { fontSize: 13, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '700' },
  bold: { fontWeight: '700' },
  gap: { gap: 10 },
  gapSmall: { gap: 4 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  semibold: { fontWeight: '600' },
  radio: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  radioWords: { flexShrink: 1, flexGrow: 1 },
  sources: { flexDirection: 'row', gap: 10 },
  source: { flex: 1, alignItems: 'center', gap: 8, borderRadius: 20, paddingVertical: 18, paddingHorizontal: 6 },
  sourceText: { fontSize: 15, fontWeight: '500' },
  input: { minHeight: TOUCH, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, fontSize: 16 },
  callout: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: TOUCH, justifyContent: 'center', borderWidth: 1, borderRadius: TOUCH / 2, paddingHorizontal: 14 },
  middle: { alignItems: 'center' },
  savedHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  savingBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  readingCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  alertHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  photoWrap: { borderRadius: 18, borderWidth: 1, overflow: 'hidden', position: 'relative' },
  photo: { width: '100%' },
  photoBadge: { position: 'absolute', right: 10, bottom: 10, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  photoBadgeText: { fontSize: 12, fontWeight: '600' },
  consent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  candidate: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 6 },
  disclosure: { borderRadius: 22, paddingHorizontal: 16, paddingVertical: 6, gap: 8 },
  disclosureHead: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
});
