import type { OwnershipCostCategory } from '../../ownershipCosts/ownershipCost.contract';

/**
 * "Show the records behind my utilities cost" (FRD v1.692): the records one cost is added up from. The app asks it from "See records" under each cost,
 * in these words (apps/mobile/src/ask/answerLayout.ts, pinned by ownershipCostRecords.test.js).
 */
export const COST_RECORDS_QUESTION = /\brecords? (?:behind|that make up) (?:my|our|the) (.{2,40}?) costs?\b/i;

/** Costs added up from several records. Insurance and the mortgage each come from one record, which has its own answer. */
const NAMES: ReadonlyArray<[OwnershipCostCategory, string, RegExp]> = [
  ['UTILITIES', 'utilities', /^(?:utilit(?:y|ies)|internet)$/i],
  ['KNOWN_REPAIR', 'repairs', /^(?:known )?repairs?$/i],
  ['RECURRING_HOME_SERVICE', 'home services', /^(?:recurring )?(?:home )?services?$/i],
  ['ROUTINE_MAINTENANCE', 'routine maintenance', /^(?:routine )?(?:home )?(?:maintenance|upkeep)$/i],
  ['PROPERTY_TAX', 'property tax', /^property tax(?:es)?$/i],
  ['HOA', 'HOA', /^HOA(?: dues)?$/i],
];
export const costRecordsCategory = (message: string): OwnershipCostCategory | null => {
  const named = COST_RECORDS_QUESTION.exec(message)?.[1].trim();
  return (named && NAMES.find(([, , pattern]) => pattern.test(named))?.[0]) || null;
};
export const costRecordsName = (category: OwnershipCostCategory): string => NAMES.find(([key]) => key === category)![1];

export interface CostContribution { entityType: string; entityId: string; annualCents: number }
export interface CostRecordRow { id: string; entityType: string; title: string; meta: string[]; annualCents: number; /** An expense the asker may change. */ ownExpense?: boolean }
export interface CostRecordSources {
  expenses: Array<{ id: string; description: string; label: string; amount: number; date: string; merchant: string | null; own: boolean; fromProject: boolean }>;
  tasks: Array<{ id: string; title: string; cost: number | null; estimated: boolean; repeats: string | null; date: string | null }>;
  bills: Array<{ id: string; taxYear: number }>;
  hoa: { id: string; name: string } | null;
}

const dollars = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One row for each record in the total, the largest first. Another person's expenses are in the total, so their sum is given and nothing else about them. */
export function costRecordRows(contributions: readonly CostContribution[], sources: CostRecordSources): { rows: CostRecordRow[]; others: { count: number; annualCents: number }; gone: { count: number; annualCents: number } } {
  const others = { count: 0, annualCents: 0 };
  const gone = { count: 0, annualCents: 0 };
  const rows: CostRecordRow[] = [];
  for (const { entityType, entityId, annualCents } of contributions) {
    const aYear = `${dollars(annualCents / 100)} a year`;
    const kept = (row: Omit<CostRecordRow, 'id' | 'annualCents'>) => rows.push({ id: entityId, annualCents, ...row, meta: row.meta.filter(Boolean) });
    const expense = entityType === 'Expense' ? sources.expenses.find((row) => row.id === entityId) : undefined;
    const task = entityType === 'PropertyMaintenanceTask' ? sources.tasks.find((row) => row.id === entityId) : undefined;
    const bill = entityType === 'PropertyTaxBillRecord' ? sources.bills.find((row) => row.id === entityId) : undefined;
    if (expense && !expense.own) { others.count += 1; others.annualCents += annualCents; }
    else if (expense) kept({ entityType: 'EXPENSE', title: expense.description, meta: [expense.label, dollars(expense.amount), expense.date, expense.merchant ? `Paid to ${expense.merchant}` : '', expense.fromProject ? 'From a project' : ''], ownExpense: !expense.fromProject });
    else if (task) kept({ entityType: 'MAINTENANCE_TASK', title: task.title, meta: [
      task.repeats && task.cost != null ? `${dollars(task.cost)} ${task.repeats}` : '', aYear, task.estimated ? 'Estimated' : '', !task.repeats && task.date ? task.date : '',
    ] });
    else if (bill) kept({ entityType: 'PROPERTY_TAX_BILL', title: `Property tax bill for ${bill.taxYear}`, meta: [aYear] });
    else if (entityType === 'HoaAssociation' && sources.hoa?.id === entityId) kept({ entityType: 'HOA_ASSOCIATION', title: `${sources.hoa.name} dues`, meta: [aYear] });
    // Deleted since the total was saved.
    else { gone.count += 1; gone.annualCents += annualCents; }
  }
  rows.sort((a, b) => b.annualCents - a.annualCents);
  return { rows, others, gone };
}
