import type { GroupedListItem } from './decode';

/** The short timing and cost labels some lists carry repeat facts in `meta` in other words: say each one once. */
export function rowDetails(item: GroupedListItem, near: string[] = []): string[] {
  const short = (fact: string) => fact
    .replace(/^Completed (?=[A-Z])/, 'Done ').replace(/^Cancelled · updated /, 'Cancelled ')
    .replace(/^Estimated cost /, 'Est. ').replace(/^Actual cost /, 'Spent ').replace(/^Due date not recorded$/, 'No due date');
  const labels = [item.timingLabel, item.amountLabel].filter((v): v is string => Boolean(v));
  // Record states arrive as codes ("OVERDUE", "IN_PROGRESS"); anything else is already worded.
  const status = item.status && /^[A-Z]+(_[A-Z]+)*$/.test(item.status)
    ? item.status[0] + item.status.slice(1).toLowerCase().replace(/_/g, ' ') : item.status;
  // "Overdue" beside "Was due Aug 26" says it twice.
  const said = status === 'Overdue' && item.timingLabel?.startsWith('Was due');
  const seen = new Set([item.title, item.description, ...near].map(t => (t ?? '').trim().toLowerCase()));
  return [said ? null : status, ...labels, ...item.meta.filter(fact => !labels.includes(short(fact)))].filter((fact): fact is string => {
    const key = fact?.trim().toLowerCase();
    // "Unknown" says nothing a person can use, and the list around the row already says where it is.
    if (!key || key === 'unknown' || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
