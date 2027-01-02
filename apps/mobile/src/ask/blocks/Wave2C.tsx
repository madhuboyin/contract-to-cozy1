import { Intro } from './Intro';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Polyline, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { Icon } from '../../ui/Icon';
import { HEADING, TOUCH, toneColor, useTheme, type Theme } from '../../ui/theme';
import { barsFor } from '../figures';
import { FigureBar } from './Bars';
import { Actions, Card, Fact, Heading, ItemActions, Points, type Block, type BlockProps } from './Blocks';
import {
  CHART, RATE_HISTORY_CHART_ID, RATE_VIEWS, SCENARIO_DIRECTION, chartFormat, chartGeometry, chartSummary, codeText, collectionNote,
  comparisonBadges, insightBars, lifespanOrder, lifespanScaleMax, reasonText, visibleSeries, years, type RateView,
} from './wave2cRules';

// Wave 2C: comparisons, charts and lifespan. Each card follows its web renderer (ComparisonStripBlock, ScenarioComparisonBlock,
// LifespanBlock, TrendChartBlock, InsightBoardBlock); rules live in ./wave2cRules.

const toneOr = (theme: Theme, tone: string | undefined | null, fallback: string) => (tone && tone !== 'DEFAULT' ? toneColor(theme, tone) : fallback);

const MEASURES_SHOWN = 5;
const isBlank = (value: string) => /^(?:not |no |unknown|n\/a|—|-$)/i.test(value.trim());

/**
 * Every option under each measure, so they are read against each other without swiping; then each option with what is
 * only true of it and what can be done with it. Leading values are the server's marks: the phone never ranks options.
 */
