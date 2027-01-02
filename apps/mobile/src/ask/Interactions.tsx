import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { ExecutionAction } from '../api/endpoints';
import { useOnline } from '../state/connection';
import { Icon } from '../ui/Icon';
import { Tap } from '../ui/Tap';
import { HEADING, lift, TOUCH, useTheme, type Theme } from '../ui/theme';
import type { AskConfirmation } from './contracts';
import { journeyWords } from './plainWords';
import { FormSheet } from '../ui/FormSheet';
import { dateWords } from '../ui/DateField';
import { editorFieldProblem, normalizeEditorValue, type EditorField } from './capture';
import { EditorRow, FormCard } from './FormRows';
import type { DecodedAnswer } from './decode';

/** What the conversation knows about the action in flight on one answer. */
export type TurnWork =
  | { state: 'working' }
  | { state: 'pending' }
  /** A lookup could not establish the outcome. Only the person can send the same request again. */
  | { state: 'unresolved' }
  /** An operation from before the app or conversation was last closed is still unsettled for this answer. */
  | { state: 'held' }
  /** No connection: nothing can be sent, and nothing is queued. */
  | { state: 'offline' }
  | { state: 'error'; message: string };

/** While an action is in flight or its outcome is unknown, no other action on the answer is offered. */
export const isBusy = (work?: TurnWork) => !!work && work.state !== 'error';

export interface InteractionProps {
  answer: DecodedAnswer;
  work?: TurnWork;
  homes: Array<{ id: string; label: string }>;
  onAct(action: ExecutionAction, body: Record<string, unknown>): void;
  /** Look the outcome up, or (`resend`) send the same request again after it could not be established. */
  onCheckAgain(resend?: boolean): void;
  /** The form this review came from counted its steps; the review is the last of them. */
  step?: number;
  /** Opens the form this review came from. */
  onEdit?(): void;
}

type EditableField = AskConfirmation['editableFields'][number];

// Same rule as the web ConfirmationCard: these actions need an explicit tick before the button works.
const EXPLICIT_CONSENT = /\b(?:delete|remove|cancel|file\s+claim|submit\s+claim|invite|share|export|abandon|revoke|stop\s+project|dispute|appeal|book)\b/i;
const ENTITY_PICKERS = new Set(['inventory-entity-selection', 'warranty-selection', 'room-selection', 'hvac-system-selection']);

const expired = (iso: string) => Date.parse(iso) <= Date.now();

/**
 * The step an answer is waiting on, if any (web: ExecutionCard): pick a home, answer a clarification,
 * review a confirmation, or check an outcome that is not known yet. Exactly one is shown.
 */
export function Interaction(props: InteractionProps) {
  const { answer } = props;
  const status = answer.status;
  if (status === 'NEEDS_PROPERTY') return <PropertySelectionCard {...props} />;
  if (answer.confirmation && (status === 'RUNNING' || status === 'OUTCOME_UNKNOWN')) return <PendingOutcomeCard {...props} confirmation={answer.confirmation} />;
  if (answer.confirmation && status === 'NEEDS_CONFIRMATION') {
    const c = answer.confirmation;
    // A new version or a different proposal at the same version starts a fresh review (consent, edits).
    return <ConfirmationCard key={`${c.confirmationId}:${c.version}:${JSON.stringify(c.fields)}`} {...props} confirmation={c} />;
  }
  if (answer.clarification) {
    // An entity question answered by a list with row buttons is answered from the list, not this card (web parity).
    const answeredByList = status === 'NEEDS_ENTITY' && answer.blocks.some(b => b.type === 'GROUPED_LIST' && ENTITY_PICKERS.has(b.id)
      && b.sections.some(s => s.items.some(i => (i.actions?.length ?? 0) > 0)));
    if (!answeredByList) return <ClarificationCard key={answer.clarification.version} {...props} clarification={answer.clarification} />;
  }
  return null;
}

