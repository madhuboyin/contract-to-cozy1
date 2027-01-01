// Expenses inside Ask (register "Expenses"; FRD v1.467). Desktop's Expenses page lists, adds, edits and deletes the expenses a homeowner records for a home;
// those rows are the source of the Utilities, HOA, property-tax, known-repair and project-linked categories of Ownership Costs. Ask had none of it.
// Pure: the declared action ids, the form and its validation, and the shapes the canonical home-management service takes.
//
// These are extra actions of the existing OWNERSHIP_COST_COMMAND (no new operation or registry entry), launched from the Ownership Costs answer: a correction
// of a category's source. An expense belongs to the homeowner profile that recorded it, exactly as on Desktop, so Ask lists, edits and deletes only the
// caller's own expenses for the home (other members' expenses still count toward the totals).
import { z } from 'zod';

export const EXPENSE_ACTION_IDS = {
  ADD: 'ownership-cost-expense-add',
  EDIT: 'ownership-cost-expense-edit',
  DELETE: 'ownership-cost-expense-delete',
} as const;
export type ExpenseActionId = typeof EXPENSE_ACTION_IDS[keyof typeof EXPENSE_ACTION_IDS];
export const isExpenseActionId = (value: string | null | undefined): value is ExpenseActionId => Object.values(EXPENSE_ACTION_IDS).includes(value as ExpenseActionId);
export const EXPENSE_CAPTURE_KEY = 'OWNERSHIP_COST_EXPENSE_INPUTS';

/** Every category, the ones a home pays most often first (FRD v1.690). */
export const EXPENSE_CATEGORIES = [
  'UTILITY', 'INTERNET', 'REPAIR_SERVICE', 'INSURANCE', 'PROPERTY_TAX', 'HOA_FEE', 'LANDSCAPING', 'PEST_CONTROL', 'MATERIALS', 'APPLIANCE', 'HOME_IMPROVEMENT', 'WARRANTY', 'SUBSCRIPTION', 'OTHER',
] as const;
export type ExpenseCategory = typeof EXPENSE_CATEGORIES[number];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  REPAIR_SERVICE: 'Repair or service', PROPERTY_TAX: 'Property tax', HOA_FEE: 'HOA fee', UTILITY: 'Utility bill', APPLIANCE: 'Appliance', MATERIALS: 'Materials or supplies', OTHER: 'Other',
  INSURANCE: 'Insurance', WARRANTY: 'Warranty', LANDSCAPING: 'Landscaping', PEST_CONTROL: 'Pest control', INTERNET: 'Internet', SUBSCRIPTION: 'Subscription', HOME_IMPROVEMENT: 'Home improvement',
};
/** Whether the home's ownership cost total takes this category in (ownershipCostSourceRepository.ts), said where one is recorded. */
export function expenseTotalNote(category: ExpenseCategory): string {
  if (category === 'INSURANCE') return 'The home’s total uses the premium on your insurance policy, so this payment is not added again.';
  if (category === 'LANDSCAPING' || category === 'PEST_CONTROL') return 'It counts toward this home’s ownership costs, unless a home service with a cost is already set to repeat.';
  if (['APPLIANCE', 'MATERIALS', 'WARRANTY', 'SUBSCRIPTION', 'OTHER'].includes(category)) return 'It is kept with your expenses. This category is not part of the home’s ownership cost total.';
  if (category === 'REPAIR_SERVICE' || category === 'HOME_IMPROVEMENT') return 'It counts in this home’s total cash outflow, not in its regular running costs.';
  return 'It counts toward this home’s ownership costs.';
}
/** The expense category that feeds an Ownership Costs category, for a correction launched from that category. */
export const EXPENSE_CATEGORY_FOR_OWNERSHIP_CATEGORY: Partial<Record<string, ExpenseCategory>> = { UTILITIES: 'UTILITY', HOA: 'HOA_FEE', PROPERTY_TAX: 'PROPERTY_TAX', KNOWN_REPAIR: 'REPAIR_SERVICE' };

