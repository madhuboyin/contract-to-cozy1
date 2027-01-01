import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { haptics } from '../../ui/haptics';
import { HEADING, TOUCH, useTheme } from '../../ui/theme';
import { dollars, type Bar } from '../figures';
import { Actions, Card, Fact, Heading, type Block, type BlockProps } from './Blocks';
import { Intro } from './Intro';

/** One figure as a bar. Decorative: the figure itself is always written beside it. */
export function FigureBar({ bar, zero }: { bar: Bar; zero?: number | null }) {
  const theme = useTheme();
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.track, { backgroundColor: theme.subtle }]}>
      <View style={[styles.fill, { left: `${bar.left}%`, width: `${Math.max(bar.width, 1.5)}%`, backgroundColor: bar.below ? theme.critical : theme.brand }]} />
      {zero == null ? null : <View style={[styles.zero, { left: `${zero}%`, backgroundColor: theme.control }]} />}
    </View>
  );
}

type Months = Array<{ id: string; title: string; amount: string; value: number; description?: string | null; meta: string[] }>;

/** The year's months as columns from zero. Tap one for its figures; the most expensive is shown first. */
function MonthColumns({ months }: { months: Months }) {
  const theme = useTheme();
  const top = Math.max(...months.map(m => m.value));
  const [picked, setPicked] = useState(() => months.findIndex(m => m.value === top));
  const month = months[picked] ?? months[0];
  return (
    <View style={styles.gap}>
      <View accessibilityLabel={`${month.title}, ${month.amount}`} accessible accessibilityLiveRegion="polite">
        <Text style={[styles.figure, { color: theme.text }]}>{month.amount}</Text>
        <Text style={[styles.small, { color: theme.muted }]}>{month.title}{month.value === top ? ' · your most expensive month' : ''}</Text>
      </View>
      <Text style={[styles.small, { color: theme.muted }]}>A typical year. Tap a month for its details.</Text>
      <View style={[styles.columns, { borderColor: theme.control }]}>
        {months.map((m, i) => (
          <Pressable key={m.id} accessibilityRole="button" accessibilityLabel={`${m.title}, ${m.amount}`} accessibilityState={{ selected: i === picked }}
            onPress={() => { haptics.choose(); setPicked(i); }} style={styles.column}>
            <View style={[styles.columnFill, { height: `${Math.max(2, (m.value / top) * 100)}%`, backgroundColor: i === picked ? theme.brand : theme.control }]} />
          </Pressable>
        ))}
      </View>
      <View style={styles.letters} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {months.map((m, i) => <Text key={m.id} maxFontSizeMultiplier={1.2} style={[styles.letter, { color: i === picked ? theme.text : theme.muted }, i === picked && styles.bold]}>{m.title.slice(0, 1)}</Text>)}
      </View>
      {month.description ? <Text style={[styles.small, { color: theme.text }]}>{month.description}</Text> : null}
      {month.meta.length ? <Text style={[styles.small, { color: theme.muted }]}>{month.meta.join(' · ')}</Text> : null}
    </View>
  );
}

/** What to set aside, when it is needed, and what it goes on. Every figure is the server's; bars only compare them. */
export function BudgetBlock({ block, ...props }: { block: Block<'GROUPED_LIST'> } & BlockProps) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [listed, setListed] = useState(false);
  const plan = block.presentation?.pattern === 'BUDGET_BREAKDOWN' ? block.presentation : null;
  const monthSection = block.sections.find(s => s.id === 'budget-forecast-months');
  const months: Months = (monthSection?.items ?? []).flatMap(item => {
    const value = dollars(item.status);
    return value === null ? [] : [{ id: item.id, title: item.title, amount: item.status!, value, description: item.description, meta: item.meta }];
  });
  // A month that could not be read would leave a gap that looks like a free month.
  const drawn = months.length > 2 && months.length === monthSection?.items.length && months.some(m => m.value > 0);
  const others = block.sections.filter(s => s !== monthSection && s.items.length);
  if (!plan?.plan && !monthSection?.items.length && !others.length && !block.actions?.length) return null;
  return (
    <View style={styles.gapWide}>
      {plan?.plan ? (
        <Card theme={theme}>
          <Heading theme={theme}>{plan.plan.headline}</Heading>
          <Intro text={plan.plan.guidance} />
        </Card>
      ) : null}
      {monthSection?.items.length ? (
        <Card theme={theme}>
          <Heading theme={theme}>Month by month</Heading>
          {drawn && !listed ? <MonthColumns months={months} /> : monthSection.items.map(m => <Fact key={m.id} row theme={theme} label={m.title} value={m.status ?? '—'} />)}
          {drawn ? (
            <Pressable accessibilityRole="button" onPress={() => setListed(v => !v)} style={styles.toggle}>
              <Text style={[styles.toggleText, { color: theme.brand }]}>{listed ? 'Show the chart' : 'Show the numbers'}</Text>
            </Pressable>
          ) : null}
        </Card>
      ) : null}
      {others.map(section => (
        <Card key={section.id} theme={theme}>
          <Heading theme={theme}>{section.id === 'budget-forecast-categories' ? 'What it goes on' : section.title}</Heading>
          {section.items.map(item => (
            <View key={item.id} accessible accessibilityLabel={[item.title, item.amountLabel, item.status, ...item.meta].filter(Boolean).join(', ')} style={styles.item}>
              <View style={[styles.line, fontScale > 1.4 && styles.stacked]}>
                <Text style={[styles.name, { color: theme.text }]}>{item.title}</Text>
                <Text style={[styles.amount, { color: theme.text }]}>{item.amountLabel ?? item.status}</Text>
              </View>
              {/* Shares of one total, so the track is the whole of it. */}
              {item.proportionPercent != null ? <FigureBar bar={{ left: 0, width: item.proportionPercent, below: false }} /> : null}
              {item.meta.length ? <Text style={[styles.small, { color: theme.muted }]}>{item.meta.join(' · ')}</Text> : null}
            </View>
          ))}
        </Card>
      ))}
      <Actions actions={block.actions} {...props} />
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 10 },
  gapWide: { gap: 12 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { position: 'absolute', top: 0, bottom: 0, borderRadius: 4 },
  zero: { position: 'absolute', top: 0, bottom: 0, width: 2 },
  figure: { ...HEADING, fontSize: 28, lineHeight: 36 },
  small: { fontSize: 14, lineHeight: 20 },
  bold: { fontWeight: '700' },
  columns: { flexDirection: 'row', height: 132, borderBottomWidth: 1 },
  column: { flex: 1, height: '100%', justifyContent: 'flex-end', paddingHorizontal: 2 },
  columnFill: { borderTopLeftRadius: 4, borderTopRightRadius: 4, maxWidth: 24, width: '100%', alignSelf: 'center' },
  letters: { flexDirection: 'row' },
  letter: { flex: 1, textAlign: 'center', fontSize: 13 },
  toggle: { minHeight: TOUCH, justifyContent: 'center' },
  toggleText: { fontSize: 16, fontWeight: '600' },
  item: { gap: 6, paddingVertical: 8 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  stacked: { flexDirection: 'column', gap: 2 },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  amount: { fontSize: 16, lineHeight: 22 },
});
