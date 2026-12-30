import type { AskPresentationBlock } from '../contracts';

/**
 * Wave 2C rules (comparisons, charts and lifespan), kept apart from the cards so they can be tested on their own.
 * Each follows a web helper: everything a homeowner reads comes from the producer, and the phone only orders,
 * scales and draws it.
 */

type Comparison = Extract<AskPresentationBlock, { type: 'COMPARISON' }>;
type ComparisonOption = Comparison['options'][number];
type Lifespan = Extract<AskPresentationBlock, { type: 'LIFESPAN' }>;
type TrendChart = Extract<AskPresentationBlock, { type: 'TREND_CHART' }>;
type Scenario = Extract<AskPresentationBlock, { type: 'SCENARIO_COMPARISON' }>;
type Collection = NonNullable<Lifespan['collection']>;

/** web displayPatterns.comparisonBadges: `badges` wins over the older single `badge`. */
export function comparisonBadges(option: ComparisonOption) {
  if (option.badges && option.badges.length > 0) return option.badges;
  return option.badge ? [option.badge] : [];
}

/** web ComparisonStripBlock "at a glance": only what the server marked as leading; the phone never ranks options. */
export function comparisonLeaders(block: Comparison): Array<{ label: string; options: string[] }> {
  if (block.options.length < 2) return [];
  const labels = [...new Set(block.options.flatMap(o => o.attributes.map(a => a.label)))];
  return labels
    .map(label => ({ label, options: block.options.filter(o => o.attributes.some(a => a.label === label && a.leading)).map(o => o.label) }))
    .filter(leader => leader.options.length > 0);
}

/** web DecisionBlocks.ScenarioComparisonBlock. */
export const SCENARIO_DIRECTION: Record<Scenario['comparisonDirection'], string> = {
  NO_CHANGE: 'This scenario does not change the recommendation.',
  SCENARIO_FAVORS_REPLACE: 'This scenario shifts the recommendation toward replacing.',
  SCENARIO_FAVORS_REPAIR: 'This scenario shifts the recommendation toward repairing.',
};

/** The web shows verdict and reason codes with underscores as spaces, reasons in lower case. */
/** A server code as words: "Repair for now". */
export const codeText = (code: string) => { const words = code.replace(/_/g, ' ').toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };
export const reasonText = (code: string) => codeText(code).toLowerCase();

/** web displayPatterns.lifespanOrder: the item furthest through its typical life first. */
export function lifespanOrder<T extends { ageYears: number; typicalLifeYears: { max: number } }>(items: T[]): T[] {
  const share = (item: T) => (item.typicalLifeYears.max > 0 ? item.ageYears / item.typicalLifeYears.max : Number.POSITIVE_INFINITY);
  return [...items].sort((a, b) => share(b) - share(a));
}

/** web displayPatterns.lifespanScaleMax: one shared year scale for every bar, rounded up to the next 5 years. */
export function lifespanScaleMax(items: Array<{ ageYears: number; typicalLifeYears: { max: number } }>): number {
  const top = Math.max(1, ...items.map(item => Math.max(item.ageYears, item.typicalLifeYears.max)));
  return Math.ceil(top / 5) * 5;
}

export const years = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(1)} yr${value === 1 ? '' : 's'}`;

/** web collectionStatus.collectionNote: the honest "Showing X of Y." for a collection that delivers fewer than its source. */
export function collectionNote(collection: Collection | undefined): string | null {
  if (!collection) return null;
  const { deliveredCount, sourceTotal, fetchedCount, deliveryTruncated } = collection;
  if (sourceTotal != null && sourceTotal > deliveredCount) return `Showing ${deliveredCount} of ${sourceTotal}.`;
  if (sourceTotal == null && deliveryTruncated) return `Showing ${deliveredCount} of the ${fetchedCount} found.`;
  return null;
}

// ---- Trend chart (web patterns/TrendChartBlock) ----

export const RATE_HISTORY_CHART_ID = 'refinance-rate-history-chart';
export type RateView = 'BOTH' | '30' | '15';
export const RATE_VIEWS: Array<[RateView, string]> = [['BOTH', 'Both rates'], ['30', '30-year'], ['15', '15-year']];

const compactMoney = (value: number) => {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}K`;
  return `${sign}$${Math.round(abs)}`;
};
const fullMoney = (value: number) => `${value < 0 ? '-' : ''}$${Math.round(Math.abs(value)).toLocaleString('en-US')}`;