const exactDate = z.union([
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  z.object({ precision: z.literal('EXACT_DATE'), value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().transform((value) => value.value),
]);
export const EXPENSE_RECEIPTS_MAX = 5;
const words = (max: number) => z.string().trim().max(max).nullish().transform((value) => value || undefined);
export const ExpenseFormSchema = z.object({
  description: z.string().trim().min(1).max(300),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.coerce.number().positive().max(100_000_000).transform((value) => Math.round(value * 100) / 100),
  transactionDate: exactDate,
  merchant: words(160),
  roomId: words(80),
  inventoryItemId: words(80),
  receiptIds: z.array(z.string().trim().min(1).max(80)).max(EXPENSE_RECEIPTS_MAX).nullish().transform((ids) => (ids?.length ? [...new Set(ids)] : undefined)),
  notes: words(2000),
}).strict();
export interface ExpenseForm {
  description: string; category: ExpenseCategory; amount: number; transactionDate: string;
  merchant?: string; roomId?: string; inventoryItemId?: string; receiptIds?: string[]; notes?: string;
}
/** The names behind the ids on the form, for a review a person can read. */
export type ExpenseNames = Partial<Record<'roomId' | 'inventoryItemId' | 'receiptIds', ReadonlyMap<string, string>>>;
const OPTIONAL = ['merchant', 'roomId', 'inventoryItemId', 'receiptIds', 'notes'] as const;
const OPTIONAL_LABELS: Record<typeof OPTIONAL[number], string> = { merchant: 'Paid to', roomId: 'Room', inventoryItemId: 'Item', receiptIds: 'Receipts', notes: 'Notes' };
function optionalText(form: ExpenseForm, field: typeof OPTIONAL[number], names: ExpenseNames): string {
  if (field === 'merchant' || field === 'notes') return form[field] ?? '';
  const ids = field === 'receiptIds' ? form.receiptIds ?? [] : form[field] ? [form[field]!] : [];
  return ids.map((id) => names[field]?.get(id) ?? 'Not available').join(', ');
}
/** The optional details that were filled in, as review lines. */
export const expenseDetailLines = (form: ExpenseForm, names: ExpenseNames): Array<{ label: string; value: string }> =>
  OPTIONAL.map((field) => ({ label: OPTIONAL_LABELS[field], value: optionalText(form, field, names) })).filter((line) => line.value);

/** Validates a submitted form or a stored confirmation parameter. A paid expense cannot be dated in the future, and the date must be a real day. */
export function parseExpenseAnswer(answer: unknown, now: Date = new Date()): { success: true; data: ExpenseForm } | { success: false; reason: 'INVALID' | 'FUTURE' } {
  const parsed = ExpenseFormSchema.safeParse(answer);
  if (!parsed.success) return { success: false, reason: 'INVALID' };
  const day = parsed.data.transactionDate as string;
  const date = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) return { success: false, reason: 'INVALID' };
  // The buyer's local day can be a day ahead of UTC.
  if (day > new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)) return { success: false, reason: 'FUTURE' };
  const optional = Object.fromEntries(OPTIONAL.flatMap((field) => (parsed.data[field] === undefined ? [] : [[field, parsed.data[field]]])));
  return { success: true, data: { description: parsed.data.description, category: parsed.data.category, amount: parsed.data.amount, transactionDate: day, ...optional } };
}

/** The datetime the canonical service stores: midday UTC of the day, so the date does not slip a day across time zones. */
export const expenseTransactionDate = (day: string): string => `${day}T12:00:00.000Z`;

export interface ExpenseChange { field: keyof ExpenseForm; label: string; before: string; after: string }
/** What an edit changes, for the review. Empty when the form matches what is recorded. */
export function expenseChanges(before: ExpenseForm, after: ExpenseForm, names: ExpenseNames = {}): ExpenseChange[] {
  const money = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const changes: ExpenseChange[] = [];
  if (before.description !== after.description) changes.push({ field: 'description', label: 'Description', before: before.description, after: after.description });
  if (before.category !== after.category) changes.push({ field: 'category', label: 'Category', before: EXPENSE_CATEGORY_LABELS[before.category], after: EXPENSE_CATEGORY_LABELS[after.category] });
  if (before.amount !== after.amount) changes.push({ field: 'amount', label: 'Amount', before: money(before.amount), after: money(after.amount) });
  if (before.transactionDate !== after.transactionDate) changes.push({ field: 'transactionDate', label: 'Date', before: before.transactionDate, after: after.transactionDate });
  for (const field of OPTIONAL) {
    const same = JSON.stringify([before[field] ?? []].flat().sort()) === JSON.stringify([after[field] ?? []].flat().sort());
    if (!same) changes.push({ field, label: OPTIONAL_LABELS[field], before: optionalText(before, field, names) || 'None', after: optionalText(after, field, names) || 'None' });
  }
  return changes;
}
