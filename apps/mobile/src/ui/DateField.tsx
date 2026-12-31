import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { dateShortcuts, longAgo } from './dateShortcuts';
import { haptics } from './haptics';
import { Icon } from './Icon';
import { Sheet, useSheet } from './Sheet';
import { HEADING, TOUCH, useTheme } from './theme';

export type DateGrain = 'DAY' | 'MONTH' | 'YEAR';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "2028-03-01" as "Mar 1, 2028", or in full to be read aloud. A value that is not a date is shown as it is, for the form's own check. */
export function dateWords(value: string, full = false): string {
  const [, y, m, d] = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(value) ?? [];
  if (!y) return value;
  if (!m) return y;
  const name = MONTHS[Number(m) - 1];
  const month = full ? name : name?.slice(0, 3);
  return !month ? value : d ? `${month} ${Number(d)}, ${y}` : `${month} ${y}`;
}

/** The weeks of a month, with gaps for the days of its neighbours. */
export function monthWeeks(year: number, month: number): Array<Array<number | null>> {
  const lead = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: Array<number | null> = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** A date chosen from a calendar and kept as YYYY-MM-DD (or YYYY-MM, YYYY), which is what the server reads. */
export function DateField({ label, value, onChange, grain = 'DAY', disabled, past, min, max, compact, row }: {
  label: string; value: string; onChange(value: string): void; grain?: DateGrain; disabled?: boolean;
  /** The form takes no day later than today. */
  past?: boolean;
  /** The first and last day that can be chosen, as YYYY-MM-DD. */
  min?: string; max?: string;
  /** It shares its line with another date. */
  compact?: boolean;
  /** One line of a card: this name on the left, the date on the right. */
  row?: ReactNode;
}) {
  const theme = useTheme();
  const sheet = useSheet();
  const now = new Date();
  const [level, setLevel] = useState<DateGrain>(grain);
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [from, setFrom] = useState(0);
  const chosen = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(value);
  const pageOf = (y: number) => y - 5;
  const open = () => {
    const y = chosen ? Number(chosen[1]) : now.getFullYear();
    setYear(y); setMonth(chosen?.[2] ? Number(chosen[2]) - 1 : now.getMonth()); setFrom(chosen || !longAgo(label) ? pageOf(y) : y - 11); setLevel(!chosen && grain === 'DAY' && longAgo(label) ? 'YEAR' : grain);
    sheet.open();
  };
  const choose = (next: string) => { haptics.choose(); onChange(next); sheet.close(); };
  const step = (by: number) => {
    if (level === 'YEAR') setFrom(f => f + by * 12);
    else if (level === 'MONTH') setYear(y => y + by);
    else { const at = new Date(Date.UTC(year, month + by, 1)); setYear(at.getUTCFullYear()); setMonth(at.getUTCMonth()); }
  };
  const title = level === 'YEAR' ? `${from}–${from + 11}` : level === 'MONTH' ? String(year) : `${MONTHS[month]} ${year}`;
  const unit = level === 'YEAR' ? 'years' : level === 'MONTH' ? 'year' : 'month';
  const outside = (day: string) => (!!min && day < min) || (!!max && day > max);
  const cell = (key: string, text: string, spoken: string, on: boolean, today: boolean, press: () => void, wide?: boolean, off = false) => (
    <Pressable key={key} accessibilityRole="button" accessibilityLabel={spoken} accessibilityState={{ selected: on, disabled: off }} disabled={off} onPress={press}
      style={({ pressed }) => [wide ? styles.wide : styles.day, { backgroundColor: on ? theme.brand : pressed ? theme.subtle : 'transparent', borderColor: today && !on ? theme.brand : 'transparent', opacity: off ? 0.35 : 1 }]}>
      <Text maxFontSizeMultiplier={1.5} style={[styles.dayText, { color: on ? theme.brandText : theme.text }]}>{text}</Text>
    </Pressable>
  );
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityValue={{ text: value ? dateWords(value, true) : 'No date chosen' }}
        accessibilityHint="Opens a calendar" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={open}
        style={({ pressed }) => [row ? styles.row : styles.field, row ? null : { borderColor: theme.control, backgroundColor: theme.surface }, { opacity: disabled ? 0.6 : pressed ? 0.8 : 1 }]}>
        {row ?? <Icon name="calendar" size={20} color={theme.brand} />}
        <Text style={[row ? styles.end : styles.value, { color: value ? theme.text : theme.muted }]}>{value ? dateWords(value) : compact || row ? 'Choose' : grain === 'YEAR' ? 'Choose a year' : grain === 'MONTH' ? 'Choose a month' : 'Choose a date'}</Text>
        {row ? <Icon name="calendar" size={18} color={theme.muted} /> : compact ? null : <Icon name="down" size={16} color={theme.muted} />}
      </Pressable>
      <Sheet sheet={sheet} label={label}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{label}</Text>
        {grain === 'DAY' ? (
          <View style={styles.shortcuts}>
            {dateShortcuts(label, past, now).filter(s => !outside(s.value)).map(s => (
              <Pressable key={s.label} accessibilityRole="button" accessibilityLabel={`${s.label}, ${dateWords(s.value, true)}`} onPress={() => choose(s.value)}
                style={({ pressed }) => [styles.shortcut, { backgroundColor: theme.tint, opacity: pressed ? 0.7 : 1 }]}>
                <Text style={[styles.shortcutText, { color: theme.onTint }]}>{s.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.head}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Earlier ${unit}`} onPress={() => step(-1)} style={[styles.arrow, { backgroundColor: theme.subtle }]}><Icon name="back" size={18} /></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={level === 'YEAR' ? title : `${title}, change ${level === 'DAY' ? 'month and year' : 'year'}`} disabled={level === 'YEAR'}
            onPress={() => { if (level === 'DAY') setLevel('MONTH'); else { setFrom(pageOf(year)); setLevel('YEAR'); } }} style={styles.period}>
            <Text style={[styles.periodText, { color: theme.text }]}>{title}</Text>
            {level === 'YEAR' ? null : <Icon name="down" size={16} color={theme.brand} />}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Later ${unit}`} onPress={() => step(1)} style={[styles.arrow, { backgroundColor: theme.subtle }]}><Icon name="next" size={18} /></Pressable>
        </View>
        {level === 'DAY' ? (
          <View>
            <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              {WEEKDAYS.map((d, i) => <View key={i} style={styles.slot}><Text maxFontSizeMultiplier={1.5} style={[styles.weekday, { color: theme.muted }]}>{d}</Text></View>)}
            </View>
            {monthWeeks(year, month).map((week, w) => (
              <View key={w} style={styles.week}>
                {week.map((d, i) => {
                  if (!d) return <View key={i} style={styles.slot} />;
                  const iso = `${year}-${pad(month + 1)}-${pad(d)}`;
                  const today = d === now.getDate() && month === now.getMonth() && year === now.getFullYear();
                  return <View key={i} style={styles.slot}>{cell(iso, String(d), dateWords(iso, true), iso === value, today, () => choose(iso), false, outside(iso))}</View>;
                })}
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.grid}>
            {level === 'MONTH' ? MONTHS.map((name, i) => cell(name, name.slice(0, 3), `${name} ${year}`, Number(chosen?.[1]) === year && Number(chosen?.[2]) === i + 1, i === now.getMonth() && year === now.getFullYear(),
              () => { if (grain === 'MONTH') choose(`${year}-${pad(i + 1)}`); else { setMonth(i); setLevel('DAY'); } }, true))
              : Array.from({ length: 12 }, (_, i) => from + i).map(y => cell(String(y), String(y), String(y), Number(chosen?.[1]) === y, y === now.getFullYear(),
                () => { if (grain === 'YEAR') choose(String(y)); else { setYear(y); setLevel('MONTH'); } }, true))}
          </View>
        )}
        {value ? (
          <Pressable accessibilityRole="button" onPress={() => choose('')} style={styles.clear}><Text style={[styles.clearText, { color: theme.brand }]}>Clear</Text></Pressable>
        ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  field: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, flexGrow: 1 },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  end: { flexShrink: 1, maxWidth: '58%', fontSize: 16, lineHeight: 22, textAlign: 'right' },
  value: { flex: 1, fontSize: 16, lineHeight: 22 },
  title: { ...HEADING, fontSize: 20, lineHeight: 27 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shortcut: { minHeight: TOUCH, borderRadius: TOUCH / 2, paddingHorizontal: 16, justifyContent: 'center' },
  shortcutText: { fontSize: 15, fontWeight: '600' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  arrow: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  period: { flex: 1, minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  periodText: { fontSize: 17, fontWeight: '600' },
  week: { flexDirection: 'row' },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 32 },
  weekday: { fontSize: 13, fontWeight: '600' },
  day: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  dayText: { fontSize: 16, fontWeight: '500' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  wide: { flexGrow: 1, flexBasis: '30%', minHeight: 52, borderRadius: 18, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  clear: { minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  clearText: { fontSize: 16, fontWeight: '600' },
});
