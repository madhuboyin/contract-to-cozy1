import { useContext, useId, useImperativeHandle, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { InputAccessoryView, Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { grouped } from './rowText';
import { haptics } from '../ui/haptics';
import { TypingContext, type FieldView, type TypedField } from '../ui/jumpTo';
import { DateField, type DateGrain } from '../ui/DateField';
import { Icon } from '../ui/Icon';
import { TOUCH, useTheme, type Theme } from '../ui/theme';
import { approxParts, approxText, DATE_PRECISIONS, type ApproximateDate, type DatePrecision, type EditorField } from './capture';
import { ChoiceField, CHOICES_IN_ROW } from './ChoiceField';

/** The rows every longer form is made of: what it is on the left, the value on the right, and anything longer under its name. */

export function Choice({ label, selected, onPress, disabled, theme, multiple }: {
  label: string; selected: boolean; onPress(): void; disabled?: boolean; theme: Theme; multiple?: boolean;
}) {
  return (
    <Pressable accessibilityRole={multiple ? 'checkbox' : 'radio'} accessibilityLabel={label}
      accessibilityState={multiple ? { checked: selected, disabled: !!disabled } : { selected, disabled: !!disabled }}
      disabled={disabled} onPress={() => { haptics.choose(); onPress(); }}
      style={[styles.option, { borderColor: selected ? theme.brand : theme.control, backgroundColor: selected ? theme.tint : theme.surface, opacity: disabled ? 0.5 : 1 }]}>
      {/* The mark is always there, so nothing moves when a choice is made. */}
      <View style={styles.mark}>{selected ? <Icon name="check" size={16} color={theme.onTint} strokeWidth={2.6} /> : <View style={[styles.empty, { borderColor: theme.control }, multiple && styles.box]} />}</View>
      <Text style={[styles.optionText, { color: selected ? theme.onTint : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

export function Input({ label, value, onChange, theme, disabled, multiline, keyboard, placeholder, maxLength, plain, end, grows, amount, inputRef, onLeave }: {
  label: string; value: string; /** Dollars: shown with its commas once it has been typed. */ amount?: boolean; onChange(v: string): void; theme: Theme; disabled?: boolean; multiline?: boolean;
  keyboard?: 'default' | 'number-pad' | 'decimal-pad' | 'numbers-and-punctuation' | 'email-address' | 'phone-pad' | 'url';
  placeholder?: string; maxLength?: number;
  /** In a card, whose edge is the field's edge. */
  plain?: boolean;
  /** At the end of its label's own line. */
  end?: boolean;
  /** One line to begin with, taller as more is typed. */
  grows?: boolean; /** Typing in it has ended. */ onLeave?(): void; inputRef?: Ref<ComponentRef<typeof TextInput>>;
}) {
  const own = useRef<ComponentRef<typeof TextInput>>(null);
  const [typingNow, setTypingNow] = useState(false);
  const typing = useContext(TypingContext);
  const accessoryId = useId();
  const needsDoneBar = Platform.OS === 'ios' && (keyboard === 'number-pad' || keyboard === 'decimal-pad');
  useImperativeHandle<TypedField | null, TypedField | null>(inputRef, () => own.current, []);
  useImperativeHandle<TypedField | null, TypedField | null>(typing, () => (disabled ? null : own.current), [typing, disabled]);
  return (
    <>
      <TextInput ref={own} accessibilityLabel={label} value={amount && !typingNow ? grouped(value) : value} onFocus={amount ? () => setTypingNow(true) : undefined} onBlur={amount || onLeave ? () => { setTypingNow(false); onLeave?.(); } : undefined} onChangeText={onChange} editable={!disabled} multiline={multiline} submitBehavior={onLeave ? 'blurAndSubmit' : undefined}
        keyboardType={keyboard ?? 'default'} placeholder={placeholder} placeholderTextColor={theme.muted} maxLength={maxLength}
        inputAccessoryViewID={needsDoneBar ? accessoryId : undefined}
        style={[styles.input, multiline && (grows ? styles.growing : styles.textarea), { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface, opacity: disabled ? 0.6 : 1 }, plain && styles.plain, end && styles.end]} />
      {needsDoneBar ? (
        <InputAccessoryView nativeID={accessoryId}>
          <View style={[styles.doneBar, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
            <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={() => Keyboard.dismiss()} style={styles.doneBtn}>
              <Text style={[styles.doneText, { color: theme.brand }]}>Done</Text>
            </Pressable>
          </View>
        </InputAccessoryView>
      ) : null}
    </>
  );
}

/** Room for a name and its value on one line, at the size the person reads at. */
export function useRoomForRows() {
  return useWindowDimensions().fontScale <= 1.3;
}
/** A name longer than this leaves too little of the line for what is typed. */
export const NAME_FITS = 24;
/** A longer answer than this does not fit beside its name. */
const VALUE_FITS = 22;

/** The fields of one group, as one card. */
export function FormCard({ children, theme }: { children: ReactNode; theme: Theme }) {
  return <View style={[styles.card, { borderColor: theme.control, backgroundColor: theme.surface }]}>{children}</View>;
}

export function RowName({ label, required, changed, theme, grow }: { label: string; required?: boolean; changed?: boolean; theme: Theme; grow?: boolean }) {
  return (
    <View style={grow ? styles.nameGrow : styles.name}>
      <Text style={[styles.label, { color: theme.text }]}>{label}{required ? ' *' : ''}</Text>
      {changed ? <Text style={[styles.changed, { color: theme.brand }]}>Changed</Text> : null}
    </View>
  );
}

/** One field of a card. `line`: the control draws the whole line itself, its name included. */
export function FormRow({ first, name, line, stacked, children, note, problem, view, theme, onPress }: {
  first: boolean; name?: ReactNode; line?: boolean; stacked?: boolean; children: ReactNode; note?: string | null; problem?: string | null; view?: Ref<FieldView>; theme: Theme;
  /** Pressing anywhere on the line starts typing in it. */
  onPress?(): void;
}) {
  return (
    <View ref={view} collapsable={false} style={first ? null : { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }}>
      {problem ? <View testID="field-problem-mark" style={[styles.wrong, { backgroundColor: theme.critical }]} /> : null}
      {line ? children : onPress ? (
        <Pressable accessible={false} onPress={onPress} style={stacked ? styles.stacked : styles.inline}>{name}{children}</Pressable>
      ) : <View style={styles.stacked}>{name}{children}</View>}
      {problem ? <Text style={[styles.note, styles.under, { color: theme.critical }]}>{problem}</Text> : note ? <Text style={[styles.note, styles.under, { color: theme.muted }]}>{note}</Text> : null}
    </View>
  );
}

/** A line of text or a number, with its name beside it when there is room and above it when there is not. */
export function TextRow({ name, short, first, note, problem, view, theme, after, ...input }: {
  name: ReactNode; short: boolean; first: boolean; note?: string | null; problem?: string | null; view?: Ref<FieldView>; after?: string;
} & Omit<Parameters<typeof Input>[0], 'plain' | 'end' | 'inputRef'>) {
  const room = useRoomForRows();
  const ref = useRef<ComponentRef<typeof TextInput>>(null);
  // A long name would be cut off at the end of its line, so once it is typed it gets the full width, and as many lines as it needs.
  const wraps = !input.multiline && !input.amount && (!input.keyboard || input.keyboard === 'default');
  const [long, setLong] = useState(input.value.length > VALUE_FITS);
  const spread = wraps && long;
  const beside = room && short && !input.multiline && !spread;
  return (
    <FormRow first={first} name={name} note={note} problem={problem} view={view} theme={theme} stacked={!beside} onPress={() => ref.current?.focus()}>
      <View style={beside ? styles.value : styles.valueUnder}>
        {input.amount && !beside ? <Text style={[styles.label, { color: theme.muted }]}>$</Text> : null}
        <Input {...input} multiline={input.multiline || spread} grows={input.grows || spread} theme={theme} inputRef={ref} plain end={beside} onLeave={wraps ? () => setLong(input.value.length > VALUE_FITS) : undefined} />
        {after ? <Text style={[styles.label, { color: theme.muted }]}>{after}</Text> : null}
      </View>
      {input.multiline && input.maxLength && (!input.grows || input.value.length > input.maxLength * 0.8) ? <Text accessibilityLabel={`${input.value.length} of ${input.maxLength} characters`} style={[styles.note, styles.count, { color: theme.muted }]}>{input.value.length} / {input.maxLength}</Text> : null}
    </FormRow>
  );
}

/** A yes or no at the end of its question's own line. Pressing the answer again takes it back when it can be left blank. */
export function YesNoRow({ label, value, yes, no, optional, onChange, disabled, theme, name }: {
  label: string; value: unknown; yes: string; no: string; optional: boolean; onChange(v: boolean | undefined): void; disabled?: boolean; theme: Theme; name: ReactNode;
}) {
  return (
    <View style={[styles.inline, styles.yesNo]}>
      {name}
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.pair, { borderColor: theme.control, backgroundColor: theme.surface }]}>
        {([[true, yes], [false, no]] as const).map(([answer, text]) => {
          const on = value === answer;
          return (
            <Pressable key={text} accessibilityRole="radio" accessibilityLabel={text} accessibilityState={{ selected: on, disabled: !!disabled }} accessibilityHint={on && optional ? 'Clears this answer' : undefined}
              disabled={disabled} onPress={() => { haptics.choose(); onChange(on && optional ? undefined : answer); }}
              style={[styles.half, answer && { borderRightWidth: StyleSheet.hairlineWidth, borderColor: theme.control }, { backgroundColor: on ? theme.brand : 'transparent', opacity: disabled ? 0.5 : 1 }]}>
              <Text maxFontSizeMultiplier={1.6} style={[styles.halfText, { color: on ? theme.brandText : theme.text }]}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const GRAIN: Record<DatePrecision, DateGrain> = { EXACT_DATE: 'DAY', MONTH: 'MONTH', YEAR: 'YEAR', RANGE: 'DAY', UNKNOWN: 'DAY' };
const SHORT_PRECISION: Record<DatePrecision, string> = { EXACT_DATE: 'Exact', MONTH: 'Month', YEAR: 'Year', RANGE: 'Range', UNKNOWN: 'Not sure' };

export function ApproxDate({ label, value, precisions, onChange, theme, disabled, past, min, compact }: {
  label: string; value: ApproximateDate; precisions: DatePrecision[]; onChange(v: ApproximateDate): void; theme: Theme; disabled?: boolean; past?: boolean; min?: string; compact?: boolean;
}) {
  const shown = DATE_PRECISIONS.filter(p => precisions.includes(p.value));
  const useSegmented = shown.length > 1 && shown.length <= 4;
  return (
    <View style={styles.gap}>
      {shown.length > 1 ? (
        useSegmented ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={`${label} precision`} style={[styles.segmentTrack, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
            {shown.map(p => {
              const selected = value.precision === p.value;
              return (
                <Pressable key={p.value} accessibilityRole="radio" accessibilityLabel={p.label}
                  accessibilityState={{ selected, disabled: !!disabled }} disabled={disabled}
                  onPress={() => { haptics.choose(); onChange({ precision: p.value }); }}
                  style={[styles.segment, selected && { backgroundColor: theme.surface, borderColor: theme.brand, borderWidth: 1 }, { opacity: disabled ? 0.5 : 1 }]}>
                  <Text maxFontSizeMultiplier={1.3} numberOfLines={1} style={[styles.segmentText, { color: selected ? theme.onTint : theme.muted, fontWeight: selected ? '600' : '500' }]}>
                    {SHORT_PRECISION[p.value]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View accessibilityRole="radiogroup" accessibilityLabel={`${label} precision`} style={styles.options}>
            {shown.map(p => (
              <Choice key={p.value} theme={theme} label={p.label} selected={value.precision === p.value} disabled={disabled}
                onPress={() => onChange({ precision: p.value })} />
            ))}
          </View>
        )
      ) : null}
      {value.precision === 'UNKNOWN' ? (
        <Text style={[styles.optionText, { color: theme.muted }]}>That’s fine. The date is left blank, and you can add it later.</Text>
      ) : (
        <View style={styles.gap}>
          <DateField label={value.precision === 'RANGE' ? `${label} start` : label} value={value.value ?? ''} disabled={disabled} past={past} min={min} compact={compact} grain={GRAIN[value.precision]}
            onChange={v => onChange({ ...value, value: v })} />
          {value.precision === 'RANGE' ? (
            <DateField label={`${label} end`} value={value.rangeEnd ?? ''} disabled={disabled} past={past} onChange={v => onChange({ ...value, rangeEnd: v })} />
          ) : null}
        </View>
      )}
    </View>
  );
}

const NEEDS_DOLLARS = /\$|\bUSD\b|dollar/i;
/** The amount is typed as a number; the name says what it is in. */
export const inDollars = (label: string) => (NEEDS_DOLLARS.test(label) ? label : `${label} ($)`);

/** One field of a record editor or of a review being corrected: both send every value as text. */
export function EditorRow({ field, value, onChange, theme, disabled, first, changed, problem, view, half, min }: {
  field: EditorField; value: string; onChange(v: string): void; theme: Theme; disabled?: boolean; first: boolean; changed?: boolean; problem?: string | null; view?: Ref<FieldView>;
  /** It shares its line with another date. */
  half?: boolean;
  /** The first day that can be chosen. */
  min?: string;
}) {
  const shared = { first, problem, note: field.disabledReason ?? field.helpText, view, theme };
  const label = field.kind === 'MONEY' ? inDollars(field.label) : field.label;
  const name = <RowName theme={theme} label={label} required={field.required} changed={changed} />;
  const grow = <RowName grow theme={theme} label={label} required={field.required} changed={changed} />;
  if (field.kind === 'SELECT') {
    const choices = [...(field.emptyLabel ? [{ label: field.emptyLabel, value: '' }] : []), ...(field.options ?? [])];
    if (choices.length > CHOICES_IN_ROW) return <FormRow line {...shared}><ChoiceField row={grow} label={field.label} options={choices} chosen={[value]} disabled={disabled} onToggle={onChange} /></FormRow>;
    return (
      <FormRow {...shared} name={name}>
        <View accessibilityRole="radiogroup" accessibilityLabel={field.label} style={styles.options}>
          {choices.map(o => <Choice key={o.value || 'empty'} theme={theme} label={o.label} selected={value === o.value} disabled={disabled} onPress={() => onChange(o.value)} />)}
        </View>
      </FormRow>
    );
  }
  if (field.kind === 'APPROX_DATE') {
    return <FormRow {...shared} name={name}><ApproxDate theme={theme} label={field.label} value={approxParts(value || 'EXACT_DATE|')} disabled={disabled}
      precisions={['EXACT_DATE', 'MONTH', 'YEAR', 'RANGE']} onChange={d => onChange(approxText(d))} /></FormRow>;
  }
  if (field.kind === 'DATE') {
    return half ? <FormRow {...shared} name={name}><DateField compact min={min} label={field.label} value={value} onChange={onChange} disabled={disabled} /></FormRow>
      : <FormRow line {...shared}><DateField row={grow} min={min} label={field.label} value={value} onChange={onChange} disabled={disabled} /></FormRow>;
  }
  return (
    <TextRow {...shared} name={name} short={label.length <= NAME_FITS} label={field.label} value={value} onChange={onChange} disabled={disabled} multiline={field.kind === 'TEXTAREA'}
      maxLength={field.maxLength ?? (field.kind === 'MONEY' ? 11 : undefined)}
      placeholder={field.placeholder ?? (field.kind === 'MONEY' ? '0.00' : field.required ? 'Required' : 'Optional')}
      keyboard={field.kind === 'MONEY' ? 'decimal-pad' : field.inputType === 'email' ? 'email-address' : field.inputType === 'tel' ? 'phone-pad' : 'default'} />
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  inline: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14 },
  stacked: { gap: 8, paddingHorizontal: 14, paddingVertical: 12 },
  name: { flexShrink: 1, maxWidth: '100%' },
  nameGrow: { flex: 1 },
  label: { fontSize: 16, lineHeight: 22 },
  changed: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  value: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  valueUnder: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  note: { fontSize: 14, lineHeight: 20 },
  wrong: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  count: { alignSelf: 'flex-end', paddingHorizontal: 14, paddingBottom: 8 },
  under: { paddingHorizontal: 14, paddingBottom: 10 },
  gap: { gap: 8 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  optionText: { flexShrink: 1, fontSize: 15, lineHeight: 21 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH, maxWidth: '100%', borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, justifyContent: 'center' },
  segmentTrack: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 3, gap: 3 },
  segment: { flex: 1, minHeight: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  segmentText: { fontSize: 13, lineHeight: 18 },
  mark: { width: 16, height: 16, alignItems: 'center', justifyContent: 'center' },
  empty: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  box: { borderRadius: 4 },
  yesNo: { paddingVertical: 4 },
  pair: { flexDirection: 'row', borderWidth: 1, borderRadius: 14, overflow: 'hidden' },
  half: { minWidth: 56, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  halfText: { fontSize: 16, fontWeight: '600' },
  input: { minHeight: TOUCH, minWidth: 140, flexGrow: 1, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, fontSize: 16 },
  doneBar: { flexDirection: 'row', justifyContent: 'flex-end', borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 4 },
  doneBtn: { minHeight: 36, paddingHorizontal: 12, justifyContent: 'center' },
  doneText: { fontSize: 16, fontWeight: '600' },
  growing: { paddingTop: 11, paddingBottom: 11, textAlignVertical: 'top' },
  textarea: { minHeight: 96, paddingTop: 10, textAlignVertical: 'top' },
  plain: { borderWidth: 0, borderRadius: 0, paddingHorizontal: 0, backgroundColor: 'transparent', flex: 1 },
  end: { textAlign: 'right', minHeight: 52, minWidth: 60, paddingVertical: 12 },
});