export function Panel({ theme, label, children }: { theme: Theme; label: string; children: React.ReactNode }) {
  return (
    <View accessibilityLabel={label} style={[styles.panel, { backgroundColor: theme.surface }, lift(theme)]}>
      {children}
    </View>
  );
}

export function Btn({ label, onPress, disabled, kind = 'secondary', theme, hint, wide }: {
  label: string; onPress(): void; disabled?: boolean; kind?: 'primary' | 'secondary' | 'quiet' | 'danger'; theme: Theme; hint?: string; /** The full width of the card: the step that moves it on, and the way out under it. */ wide?: boolean;
}) {
  const bg = kind === 'primary' ? theme.brand : kind === 'danger' ? theme.critical : kind === 'quiet' ? 'transparent' : theme.tint;
  const fg = kind === 'primary' || kind === 'danger' ? theme.brandText : kind === 'quiet' ? theme.brand : theme.onTint;
  return (
    <Tap accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={[styles.button, wide && styles.wide, { backgroundColor: bg, opacity: disabled ? 0.5 : 1 }]}>
      <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
    </Tap>
  );
}

/** One answer to choose from a list of them, as a row that holds as many lines as it needs. */
export function PickRow({ label, detail, onPress, disabled, theme }: { label: string; detail?: string | null; onPress(): void; disabled?: boolean; theme: Theme }) {
  return (
    <Tap accessibilityRole="button" accessibilityLabel={detail ? `${label} · ${detail}` : label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.pick, { backgroundColor: theme.tint, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
      <View style={styles.pickWords}>
        <Text style={[styles.pickLabel, { color: theme.onTint }]}>{label}</Text>
        {detail ? <Text style={[styles.small, { color: theme.text }]}>{detail}</Text> : null}
      </View>
      <Icon name="next" size={18} color={theme.onTint} />
    </Tap>
  );
}

export function WorkStatus({ work, onCheckAgain, theme }: { work?: TurnWork; onCheckAgain(resend?: boolean): void; theme: Theme }) {
  const online = useOnline();
  // The screen says it is offline once, not on every answer.
  if (!work || work.state === 'offline') return null;
  if (work.state === 'working') return <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.muted }]}>Working…</Text>;
  if (work.state === 'error') return <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{work.message}</Text>;
  if (work.state === 'held') {
    return (
      <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.text }]}>
        Something you sent earlier for this hasn’t been confirmed yet. You can act on it once that’s settled.
      </Text>
    );
  }
  const unresolved = work.state === 'unresolved';
  return (
    <View style={styles.gap}>
      <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.text }]}>
        {unresolved
          ? 'We couldn’t confirm whether that went through. Check again, or try again: trying again reuses the same request, so it can’t be applied twice.'
          : 'We lost the connection before hearing back. Checking picks up the result and won’t apply it twice.'}
      </Text>
      <View style={styles.row}>
        <Btn theme={theme} label="Check again" disabled={!online} onPress={() => onCheckAgain()} />
        {unresolved ? <Btn theme={theme} label="Try again" disabled={!online} hint="Sends the same request again; it can’t be applied twice" onPress={() => onCheckAgain(true)} /> : null}
      </View>
    </View>
  );
}

export function PropertySelectionCard({ homes, work, onAct, onCheckAgain }: InteractionProps) {
  const theme = useTheme();
  const busy = isBusy(work);
  if (!homes.length) return null;
  return (
    <Panel theme={theme} label="Select a home">
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Which home is this about?</Text>
      {homes.map(home => (
        <PickRow key={home.id} theme={theme} label={home.label} disabled={busy} onPress={() => onAct('property', { propertyId: home.id })} />
      ))}
      <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
    </Panel>
  );
}