export function chartFormat(block: Pick<TrendChart, 'valueFormat'>) {
  return block.valueFormat === 'PERCENT'
    ? { compact: (v: number) => `${v.toFixed(2)}%`, full: (v: number) => `${v.toFixed(3)}%` }
    : { compact: compactMoney, full: fullMoney };
}

/** The series shown: the rate-history chart can show one rate at a time; every other chart shows them all. */
export function visibleSeries(block: TrendChart, view: RateView) {
  if (block.id !== RATE_HISTORY_CHART_ID || view === 'BOTH') return block.series;
  return block.series.filter(s => (view === '30' ? s.id === 'rate-30' : s.id === 'rate-15'));
}

export const CHART = { width: 340, height: 180, pad: { left: 48, right: 10, top: 12, bottom: 22 } } as const;

/** The value range and the x/y mapping, exactly as the web draws it (FIT pads by 12%; ZERO keeps zero in view). */
export function chartGeometry(block: TrendChart, series: TrendChart['series']) {
  const all = series.flatMap(s => s.values);
  const fit = block.scale === 'FIT';
  const lowest = all.length ? Math.min(...all) : 0;
  const highest = all.length ? Math.max(...all) : 0;
  const margin = fit ? ((highest - lowest) || Math.abs(highest) * 0.05 || 1) * 0.12 : 0;
  const min = fit ? lowest - margin : Math.min(0, ...all);
  const max = fit ? highest + margin : Math.max(0, ...all);
  const span = max - min || 1;
  const last = block.categories.length - 1;
  const { width, height, pad } = CHART;
  const x = (index: number) => pad.left + (last <= 0 ? 0 : (index / last) * (width - pad.left - pad.right));
  const y = (value: number) => pad.top + (1 - (value - min) / span) * (height - pad.top - pad.bottom);
  const ids = new Set(series.map(s => s.id));
  const lines = (block.referenceLines ?? []).filter(line => !line.seriesId || ids.has(line.seriesId));
  return {
    min, max, last, x, y, fit,
    ticks: [min, min + span / 2, max],
    labelEvery: Math.max(1, Math.ceil(block.categories.length / 4)),
    inRange: lines.filter(line => line.value >= min && line.value <= max),
    outOfRange: lines.filter(line => line.value < min || line.value > max),
    highlights: (block.highlights ?? []).filter(h => ids.has(h.seriesId)),
    /** The category nearest a touch at `chartX` (in chart units). */
    nearest: (chartX: number) => Math.min(Math.max(last, 0), Math.max(0, Math.round(((chartX - pad.left) / Math.max(1, width - pad.left - pad.right)) * Math.max(1, last)))),
  };
}

/** What a screen reader hears for the chart (the web's aria-label). */
export function chartSummary(block: TrendChart, series: TrendChart['series']): string {
  const { full } = chartFormat(block);
  const last = block.categories.length - 1;
  const ids = new Set(series.map(s => s.id));
  const highlights = (block.highlights ?? []).filter(h => ids.has(h.seriesId));
  const lines = (block.referenceLines ?? []).filter(line => !line.seriesId || ids.has(line.seriesId));
  const ranges = block.ranges ?? [];
  return [
    `${block.title}. ${series.map(s => `${s.label} ends at ${full(s.values[last])}`).join('; ')}.`,
    highlights.length ? `${highlights.map(h => h.label).join('; ')}.` : null,
    lines.length ? `${lines.map(l => l.label).join('; ')}.` : null,
    ranges.length ? `${ranges.length} historical opportunity window${ranges.length === 1 ? '' : 's'}.` : null,
  ].filter(Boolean).join(' ');
}

// ---- Insight board (web patterns/InsightBoardBlock) ----

type InsightItem = Extract<AskPresentationBlock, { type: 'INSIGHT_BOARD' }>['sections'][number]['items'][number];

/** A BARS section: each item's range as a share of the section's largest maximum (the bar is at least 4% wide). */
export function insightBars(items: InsightItem[]): Array<{ id: string; low: number; high: number }> {
  const top = Math.max(1, ...items.map(item => item.range?.max ?? 0));
  return items.map(item => {
    const low = item.range ? (item.range.min / top) * 100 : 0;
    const high = item.range ? (item.range.max / top) * 100 : 0;
    return { id: item.id, low, high: item.range ? Math.max(4, high) : 0 };
  });
}
