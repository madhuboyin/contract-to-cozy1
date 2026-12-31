import type { SupportedBlock } from './decode';

export type TimelineItem = Extract<SupportedBlock, { type: 'TIMELINE' }>['items'][number];

/** With this many events or more, finding one is worth a search field and filters. */
export const TIMELINE_FIND_FROM = 6;
/** This many at first; the rest is one press away. */
export const TIMELINE_SHOWN = 20;

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "Repair", "Purchase": the event's own kind, without its finer one. */
export const kindOf = (item: TimelineItem): string | null =>
  item.detail?.facts.find(f => f.label === 'Type')?.value.split(' · ')[0] || item.category?.label || null;
export const yearOf = (item: TimelineItem): string | null => (/^\d{4}/.test(item.date ?? '') ? item.date!.slice(0, 4) : null);

/** The kinds here, most frequent first. */
export function kindsOf(items: TimelineItem[]): string[] {
  const count = new Map<string, number>();
  for (const item of items) { const kind = kindOf(item); if (kind) count.set(kind, (count.get(kind) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([kind]) => kind);
}
export const yearsOf = (items: TimelineItem[]) => [...new Set(items.map(yearOf).filter((y): y is string => !!y))].sort().reverse();

export function narrowed(items: TimelineItem[], by: { query: string; kind: string; year: string }): TimelineItem[] {
  const words = plain(by.query).split(/\s+/).filter(Boolean);
  return items.filter(item => {
    if (by.kind && kindOf(item) !== by.kind) return false;
    if (by.year && yearOf(item) !== by.year) return false;
    if (!words.length) return true;
    const text = plain([item.label, item.description, item.status, item.category?.label, ...(item.meta ?? []), ...(item.detail?.facts.map(f => f.value) ?? [])].filter(Boolean).join(' '));
    return words.every(w => text.includes(w));
  });
}

/** What the answer listed, saying what each event says now. One the server didn't send stays as it was. */
export function asOfNow(items: TimelineItem[], now: TimelineItem[] | undefined): TimelineItem[] {
  if (!now?.length) return items;
  const current = new Map(now.map(item => [item.id, item]));
  return items.map(item => current.get(item.id) ?? item);
}
