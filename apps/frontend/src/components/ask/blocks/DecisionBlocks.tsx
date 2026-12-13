import { cn } from '@/lib/utils';
import { formatLegacyAskCurrency } from '@/features/ask/presentationCompatibility';
import { ArrowUpRight, CalendarDays, ChevronDown, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { AskPresentationBlock } from '@/features/ask/types';
import { ActionLink, AskContextLink } from './context';
import type { AskBlockRenderer } from './types';
import { formatAskDateOnly } from '@/features/ask/dateFormatting';

export const DecisionTraceBlock: AskBlockRenderer<'DECISION_TRACE'> = ({ block }) => (
  <details className="rounded-2xl border border-slate-200 bg-white p-4">
    <summary className="cursor-pointer font-semibold text-slate-900">{block.title}</summary>
    <ol className="mt-3 space-y-3">{block.steps.map((step, index) => <li key={`${step.label}-${index}`} className="text-sm"><p className="font-medium text-slate-800">{index + 1}. {step.label}</p><p className="mt-1 text-slate-600">{formatLegacyAskCurrency(step.detail)}</p>{step.outcome && <p className="mt-1 text-xs font-semibold text-teal-700">{step.outcome}</p>}</li>)}</ol>
  </details>
);

export const DecisionProgressBlock: AskBlockRenderer<'DECISION_PROGRESS'> = ({ block }) => {
  // FRD §21.4: lifecycleStatus and contextStatus are independent and both
  // shown distinctly (never collapsed into one status string), and a
  // stale/conflicted recommendation is never presented as current -- the
  // caution banner below is the only place the verdict renders when
  // contextStatus isn't CURRENT.
  const contextIsCurrent = block.contextStatus === 'CURRENT';
  return (
    <section className={cn('rounded-2xl border p-4', contextIsCurrent ? 'border-slate-200 bg-white' : 'border-amber-200 bg-amber-50/70')}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-slate-950">{block.title}</h3>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">{block.lifecycleStatus.replace(/_/g, ' ')}</span>
        <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', contextIsCurrent ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-200 text-amber-900')}>
          {contextIsCurrent ? 'Up to date' : block.contextStatus === 'CONFLICTED' ? 'Needs your input' : 'Needs refresh'}
        </span>
      </div>
      {!contextIsCurrent && (
        <p className="mt-2 text-sm leading-5 text-amber-900">
          {block.contextStatus === 'CONFLICTED'
            ? 'Something about this decision could not be reconciled automatically. Review it before relying on the recommendation below.'
            : 'A recorded fact changed since this recommendation was generated. It will be recalculated the next time you open this decision.'}
        </p>
      )}
      {block.verdict && (
        <p className="mt-3 text-lg font-semibold text-slate-950">
          {block.verdict.replace(/_/g, ' ')}
          {block.confidenceLabel && <span className="ml-2 text-xs font-medium uppercase tracking-wide text-slate-500">{block.confidenceLabel.toLowerCase()} confidence</span>}
        </p>
      )}
      {block.reasonCodes.length > 0 && (
        <div className="mt-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Why</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">{block.reasonCodes.map((code) => <li key={code}>{code.replace(/_/g, ' ').toLowerCase()}</li>)}</ul>
        </div>
      )}
      {block.limitationCodes.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-slate-500">Limitations ({block.limitationCodes.length})</summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-600">{block.limitationCodes.map((code) => <li key={code}>{code.replace(/_/g, ' ').toLowerCase()}</li>)}</ul>
        </details>
      )}
      {block.actions.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{block.actions.map((action) => <ActionLink key={action.id} action={action} />)}</div>}
    </section>
  );
};