export function ComparisonBlock({ block, ...props }: { block: Block<'COMPARISON'> } & BlockProps) {
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const labels = [...new Set(block.options.flatMap(o => o.attributes.map(a => a.label)))];
  const valuesOf = (label: string) => block.options.flatMap(option => {
    const attribute = option.attributes.find(a => a.label === label);
    return attribute ? [{ option, attribute }] : [];
  });
  const measures = block.options.length > 1 ? labels.filter(l => valuesOf(l).length > 1) : [];
  const available = measures.filter(label => valuesOf(label).some(v => !isBlank(v.attribute.value)));
  const missing = measures.filter(label => valuesOf(label).every(v => isBlank(v.attribute.value)));
  const primary = available.length ? available : measures;
  const shown = all ? primary : primary.slice(0, MEASURES_SHOWN);
  const foldedMissing = available.length ? missing : [];
  // One measure is drawn: the first that every option has a plain amount for. Two options have room for each, every one on its own scale.
  const two = block.options.length === 2;
  const drawn = primary.find(label => valuesOf(label).length === block.options.length && barsFor(valuesOf(label).map(v => v.attribute.value)));
  return (
    <View style={styles.comparison} accessibilityLabel={`${block.title}, ${block.options.length} options`}>
      <Card theme={theme}>
        <Heading theme={theme}>{block.title}</Heading>
        {block.description ? <Intro text={block.description} /> : null}
        {shown.map(label => {
          const values = valuesOf(label);
          const chart = label === drawn || (two && values.length === 2) ? barsFor(values.map(v => v.attribute.value)) : null;
          if (values.every(v => isBlank(v.attribute.value) && v.attribute.value === values[0].attribute.value)) {
            return <View key={label} style={[styles.measure, { borderColor: theme.border }]}><Fact row theme={theme} label={label} value={values[0].attribute.value} /></View>;
          }
          return (
            <View key={label} style={[styles.measure, { borderColor: theme.border }]}>
              <Text style={[styles.small, styles.bold, { color: theme.muted }]}>{label}</Text>
              {values.map(({ option, attribute }, i) => (
                <View key={option.id} style={styles.gapSmall}>
                <View accessible accessibilityLabel={`${option.label}, ${attribute.label}: ${attribute.value}${attribute.leading ? ', leads' : ''}`}
                  style={[styles.against, attribute.leading && { backgroundColor: theme.subtle }]}>
                  <Text style={[styles.body, styles.againstName, attribute.leading && styles.bold, { color: theme.text }]}>{option.label}</Text>
                  <View style={styles.againstValue}>
                    {attribute.leading ? <Icon name="check" size={16} color={theme.positive} /> : null}
                    <Text style={[styles.body, !isBlank(attribute.value) && styles.bold, styles.shrink,
                      { color: attribute.leading ? theme.positive : isBlank(attribute.value) ? theme.muted : toneOr(theme, attribute.tone, theme.text) }]}>{attribute.value}</Text>
                  </View>
                </View>
                {chart ? <FigureBar bar={chart.bars[i]} zero={chart.zero} /> : null}
                </View>
              ))}
            </View>
          );
        })}
        {primary.length > MEASURES_SHOWN ? (
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => setAll(v => !v)} style={styles.more}>
            <Text style={[styles.body, styles.bold, { color: theme.brand }]}>{all ? 'Show fewer' : `Compare ${primary.length - MEASURES_SHOWN} more`}</Text>
          </Pressable>
        ) : null}
        {foldedMissing.length ? (
          <>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMissing }} onPress={() => setShowMissing(v => !v)} style={styles.more}>
              <Text style={[styles.small, styles.bold, { color: theme.muted }]}>
                {showMissing ? 'Hide missing details' : `${foldedMissing.length} ${foldedMissing.length === 1 ? 'detail needs' : 'details need'} more information`}
              </Text>
            </Pressable>
            {showMissing ? foldedMissing.map(label => {
              const values = valuesOf(label);
              return <View key={label} style={[styles.measure, { borderColor: theme.border }]}><Fact row theme={theme} label={label} value={values[0]?.attribute.value ?? 'Not entered'} /></View>;
            }) : null}
          </>
        ) : null}
      </Card>
      {block.options.map((option, index) => {
        const badges = comparisonBadges(option);
        const own = option.attributes.filter(a => !measures.includes(a.label));
        // An option with nothing beyond its figures is already in the comparison above.
        if (measures.length && !badges.length && !option.summary && !own.length && !option.actions?.length) return null;
        return (
          <View key={option.id} accessibilityLabel={`Option ${index + 1} of ${block.options.length}, ${option.label}`}>
            <Card theme={theme}>
              <Text accessibilityRole="header" style={[styles.optionTitle, { color: theme.text }]}>{option.label}</Text>
              {badges.length ? (
                <View style={styles.chips}>
                  {badges.map(badge => <Text key={badge.policyCode} accessibilityHint={badge.basis} style={[styles.chip, { borderColor: theme.positive, color: theme.positive }]}>{badge.label}</Text>)}
                </View>
              ) : null}
              {option.summary ? <Text style={[styles.body, { color: theme.text }]}>{option.summary}</Text> : null}
              {own.map(a => <Fact key={a.label} row theme={theme} label={a.label} value={a.value} />)}
              <Actions actions={option.actions} {...props} />
            </Card>
          </View>
        );
      })}
      <Actions actions={block.actions} {...props} />
    </View>
  );
}

