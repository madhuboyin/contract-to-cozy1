export interface DateShortcut { label: string; value: string }

const GONE_BY = /\b(?:purchas|bought|paid|install|complet|done|happen|incident|loss|occur|issued|inspect|last|sold|receiv|built|observ|report)/i;
/** Usually years back: its calendar starts at the year, not at this month. */
export const longAgo = (label: string) => /\b(?:purchas|bought|install|built)/i.test(label);
const TO_COME = /\b(?:due|remind|deadline|schedul|follow|target|plan|next|start by|finish by|snooz)/i;
const RUNS_OUT = /\b(?:expir|renew|ends?|until|valid)/i;

const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
/** The same day of another month, or that month's last day when it is shorter. */
const monthsOn = (now: Date, by: number) => {
  const last = new Date(Date.UTC(now.getFullYear(), now.getMonth() + by + 1, 0)).getUTCDate();
  return iso(now.getFullYear(), now.getMonth() + by, Math.min(now.getDate(), last));
};

/** The days people usually mean, going by what is asked for. `past`: the form takes no later day than today. */
export function dateShortcuts(label: string, past = false, now = new Date()): DateShortcut[] {
  const day = (by: number) => iso(now.getFullYear(), now.getMonth(), now.getDate() + by);
  const today = { label: 'Today', value: day(0) };
  if (!past && RUNS_OUT.test(label)) return [{ label: 'In a year', value: monthsOn(now, 12) }, { label: 'In 2 years', value: monthsOn(now, 24) }];
  if (!past && TO_COME.test(label) && !/\blast\b/i.test(label)) return [today, { label: 'Tomorrow', value: day(1) }, { label: 'In a week', value: day(7) }, { label: 'In a month', value: monthsOn(now, 1) }];
  if (past || GONE_BY.test(label)) return [today, { label: 'Yesterday', value: day(-1) }, { label: 'A week ago', value: day(-7) }];
  return [today];
}