export function ClarificationCard({ clarification, work, onAct, onCheckAgain }: InteractionProps & { clarification: NonNullable<DecodedAnswer['clarification']> }) {
  const theme = useTheme();
  const [answer, setAnswer] = useState('');
  const [typingDetail, setTypingDetail] = useState(clarification.options.length === 0);
  const busy = isBusy(work);
  const isExpired = expired(clarification.expiresAt);
  const choose = (option?: { operationId: string; optionId?: string }) => {
    if (busy || isExpired || (!option && !answer.trim())) return;
    onAct('clarifications', {
      clarificationVersion: clarification.version,
      ...(option ? (option.optionId ? { optionId: option.optionId } : { operationId: option.operationId }) : { answer: answer.trim() }),
    });
  };
  return (
    <Panel theme={theme} label="One detail needed">
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{clarification.question}</Text>
      {clarification.options.map(option => (
        <PickRow key={option.optionId ?? option.operationId} theme={theme} label={option.label} disabled={busy || isExpired} onPress={() => choose(option)} />
      ))}
      {clarification.allowFreeText ? (
        typingDetail ? (
          <View style={styles.gap}>
            <TextInput
              accessibilityLabel="Your answer"
              placeholder={clarification.options.length ? 'Or type a specific detail' : 'Type your answer'}
              placeholderTextColor={theme.muted}
              value={answer} onChangeText={setAnswer} maxLength={500} editable={!busy && !isExpired}
              onSubmitEditing={() => choose()} returnKeyType="send" autoFocus={clarification.options.length > 0}
              style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]}
            />
            {!clarification.options.length || answer.trim().length > 0 ? (
              <Btn theme={theme} kind="primary" wide label="Continue" disabled={busy || isExpired || !answer.trim()} onPress={() => choose()} />
            ) : null}
          </View>
        ) : (
          <Btn theme={theme} kind="quiet" wide label="Or type a specific detail" disabled={busy || isExpired} onPress={() => setTypingDetail(true)} />
        )
      ) : null}
      {isExpired
        ? <Text style={[styles.small, { color: theme.caution }]}>This question expired. Ask again to use current records.</Text>
        : <Btn theme={theme} kind="quiet" wide label="Never mind" disabled={busy} onPress={() => onAct('cancel', {})} hint="Cancels this request. Nothing has changed yet." />}
      <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
    </Panel>
  );
}

/** A value of a review as a row of the same form every record is edited in. */
const asRow = (f: EditableField): EditorField => ({ key: f.key, label: f.label, kind: f.type as EditorField['kind'], section: '', required: !f.optional, options: f.options,
  maxLength: f.type === 'TEXTAREA' ? 2000 : f.type === 'MONEY' ? 11 : 160 });

/** What a review lets be corrected, all of it at once, in the form's own screen. */
function ReviewForm({ title, fields, open, onClose, onSave, theme }: {
  title: string; fields: EditableField[]; open: boolean; onClose(): void; onSave(edits: Record<string, string>): void; theme: Theme;
}) {
  const recorded = () => Object.fromEntries(fields.map(f => [f.key, f.value]));
  const [values, setValues] = useState<Record<string, string>>(recorded);
  const [tried, setTried] = useState(false);
  const changed = fields.filter(f => (values[f.key] ?? '').trim() !== f.value);
  // The server keeps a value it was given; it takes no blank in place of one.
  const problem = (f: EditableField) => {
    const text = normalizeEditorValue(asRow(f), values[f.key] ?? '');
    return !text ? (f.value || !f.optional ? 'Fill this in.' : null) : editorFieldProblem(asRow(f), text);
  };
  const save = () => {
    setTried(true);
    if (!changed.length || fields.some(f => problem(f))) return;
    onSave(Object.fromEntries(changed.map(f => [f.key, (values[f.key] ?? '').trim()])));
  };
  const leave = () => { setValues(recorded()); setTried(false); onClose(); };
  return (
    <FormSheet visible={open} title={title} onCancel={leave} onAside={onClose} footer={<>
      {tried && !changed.length ? <Text style={[styles.small, { color: theme.muted }]}>Nothing has changed yet.</Text> : null}
      <Btn theme={theme} wide kind="primary" label="Back to review" hint="Shows the change to confirm. Nothing is saved yet." onPress={save} />
    </>}>
      <FormCard theme={theme}>
        {fields.map((f, i) => <EditorRow key={f.key} field={asRow(f)} first={i === 0} theme={theme} value={values[f.key] ?? ''} problem={tried ? problem(f) : null} onChange={v => setValues(c => ({ ...c, [f.key]: v }))} />)}
      </FormCard>
    </FormSheet>
  );
}

