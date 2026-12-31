import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { Sheet, useSheet } from '../ui/Sheet';
import { HEADING, TOUCH, useTheme } from '../ui/theme';
import { Btn } from './Interactions';

/** Up to this many choices are all on the page; more are chosen from a list that can be searched. */
export const CHOICES_ON_PAGE = 8;
/** In a card of rows, more than this many choices are one line that opens a list; fewer are quicker to see and press. */
export const CHOICES_IN_ROW = 4;
type Option = { label: string; value: string };
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A long list of choices as one field, and a sheet to find one in. */
export function ChoiceField({ label, options, chosen, onToggle, multiple, max, disabled, row, fitting, placeholder = 'Choose' }: {
  label: string; options: Option[]; chosen: string[]; onToggle(value: string): void; multiple?: boolean; max?: number; disabled?: boolean;
  /** One line of a card: this name on the left, what was chosen on the right. */
  row?: ReactNode;
  /** The choices that fit what was answered before: listed first, with the rest one press away. */
  fitting?: Option[];
  /** Shown when nothing is chosen yet. */
  placeholder?: string;
}) {
  const theme = useTheme();
  const sheet = useSheet();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const names = options.filter(o => chosen.includes(o.value)).map(o => o.label);
  const said = names.length > 2 ? `${names.length} chosen` : names.join(', ');
  const words = plain(query).split(/\s+/).filter(Boolean);
  const [everything, setEverything] = useState(false);
  const none = options.filter(o => /^none$/i.test(o.label));
  // What was already picked stays in view, whether or not it fits.
  const likely = fitting?.length && !everything ? [...none, ...options.filter(o => !none.includes(o) && (fitting.includes(o) || chosen.includes(o.value)))] : null;
  const found = words.length ? options.filter(o => words.every(w => plain(o.label).includes(w))) : likely ?? options;
  const short = options.length <= CHOICES_ON_PAGE;
  const full = !!multiple && max !== undefined && chosen.length >= max;
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: said || 'Nothing chosen' }} accessibilityHint={`Opens ${options.length} choices`}
        accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={() => { setQuery(''); setEverything(false); sheet.open(); }}
        style={({ pressed }) => row ? [styles.row, { opacity: disabled ? 0.6 : pressed ? 0.6 : 1 }] : [styles.field, { borderColor: theme.control, backgroundColor: theme.surface, opacity: disabled ? 0.6 : pressed ? 0.8 : 1 }]}>
        {row}
        <Text style={[row ? styles.chosen : styles.value, { color: said ? theme.text : theme.muted }]}>{said || placeholder}</Text>
        <Icon name="down" size={16} color={theme.muted} />
      </Pressable>
      <Sheet sheet={sheet} label={label}>
        {/* Keeps its height as the list gets shorter, so it never drops behind the keyboard. */}
        <View style={{ minHeight: short ? undefined : height * 0.7, gap: 12 }}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{label}</Text>
          {short ? null : <TextInput accessibilityLabel={`Search ${label}`} value={query} onChangeText={setQuery} placeholder="Search" placeholderTextColor={theme.muted} autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
            style={[styles.search, { color: theme.text, borderColor: theme.control, backgroundColor: theme.background }]} />}
          {full ? <Text style={[styles.note, { color: theme.muted }]}>You can choose up to {max}.</Text> : null}
          {multiple ? <Btn theme={theme} kind="primary" wide label={chosen.length ? `Done · ${chosen.length} chosen` : 'Done'} onPress={() => sheet.close()} /> : null}
          <View accessibilityRole={multiple ? undefined : 'radiogroup'}>
            {found.map((o, i) => {
              const on = chosen.includes(o.value);
              const off = full && !on;
              return (
                <Pressable key={o.value || 'empty'} accessibilityRole={multiple ? 'checkbox' : 'radio'} accessibilityLabel={o.label} accessibilityState={multiple ? { checked: on, disabled: off } : { selected: on }} disabled={off}
                  onPress={() => { haptics.choose(); onToggle(o.value); if (!multiple) sheet.close(); }}
                  style={({ pressed }) => [styles.option, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }, { opacity: off ? 0.5 : pressed ? 0.6 : 1 }]}>
                  <Text style={[styles.optionText, on && styles.bold, { color: theme.text }]}>{o.label}</Text>
                  {on ? <Icon name="check" size={20} color={theme.brand} /> : null}
                </Pressable>
              );
            })}
            {likely && !words.length && likely.length < options.length ? <Btn theme={theme} wide kind="quiet" label={`Show all ${options.length - none.length}`} onPress={() => setEverything(true)} /> : null}
            {found.length ? null : <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.muted }]}>Nothing matches “{query.trim()}”.</Text>}
          </View>
        </View>
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  value: { flex: 1, fontSize: 16, lineHeight: 22 },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  chosen: { flexShrink: 1, maxWidth: '58%', fontSize: 16, lineHeight: 22, textAlign: 'right' },
  title: { ...HEADING, fontSize: 20, lineHeight: 27 },
  search: { minHeight: 48, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, fontSize: 16 },
  note: { fontSize: 14, lineHeight: 20 },
  option: { minHeight: TOUCH + 6, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  optionText: { flex: 1, fontSize: 16, lineHeight: 22 },
  bold: { fontWeight: '700' },
});