export const ScenarioComparisonBlock: AskBlockRenderer<'SCENARIO_COMPARISON'> = ({ block }) => {
  const columns = [
    { key: 'baseline' as const, data: block.baseline, label: 'Current recommendation' },
    { key: 'scenario' as const, data: block.scenario, label: block.scenario.label },
  ];
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      <p className="mt-1 text-sm text-slate-600">
        {block.comparisonDirection === 'NO_CHANGE'
          ? 'This scenario does not change the recommendation.'
          : block.comparisonDirection === 'SCENARIO_FAVORS_REPLACE'
            ? 'This scenario shifts the recommendation toward replacing.'
            : 'This scenario shifts the recommendation toward repairing.'}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {columns.map((column) => (
          <div key={column.key} className="rounded-xl border border-slate-200 p-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{column.label}</h4>
            <p className="mt-1 font-semibold text-slate-900">{column.data.verdict.replace(/_/g, ' ')}</p>
            {column.data.reasonCodes.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">{column.data.reasonCodes.slice(0, 4).map((code) => <li key={code}>{code.replace(/_/g, ' ').toLowerCase()}</li>)}</ul>}
          </div>
        ))}
      </div>
      {block.scenario.assumptions.length > 0 && (
        <dl className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50 px-3">
          {block.scenario.assumptions.map((assumption) => (
            <div key={assumption.label} className="grid gap-1 py-2.5 text-sm sm:grid-cols-[9rem_1fr]">
              <dt className="text-slate-500">{assumption.label}</dt>
              <dd className="font-medium text-slate-800">{assumption.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {block.actions.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{block.actions.map((action) => <ActionLink key={action.id} action={action} />)}</div>}
    </section>
  );
};

export const PreferenceReferenceBlock: AskBlockRenderer<'PREFERENCE_REFERENCE'> = ({ block, onFilterClick, itemActionsDisabled }) => (
  // FRD §11.4: privacy-appropriate summary copy only, plus a visibility
  // disclosure -- "change/forget" controls are suggested follow-up
  // messages (the chip row below the response), not action links, since
  // these are commands rather than navigation.
  <section className="rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-800">{block.visibility.replace(/_/g, ' ').toLowerCase()}</span>
    </div>
    <p className="mt-2 text-sm leading-5 text-slate-700">{block.summary}</p>
    {block.expiresAt && <p className="mt-2 text-xs text-slate-600">Expires {new Date(block.expiresAt).toLocaleDateString()} unless reconfirmed.</p>}
    {block.withoutPreferenceQuestion && <button type="button" disabled={itemActionsDisabled} onClick={() => onFilterClick(block.withoutPreferenceQuestion!)} className="mt-3 min-h-10 rounded-xl border border-violet-300 bg-white px-3 text-sm font-semibold text-violet-900 disabled:opacity-50">Answer without this preference</button>}
  </section>
);

export const WhyNowBlock: AskBlockRenderer<'WHY_NOW'> = ({ block }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      {block.confidenceLabel && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">{block.confidenceLabel.toLowerCase()} confidence</span>}
    </div>
    {block.timingNote && <p className="mt-2 text-sm text-slate-600">{block.timingNote}</p>}
    {block.triggerCodes.length > 0 && (
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">{block.triggerCodes.map((code) => <li key={code}>{code.replace(/_/g, ' ').toLowerCase()}</li>)}</ul>
    )}
  </section>
);

export const RecommendationChangeBlock: AskBlockRenderer<'RECOMMENDATION_CHANGE'> = ({ block }) => {
  const categoryLabel = block.category === 'MATERIAL' ? 'This changes the recommendation'
    : block.category === 'CONFIDENCE_ONLY' ? 'The recommendation stayed the same; confidence changed'
      : block.category === 'SYSTEM_METHOD_ONLY' ? 'Only the calculation method changed, not your home’s facts'
        : 'Nothing material changed';
  return (
    <section className={cn('rounded-2xl border p-4', block.category === 'MATERIAL' ? 'border-amber-200 bg-amber-50/70' : 'border-slate-200 bg-white')}>
      <h3 className="font-semibold text-slate-950">{block.title}</h3>
      <p className="mt-2 text-sm leading-5 text-slate-700">{categoryLabel}</p>
      {block.previousVerdict !== block.currentVerdict && (
        <p className="mt-2 text-sm text-slate-800"><span className="line-through text-slate-500">{block.previousVerdict.replace(/_/g, ' ')}</span> {'→'} <span className="font-semibold">{block.currentVerdict.replace(/_/g, ' ')}</span></p>
      )}
      {block.changedFactors.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">{block.changedFactors.map((factor) => <li key={factor} className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">{factor.replace(/_/g, ' ').toLowerCase()}</li>)}</ul>
      )}
    </section>
  );
};

type ChangeSummary = Extract<AskPresentationBlock, { type: 'CHANGE_SUMMARY' }>;

function changeDate(block: ChangeSummary): Date {
  // "Recorded" is when the record was added (browser run 2026-12-13: a purchase recorded this month showed "Recorded Mar 3", the purchase date, at the
  // top of "the last 30 days"). Due and Changed rows keep the date the change itself carries.
  return new Date(block.dateLabel === 'Recorded' ? block.detectedAt : block.effectiveAt ?? block.detectedAt);
}

function dateHeading(block: ChangeSummary): string {
  const date = changeDate(block);
  const today = new Date();
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const target = block.dateLabel === 'Due'
    ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const daysAgo = Math.round((start - target) / 86_400_000);
  if (daysAgo === 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: (block.dateLabel === 'Due' ? date.getUTCFullYear() : date.getFullYear()) === today.getFullYear() ? undefined : 'numeric', ...(block.dateLabel === 'Due' ? { timeZone: 'UTC' } : {}) });
}

function ChangeSummaryCard({ block }: { block: ChangeSummary }) {
  const [expanded, setExpanded] = useState(false);
  const dueStatus = block.dateLabel === 'Due'
    ? /\boverdue\b/i.test(block.summary) ? 'Overdue'
      : /\bdue today\b/i.test(block.summary) ? 'Due today'
        : /\bdue soon\b/i.test(block.summary) ? 'Due soon'
          : null
    : null;
  const badgeLabel = dueStatus ?? block.materiality.toLowerCase();
  const materialityBadge = dueStatus === 'Overdue' || dueStatus === 'Due today' || (!dueStatus && block.materiality === 'URGENT')
    ? 'bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-200/80'
    : dueStatus === 'Due soon' || block.materiality === 'IMPORTANT'
      ? 'bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200/80'
      : block.materiality === 'MEANINGFUL'
        ? 'bg-teal-50 text-teal-800 ring-1 ring-inset ring-teal-200/80'
        : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200/70';
  const detailsId = `${block.id}-details`;
  const displayDate = changeDate(block);
  return (
    <article className={cn('border-b border-slate-100 last:border-b-0 transition-colors', expanded && 'bg-slate-50/40')}>
      <button
        type="button"
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 sm:grid-cols-[11.5rem_minmax(0,1fr)_auto] sm:px-5"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="hidden whitespace-nowrap text-xs font-medium tabular-nums text-slate-500 sm:inline-flex sm:items-center sm:gap-1.5">
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span>{block.dateLabel} {dateHeading(block)}</span>
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-slate-950">{block.title}</span>
            <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', materialityBadge)}>{badgeLabel}</span>
          </span>
          <span className="mt-0.5 block text-xs leading-5 text-slate-500">{block.summary}</span>
          <span className="mt-1 inline-flex items-center gap-1.5 text-xs tabular-nums text-slate-500 sm:hidden">
            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span>{block.dateLabel} {dateHeading(block)}</span>
          </span>
        </span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform', expanded && 'rotate-180 text-teal-700')} aria-hidden="true" />
      </button>
      {expanded && (
        <div id={detailsId} className="px-4 pb-3.5 sm:px-5">
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-2xs sm:flex-row sm:items-center sm:gap-5">
            <dl className="min-w-0 flex-1 space-y-1.5 text-xs text-slate-600">
              <div>
                <dt className="inline font-semibold text-slate-500">Why this matters</dt>
                <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                <dd className="inline text-slate-800">{block.whyItMatters}</dd>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px]">
                <div>
                  <dt className="inline font-semibold uppercase tracking-wide text-slate-400">When </dt>
                  <dd className="inline font-medium tabular-nums text-slate-700">{block.dateLabel} {block.dateLabel === 'Due' ? formatAskDateOnly(displayDate) : displayDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold uppercase tracking-wide text-slate-400">Source </dt>
                  <dd className="inline font-medium text-slate-700">{block.source}</dd>
                </div>
              </div>
            </dl>
            {(block.reviewAction || block.linkedAction) && (
              <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:justify-end">
                {block.reviewAction && <ActionLink action={block.reviewAction} />}
                {block.linkedAction?.href && (
                  <AskContextLink
                    href={block.linkedAction.href}
                    className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-teal-800"
                  >
                    View full record
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="sr-only">: {block.linkedAction.label}</span>
                  </AskContextLink>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

export function ChangeSummaryList({ blocks }: { blocks: ChangeSummary[] }) {
  const olderHistoryAction = blocks.flatMap((block) => block.actions).find((action) => action.operationId === 'HOME_TIMELINE_EVENTS');
  const urgentCount = blocks.filter((block) => block.materiality === 'URGENT').length;
  const importantCount = blocks.filter((block) => block.materiality === 'IMPORTANT').length;
  return (
    <section data-testid="change-summary-list" aria-label="Recent home changes" className="w-full max-w-6xl overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex flex-col justify-between gap-2.5 border-b border-slate-200/80 bg-gradient-to-r from-teal-50/50 via-white to-white px-4 py-3 sm:flex-row sm:items-center sm:px-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white shadow-2xs" aria-hidden="true"><Sparkles className="h-4 w-4" /></span>
          <div>
            <h2 className="text-sm font-semibold text-slate-950 sm:text-base">Important changes from the last 30 days</h2>
            <p className="mt-0.5 text-xs leading-5 text-slate-500">{blocks.length} recent {blocks.length === 1 ? 'update may' : 'updates may'} affect your home, priorities, or recommendations.</p>
          </div>
        </div>
        {(urgentCount > 0 || importantCount > 0) && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-11 sm:pl-0">
            {urgentCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-rose-800 ring-1 ring-inset ring-rose-200/80">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                {urgentCount} urgent
              </span>
            )}
            {importantCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-900 ring-1 ring-inset ring-amber-200/80">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                {importantCount} important
              </span>
            )}
          </div>
        )}
      </div>
      <div className="bg-white">
        {blocks.map((block) => <ChangeSummaryCard key={block.id} block={block} />)}
      </div>
      {olderHistoryAction && <div className="flex flex-col gap-2.5 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div>
          <h3 className="text-xs font-semibold text-slate-900 sm:text-sm">Looking for older history?</h3>
          <p className="mt-0.5 text-xs leading-5 text-slate-500">Home Timeline includes recorded repairs, improvements, purchases, inspections, and claims from earlier periods.</p>
        </div>
        <div className="shrink-0"><ActionLink action={olderHistoryAction} /></div>
      </div>}
    </section>
  );
}

export const ChangeSummaryBlock: AskBlockRenderer<'CHANGE_SUMMARY'> = ({ block }) => <ChangeSummaryList blocks={[block]} />;