const display = (field: EditableField, value: string) => {
  if (!value) return 'Not set';
  if (field.type === 'SELECT') return field.options?.find(o => o.value === value)?.label ?? value;
  if (field.type === 'MONEY') return '$' + value;
  if (field.type === 'DATE') return dateWords(value);
  return value;
};

/** "Next due date" inside a sentence; a name in capitals stays as it is. */
const lower = (label: string) => (/^\p{Lu}\p{Ll}/u.test(label) ? label[0].toLowerCase() + label.slice(1) : label);

export function ConfirmationCard({ confirmation, work, onAct, onCheckAgain, step, onEdit }: InteractionProps & { confirmation: AskConfirmation }) {
  const theme = useTheme();
  const editable = confirmation.editableFields;
  const [consent, setConsent] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const busy = isBusy(work);
  const isExpired = expired(confirmation.expiresAt);
  const needsConsent = EXPLICIT_CONSENT.test(`${confirmation.confirmLabel} ${confirmation.title}`);
  const said = /^guidance-/.test(confirmation.confirmationId) ? journeyWords : (text: string) => text;
  const destructive = /^delete\b/i.test(confirmation.confirmLabel);
  const missing = editable.filter(f => !f.optional && !f.value);
  const correct = editable.length === 1 ? `${missing.length ? 'Add' : 'Change'} ${lower(editable[0].label)}` : missing.length ? 'Add what’s missing' : 'Change details';
  const canConfirm = !busy && !isExpired && !missing.length && (!needsConsent || consent);
  return (
    <Panel theme={theme} label="Review before saving">
      <View style={styles.top}>
        <Text style={[styles.eyebrow, styles.fill, { color: destructive ? theme.critical : theme.brand }]}>
          {destructive ? 'Permanent delete · nothing changed yet' : 'Review · nothing is saved until you confirm'}
        </Text>
        {step ? <Text accessibilityLabel={`Step ${step} of ${step}`} style={[styles.eyebrow, { color: theme.muted }]}>{step} of {step}</Text> : null}
      </View>
      <View style={styles.top}>
        <Text accessibilityRole="header" style={[styles.title, styles.fill, { color: theme.text }]}>{said(confirmation.title)}</Text>
        {onEdit && !isExpired ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Edit" accessibilityHint="Goes back to what you entered. Nothing is lost." accessibilityState={{ disabled: busy }} disabled={busy} hitSlop={10} onPress={onEdit}
            style={({ pressed }) => ({ opacity: busy ? 0.5 : pressed ? 0.6 : 1 })}>
            <Text style={[styles.title, { color: theme.brand }]}>Edit</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={[styles.small, { color: theme.text }]}>{said(confirmation.description)}</Text>
      {confirmation.fields.length || editable.length ? (
        <View style={[styles.fields, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
          {confirmation.fields.map(field => (
            <View key={field.label} accessible accessibilityLabel={`${field.label}: ${field.value}`} style={styles.field}>
              <Text style={[styles.label, { color: theme.muted }]}>{field.label}</Text>
              <Text style={[styles.value, { color: theme.text }]}>{field.value}</Text>
            </View>
          ))}
          {editable.map(field => (
            <View key={field.key} accessible accessibilityLabel={`${field.label}: ${display(field, field.value)}`} style={styles.field}>
              <Text style={[styles.label, { color: theme.muted }]}>{field.label}</Text>
              <Text style={[styles.value, { color: field.value ? theme.text : theme.muted }]}>{display(field, field.value)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {editable.length ? (
        <>
          <Btn theme={theme} wide kind={missing.length ? 'primary' : 'secondary'} label={correct} disabled={busy || isExpired} onPress={() => setCorrecting(true)} />
          <ReviewForm title={correct} fields={editable} open={correcting} onClose={() => setCorrecting(false)} theme={theme}
            onSave={edits => { setCorrecting(false); onAct('confirm/edit', { confirmationVersion: confirmation.version, edits }); }} />
        </>
      ) : null}
      {needsConsent && !missing.length ? (
        <View style={styles.consent}>
          <Switch accessibilityLabel={said(confirmation.consentText)} value={consent} onValueChange={setConsent} disabled={busy || isExpired} />
          <Text style={[styles.small, { color: theme.text, flex: 1 }]}>{said(confirmation.consentText)}</Text>
        </View>
      ) : null}
      {isExpired ? <Text style={[styles.small, { color: theme.caution }]}>This review expired. Ask again to use current settings.</Text> : null}
      <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
      {/* While something is still missing, adding it is the one thing to do; agreeing and confirming come after it. */}
      <View style={styles.finish}>
        {missing.length ? null : <Btn theme={theme} wide kind={destructive ? 'danger' : 'primary'} label={/^save area details$/i.test(confirmation.confirmLabel) ? 'Save home details' : said(confirmation.confirmLabel)} disabled={!canConfirm}
          onPress={() => onAct('confirm', { confirmationVersion: confirmation.version, consentConfirmed: true })} />}
        <Btn theme={theme} wide kind="quiet" label="Cancel" disabled={busy} onPress={() => onAct('cancel', {})} />
      </View>
    </Panel>
  );
}

/**
 * A confirmed action whose outcome is not known yet (claimed, still running, or interrupted). Checking
 * re-submits the same confirmation version, which the server reconciles through its own receipt and the
 * domain command's idempotency guard: it picks up the result or resumes, never applies it twice (web parity).
 */
export function PendingOutcomeCard({ confirmation, work, onAct, onCheckAgain }: InteractionProps & { confirmation: AskConfirmation }) {
  const theme = useTheme();
  const busy = isBusy(work);
  return (
    <Panel theme={theme} label="Outcome not yet known">
      <Text style={[styles.eyebrow, { color: theme.caution }]}>Outcome not yet known</Text>
      <Text style={[styles.small, { color: theme.text }]}>
        This may still be running, or it may have finished. Checking picks up the result and won’t apply it twice.
      </Text>
      <Btn theme={theme} kind="primary" wide label="Check status" disabled={busy}
        onPress={() => onAct('confirm', { confirmationVersion: confirmation.version, consentConfirmed: true })} />
      <WorkStatus work={work} onCheckAgain={onCheckAgain} theme={theme} />
    </Panel>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: 26, padding: 18, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  fill: { flex: 1 },
  eyebrow: { fontSize: 13, fontWeight: '700' },
  title: { ...HEADING, fontSize: 17, lineHeight: 23 },
  small: { fontSize: 15, lineHeight: 21 },
  gap: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  button: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, justifyContent: 'center', alignSelf: 'flex-start' },
  wide: { alignSelf: 'stretch', alignItems: 'center' },
  finish: { gap: 2, marginTop: 4 },
  pick: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12 },
  pickWords: { flex: 1, gap: 2 },
  pickLabel: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  buttonText: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  input: { minHeight: TOUCH, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, fontSize: 16 },
  fields: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 4 },
  field: { paddingVertical: 8, gap: 4 },
  label: { fontSize: 13, fontWeight: '600' },
  value: { fontSize: 16, fontWeight: '600' },
  consent: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