/** A what-if against the current recommendation (Repair or Replace). */
export function ScenarioComparisonBlock({ block, ...props }: { block: Block<'SCENARIO_COMPARISON'> } & BlockProps) {
  const theme = useTheme();
  const columns = [
    { key: 'baseline', data: block.baseline, label: 'Current recommendation' },
    { key: 'scenario', data: block.scenario, label: block.scenario.label },
  ];
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{SCENARIO_DIRECTION[block.comparisonDirection]}</Text>
      {columns.map(column => (
        <View key={column.key} style={[styles.callout, { borderColor: theme.border }]}>
          <Text style={[styles.small, styles.bold, { color: theme.muted }]}>{column.label}</Text>
          <Text style={[styles.body, styles.bold, { color: theme.text }]}>{codeText(column.data.verdict)}</Text>
          {column.data.reasonCodes.length ? <Points theme={theme} small points={column.data.reasonCodes.slice(0, 4).map(code => ({ mark: null, text: reasonText(code) }))} /> : null}
        </View>
      ))}
      {block.scenario.assumptions.length ? (
        <View style={[styles.callout, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
          {block.scenario.assumptions.map(a => <Fact key={a.label} row theme={theme} label={a.label} value={a.value} />)}
        </View>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

const LIFESPAN_TONE = { PAST_RANGE: 'CRITICAL', PLAN_AHEAD: 'CAUTION', WITHIN_RANGE: 'POSITIVE' } as const;

/** One bar per item on a shared year scale: age against the typical-life band. The status label is the server's. */
export function LifespanBlock({ block, ...props }: { block: Block<'LIFESPAN'> } & BlockProps) {
  const theme = useTheme();
  const items = lifespanOrder(block.items);
  const scale = lifespanScaleMax(block.items);
  const pct = (value: number) => Math.min(100, (value / scale) * 100);
  const missing = block.missingAge ?? [];
  const note = collectionNote(block.collection);
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {items.length && block.description ? <Intro text={block.description} /> : null}
      <Text style={[styles.small, { color: theme.muted }]}>{block.basis}</Text>
      {items.map(item => {
        const tone = toneColor(theme, LIFESPAN_TONE[item.status]);
        const low = pct(item.typicalLifeYears.min);
        return (
          <View key={item.id} style={[styles.row, { borderColor: theme.border }]}>
            <View style={styles.inline}>
              <Text style={[styles.rowTitle, styles.grow, { color: theme.text }]}>{item.label}</Text>
              <Text style={[styles.chip, { borderColor: tone, color: tone }]}>{item.statusLabel}</Text>
            </View>
            <Text style={[styles.small, { color: theme.muted }]}>{years(item.ageYears)} old · usually lasts {item.typicalLifeYears.min}–{item.typicalLifeYears.max}</Text>
            <View accessible accessibilityRole="image" style={styles.lifeBar}
              accessibilityLabel={`${item.label}: ${years(item.ageYears)} old; typical life ${item.typicalLifeYears.min} to ${item.typicalLifeYears.max} years`}>
              <View style={[styles.lifeTrack, { backgroundColor: theme.subtle }]} />
              <View style={[styles.lifeTrack, { width: `${pct(item.ageYears)}%`, backgroundColor: theme.border }]} />
              <View style={[styles.lifeBand, { left: `${low}%`, width: `${Math.max(0, pct(item.typicalLifeYears.max) - low)}%`, borderColor: theme.brand }]} />
              <View style={[styles.lifeMarker, { left: `${Math.max(0, pct(item.ageYears) - 0.5)}%`, backgroundColor: theme.text }]} />
            </View>
            {item.meta?.length ? <Text style={[styles.small, { color: theme.text }]}>{item.meta.join(' · ')}</Text> : null}
            <ItemActions actions={item.actions} item={{ id: item.id, entityType: item.entityType }} {...props} />
          </View>
        );
      })}
      {items.length ? (
        <View style={styles.scale} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Text style={[styles.tiny, { color: theme.muted }]}>0</Text>
          <Text style={[styles.tiny, { color: theme.muted }]}>{scale / 2} yrs</Text>
          <Text style={[styles.tiny, { color: theme.muted }]}>{scale} yrs</Text>
        </View>
      ) : null}
      {missing.length ? (
        <View style={[styles.callout, { borderColor: theme.brand, borderStyle: 'dashed', backgroundColor: theme.subtle }]}>
          <Text style={[styles.small, styles.bold, { color: theme.text }]}>
            {block.missingAgeTitle ?? `No age recorded yet for ${missing.length === 1 ? 'this item' : `these ${missing.length} items`}`}
          </Text>
          {missing.map(item => (
            <View key={item.id} style={styles.gapSmall}>
              <Text style={[styles.body, { color: theme.text }]}>{item.label}</Text>
              <ItemActions actions={item.actions} item={{ id: item.id, entityType: item.entityType }} {...props} />
            </View>
          ))}
        </View>
      ) : null}
      {note ? <Text style={[styles.small, { color: theme.muted }]}>{note}</Text> : null}
    </Card>
  );
}

/** The producer's series on one shared axis, drawn with SVG. Tap or drag on the chart to read a point's values. */
export function TrendChartBlock({ block, ...props }: { block: Block<'TREND_CHART'> } & BlockProps) {
  const theme = useTheme();
  const [view, setView] = useState<RateView>('BOTH');
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [numbers, setNumbers] = useState(false);
  const rateHistory = block.id === RATE_HISTORY_CHART_ID;
  const series = visibleSeries(block, view);
  const g = chartGeometry(block, series);
  const { compact, full } = chartFormat(block);
  const { width: W, height: H, pad } = CHART;
  const markers = block.markers ?? [];
  const ranges = block.ranges ?? [];
  const color = (tone?: string) => toneOr(theme, tone, theme.muted);
  const trimRate = (label: string) => label.replace(/(\d+\.\d*?[1-9])0+%/g, '$1%').replace(/(\d+)\.0+%/g, '$1%');
  const highlightBoxes = g.highlights.flatMap(h => {
    const value = series.find(s => s.id === h.seriesId)?.values[h.categoryIndex];
    if (value == null) return [];
    const hy = g.y(value) + (h.id.includes('high') ? -8 : 13);
    const onLeft = h.categoryIndex < g.last * 0.55;
    return [{ hy, onLeft }];
  });
  const inspect = (locationX: number) => { if (width > 0 && g.last >= 0) setActive(g.nearest((locationX / width) * W)); };
  const area = (values: number[]) => {
    if (values.length <= 1) return '';
    const base = g.y(g.fit ? g.min : Math.max(0, g.min));
    const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'} ${g.x(i).toFixed(1)} ${g.y(v).toFixed(1)}`).join(' ');
    return `${line} L ${g.x(values.length - 1).toFixed(1)} ${base.toFixed(1)} L ${g.x(0).toFixed(1)} ${base.toFixed(1)} Z`;
  };
  if (!series.length || g.last < 0) return null;
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      {rateHistory ? (
        <View style={styles.chips} accessibilityLabel="Mortgage rate series">
          {RATE_VIEWS.map(([value, label]) => (
            <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: view === value }} accessibilityLabel={label}
              onPress={() => { setView(value); setActive(null); }}
              style={[styles.toggle, { backgroundColor: view === value ? theme.brand : theme.subtle }]}>
              <Text style={[styles.small, styles.bold, { color: view === value ? theme.brandText : theme.text }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View accessible accessibilityRole="image" accessibilityLabel={chartSummary(block, series)} accessibilityHint="Show the numbers below lists every value"
        style={[styles.chart, { aspectRatio: W / H, borderColor: theme.border, backgroundColor: theme.subtle }]}
        onLayout={e => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
        onResponderGrant={e => inspect(e.nativeEvent.locationX)} onResponderMove={e => inspect(e.nativeEvent.locationX)}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${W} ${H}`}>
          <Defs>
            {series.map(s => (
              <LinearGradient key={s.id} id={`grad-${block.id}-${s.id}`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={color(s.tone)} stopOpacity={0.16} />
                <Stop offset="1" stopColor={color(s.tone)} stopOpacity={0} />
              </LinearGradient>
            ))}
          </Defs>
          {ranges.map(r => (
            <Rect key={r.id} x={Math.max(pad.left, g.x(r.startIndex) - 3)} y={pad.top} width={Math.max(6, g.x(r.endIndex) - g.x(r.startIndex) + 6)}
              height={H - pad.top - pad.bottom} fill={color(r.tone)} fillOpacity={0.1} />
          ))}
          {g.ticks.map(t => (
            <G key={t}>
              <Line x1={pad.left} x2={W - pad.right} y1={g.y(t)} y2={g.y(t)} stroke={theme.border} strokeWidth={1} />
              <SvgText x={pad.left - 5} y={g.y(t) + 3} textAnchor="end" fontSize={10} fill={theme.muted}>{compact(t)}</SvgText>
            </G>
          ))}
          {!g.fit && g.min < 0 ? <Line x1={pad.left} x2={W - pad.right} y1={g.y(0)} y2={g.y(0)} stroke={theme.control} strokeWidth={1} /> : null}
          {g.inRange.map(l => {
            const ly = Math.max(pad.top + 10, g.y(l.value) - 4);
            const preferLeft = g.highlights.some(h => h.categoryIndex > g.last / 2);
            const collides = (left: boolean) => highlightBoxes.some(b => b.onLeft === left && Math.abs(b.hy - ly) < 18);
            const onLeft = collides(preferLeft) && !collides(!preferLeft) ? !preferLeft : preferLeft;
            const yPos = collides(onLeft) ? Math.min(H - pad.bottom - 4, g.y(l.value) + 12) : ly;
            return (
              <G key={l.id}>
                <Line x1={pad.left} x2={W - pad.right} y1={g.y(l.value)} y2={g.y(l.value)} stroke={color(l.tone)} strokeWidth={1.5} strokeDasharray={l.style === 'DASHED' ? '6 4' : undefined} />
                <SvgText x={onLeft ? pad.left + 4 : W - pad.right - 2} y={yPos} textAnchor={onLeft ? 'start' : 'end'} fontSize={9} fontWeight="600" fill={color(l.tone)}>{trimRate(l.label)}</SvgText>
              </G>
            );
          })}
          {block.categories.map((c, i) => (i % g.labelEvery === 0 || i === g.last) ? (
            <SvgText key={`${c}-${i}`} x={g.x(i)} y={H - 7} textAnchor={i === g.last && i > 0 ? 'end' : 'middle'} fontSize={10} fill={theme.muted}>{c}</SvgText>
          ) : null)}
          {series.map(s => <Path key={`area-${s.id}`} d={area(s.values)} fill={`url(#grad-${block.id}-${s.id})`} />)}
          {markers.map(m => (
            <G key={m.id}>
              <Line x1={g.x(m.categoryIndex)} x2={g.x(m.categoryIndex)} y1={pad.top} y2={H - pad.bottom} stroke={theme.brand} strokeWidth={1.5} strokeDasharray="3 3" />
              {series[0].values[m.categoryIndex] != null ? <Circle cx={g.x(m.categoryIndex)} cy={g.y(series[0].values[m.categoryIndex])} r={4.5} fill={theme.brand} stroke={theme.surface} strokeWidth={2} /> : null}
            </G>
          ))}
          {active != null ? <Line x1={g.x(active)} x2={g.x(active)} y1={pad.top} y2={H - pad.bottom} stroke={theme.muted} strokeWidth={1} strokeDasharray="3 3" /> : null}
          {series.map(s => (
            <Polyline key={s.id} fill="none" stroke={color(s.tone)} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round"
              strokeDasharray={s.style === 'DASHED' ? '6 4' : undefined} points={s.values.map((v, i) => `${g.x(i).toFixed(1)},${g.y(v).toFixed(1)}`).join(' ')} />
          ))}
          {active != null ? series.map(s => <Circle key={`active-${s.id}`} cx={g.x(active)} cy={g.y(s.values[active])} r={4} fill={color(s.tone)} stroke={theme.surface} strokeWidth={2} />) : null}
          {g.highlights.map(h => {
            const value = series.find(s => s.id === h.seriesId)?.values[h.categoryIndex];
            if (value == null) return null;
            return (
              <G key={h.id}>
                <Circle cx={g.x(h.categoryIndex)} cy={g.y(value)} r={4.5} fill={color(h.tone)} stroke={theme.surface} strokeWidth={2} />
                <SvgText x={g.x(h.categoryIndex)} y={g.y(value) + (h.id.includes('high') ? -8 : 13)} textAnchor={h.categoryIndex > g.last * 0.75 ? 'end' : h.categoryIndex < g.last * 0.25 ? 'start' : 'middle'} fontSize={9} fontWeight="700" fill={color(h.tone)}>{trimRate(h.label)}</SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      {active != null ? (
        <View accessibilityLiveRegion="polite" style={[styles.callout, { borderColor: theme.brand }]}>
          <Text style={[styles.small, styles.bold, { color: theme.text }]}>{block.categories[active]}</Text>
          {series.map(s => <Text key={s.id} style={[styles.small, { color: theme.text }]}>{s.label}: {full(s.values[active])}</Text>)}
        </View>
      ) : null}
      <View style={styles.chips}>
        {series.map(s => (
          <View key={s.id} style={[styles.legend, { borderColor: theme.border }]}>
            <View style={[styles.swatch, { backgroundColor: color(s.tone), opacity: s.style === 'DASHED' ? 0.7 : 1 }]} />
            <Text style={[styles.small, { color: theme.text }]}>{s.label} <Text style={styles.bold}>({compact(s.values[g.last])})</Text></Text>
          </View>
        ))}
        {markers.map(m => <Text key={m.id} style={[styles.chip, { borderColor: theme.brand, color: theme.brand }]}>● {m.label}</Text>)}
        {ranges.map(r => <Text key={r.id} style={[styles.chip, { borderColor: theme.positive, color: theme.positive }]}>▬ {r.label}</Text>)}
      </View>
      {g.outOfRange.map(l => (
        <Text key={l.id} style={[styles.small, { color: theme.text }]}>{l.value < g.min ? '↓' : '↑'} {l.label}: {l.value < g.min ? 'below' : 'above'} the chart’s range</Text>
      ))}
      <Text style={[styles.small, { color: theme.muted }]}>{block.basis}</Text>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: numbers }} onPress={() => setNumbers(n => !n)} style={styles.more}>
        <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{numbers ? 'Hide the numbers' : 'Show the numbers'}</Text>
      </Pressable>
      {numbers ? block.categories.map((c, i) => (
        <View key={`${c}-${i}`} accessible style={[styles.row, { borderColor: theme.border }]}
          accessibilityLabel={`${c}: ${series.map(s => `${s.label} ${full(s.values[i])}`).join(', ')}`}>
          <Text style={[styles.small, styles.bold, { color: theme.text }]}>{c}</Text>
          {series.map(s => <Text key={s.id} style={[styles.small, { color: theme.text }]}>{s.label}: {full(s.values[i])}</Text>)}
        </View>
      )) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

type InsightSection = Block<'INSIGHT_BOARD'>['sections'][number];
type InsightItem = InsightSection['items'][number];

function Badge({ item, theme }: { item: InsightItem; theme: Theme }) {
  if (!item.badge) return null;
  const tone = toneOr(theme, item.badge.tone, theme.muted);
  return <Text style={[styles.chip, { borderColor: tone, color: tone }]}>{item.badge.label}</Text>;
}

function InsightDisclosure({ section, theme }: { section: InsightSection; theme: Theme }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.callout, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(o => !o)} style={[styles.more, styles.inline]}>
        <Text style={[styles.small, styles.grow, { color: theme.text }]}>{section.summary ?? `Show ${section.items.length} steps`}</Text>
        <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{open ? 'Hide' : 'Show'}</Text>
      </Pressable>
      {open ? section.items.map(item => (
        <View key={item.id} style={[styles.row, { borderColor: theme.border }]}>
          <View style={styles.inline}><Text style={[styles.body, styles.grow, { color: theme.text }]}>{item.title}</Text><Badge item={item} theme={theme} /></View>
          {item.detail ? <Text style={[styles.small, { color: theme.muted }]}>{item.detail}</Text> : null}
        </View>
      )) : null}
    </View>
  );
}

/** Grouped findings; each section declares its layout (cost bars, toned cards, numbered steps or a collapsed list). */
export function InsightBoardBlock({ block, ...props }: { block: Block<'INSIGHT_BOARD'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      {block.sections.map(section => (
        <View key={section.id} style={styles.section}>
          <View style={styles.inline}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{section.title}</Text>
            {section.layout !== 'DISCLOSURE' ? <Text style={[styles.count, { backgroundColor: theme.subtle, color: theme.muted }]}>{section.items.length}</Text> : null}
          </View>
          {section.layout === 'BARS' ? (() => {
            const bars = new Map(insightBars(section.items).map(b => [b.id, b]));
            return section.items.map(item => {
              const bar = bars.get(item.id)!;
              return (
                <View key={item.id} style={styles.gapSmall}>
                  <View style={styles.inline}>
                    <Text style={[styles.body, styles.bold, styles.grow, { color: theme.text }]}>{item.title}</Text>
                    {item.valueLabel ? <Text style={[styles.body, styles.bold, { color: theme.caution }]}>{item.valueLabel}</Text> : null}
                  </View>
                  {item.range ? (
                    <View accessible accessibilityRole="image" accessibilityLabel={`${item.title}: ${item.valueLabel ?? 'estimated cost'}`} style={[styles.barTrack, { backgroundColor: theme.subtle }]}>
                      <View style={[styles.barHigh, { width: `${bar.high}%`, borderColor: theme.caution }]}>
                        <View style={[styles.barLow, { width: bar.high > 0 ? `${(bar.low / bar.high) * 100}%` : '0%', backgroundColor: theme.caution }]} />
                      </View>
                    </View>
                  ) : null}
                  {item.detail ? <Text style={[styles.small, { color: theme.muted }]}>{item.detail}</Text> : null}
                </View>
              );
            });
          })() : null}
          {section.layout === 'CARDS' ? section.items.map(item => (
            <View key={item.id} style={[styles.insightCard, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
              <View style={styles.inline}><Text style={[styles.body, styles.bold, styles.grow, { color: theme.text }]}>{item.title}</Text><Badge item={item} theme={theme} /></View>
              {item.detail ? <Text style={[styles.small, { color: theme.muted }]}>{item.detail}</Text> : null}
              <ItemActions actions={item.actions} item={{ id: item.id, entityType: item.entityType }} {...props} />
            </View>
          )) : null}
          {section.layout === 'STEPS' ? section.items.map((item, index) => (
            <View key={item.id} style={[styles.insightCard, styles.stepRow, { borderColor: theme.border }]}>
              <Text maxFontSizeMultiplier={1.3} style={[styles.stepNumber, { backgroundColor: theme.brand, color: theme.brandText }]} accessibilityLabel={`Step ${index + 1}`}>{index + 1}</Text>
              <View style={[styles.grow, styles.gapSmall]}>
                <View style={styles.inline}><Text style={[styles.body, styles.bold, styles.grow, { color: theme.text }]}>{item.title}</Text><Badge item={item} theme={theme} /></View>
                {item.detail ? <Text style={[styles.small, { color: theme.muted }]}>{item.detail}</Text> : null}
                <ItemActions actions={item.actions} item={{ id: item.id, entityType: item.entityType }} {...props} />
              </View>
            </View>
          )) : null}
          {section.layout === 'DISCLOSURE' ? <InsightDisclosure section={section} theme={theme} /> : null}
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 19 },
  tiny: { fontSize: 12 },
  bold: { fontWeight: '700' },
  grow: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, fontSize: 13, fontWeight: '600', alignSelf: 'flex-start' },
  callout: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 4 },
  optionTitle: { ...HEADING, fontSize: 17, lineHeight: 23 },
  comparison: { gap: 12 },
  measure: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, paddingBottom: 4, gap: 4 },
  against: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12, borderRadius: 12, marginHorizontal: -10, paddingHorizontal: 10, paddingVertical: 6 },
  againstName: { flexShrink: 1 },
  againstValue: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, marginLeft: 'auto' },
  shrink: { flexShrink: 1 },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 4 },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  lifeBar: { height: 20, justifyContent: 'center' },
  lifeTrack: { position: 'absolute', left: 0, right: 0, height: 4, borderRadius: 2, width: '100%' },
  lifeBand: { position: 'absolute', height: 12, borderWidth: 1, borderStyle: 'dashed', borderRadius: 3 },
  lifeMarker: { position: 'absolute', width: 2, height: 20, borderRadius: 1 },
  scale: { flexDirection: 'row', justifyContent: 'space-between' },
  gapSmall: { gap: 6 },
  chart: { width: '100%', borderWidth: 1, borderRadius: 10, overflow: 'hidden' },
  toggle: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, justifyContent: 'center' },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  swatch: { width: 14, height: 3, borderRadius: 2 },
  more: { minHeight: TOUCH, justifyContent: 'center', alignContent: 'center' },
  section: { gap: 8, marginTop: 6 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  count: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1, fontSize: 12, fontWeight: '700', overflow: 'hidden' },
  barTrack: { height: 10, borderRadius: 999, overflow: 'hidden' },
  barHigh: { height: '100%', borderRadius: 999, borderWidth: 1, overflow: 'hidden' },
  barLow: { height: '100%', borderRadius: 999 },
  insightCard: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 4 },
  stepRow: { flexDirection: 'row', gap: 10 },
  stepNumber: { width: 28, height: 28, borderRadius: 14, textAlign: 'center', lineHeight: 28, fontWeight: '700', overflow: 'hidden' },
});
