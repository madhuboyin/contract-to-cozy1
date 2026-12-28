'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, CheckCircle2, ChevronRight, Loader2, Milestone, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { buildConciergeStateStrip, type StripChip, type StripTone } from '@/features/ask/conciergeStateStrip';
import type { AskCapabilityPrompt, AskFeaturedPrompt, ConciergeHomeView } from '@/features/ask/types';

// ASK_COZY_INLINE_WORKSPACE_FRD §11.11 slice D, refined by FRD v1.151: two stable dashboard-parity priority cards,
// then the composer and a single row of secondary context and starter questions. Nothing here is a second source of truth.
const TONE: Record<StripTone, { chip: string; dot: string; label: string; badge: string }> = {
  CRITICAL: { chip: 'border-rose-200/70 bg-white hover:border-rose-300', dot: 'bg-rose-500', label: 'text-rose-800', badge: 'bg-rose-50 text-rose-800' },
  CAUTION: { chip: 'border-amber-200/80 bg-white hover:border-amber-300', dot: 'bg-amber-500', label: 'text-amber-900', badge: 'bg-amber-50 text-amber-900' },
  DEFAULT: { chip: 'border-stone-200/85 bg-white hover:border-stone-300', dot: 'bg-emerald-600', label: 'text-stone-700', badge: 'bg-stone-100 text-stone-700' },
};
// The suggestions stay on one row at every width and scroll sideways when they do not fit; they never wrap into a second row.
const ROW = 'flex flex-nowrap gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible';

const MAJOR_MOMENT_STAGE_LABELS: Record<string, string> = {
  DRAFT: 'Draft', PLANNING: 'Planning', IN_PROGRESS: 'In progress', PAUSED: 'Paused', DISPUTED: 'In dispute',
  AWARENESS: 'Reviewing', DIAGNOSIS: 'Diagnosing', DECISION: 'Deciding', EXECUTION: 'In progress',
  VALIDATION: 'Verifying', TRACKING: 'Monitoring',
};

function majorMomentStageLabel(stage: string): string {
  return MAJOR_MOMENT_STAGE_LABELS[stage]
    ?? stage.replace(/_/g, ' ').toLowerCase().replace(/^./, (character) => character.toUpperCase());
}

export function CalmLanding({ view, loading, failed, hasProperty = Boolean(view), starters, usingFallbackStarters, onAsk, headlineShownAbove = false, composer, children }: {
  view: ConciergeHomeView | null;
  loading: boolean;
  failed: boolean;
  hasProperty?: boolean;
  starters: AskFeaturedPrompt[];
  usingFallbackStarters: boolean;
  onAsk: (prompt: AskCapabilityPrompt, source: 'ATTENTION' | 'DECISION' | 'DISCOVERY' | 'FALLBACK' | 'PERSONALIZED') => void;
  /** ACUI-001: the workspace already shows the state headline above the composer, so the landing does not repeat it. */
  headlineShownAbove?: boolean;
  /** Prototype parity: attention precedes the compact composer. */
  composer?: ReactNode;
  /** The capability explorer link, rendered last. */
  children?: ReactNode;
}) {
  const strip = view && !failed ? buildConciergeStateStrip(view) : null;
  // ACUI-002: which entry's "Why this appeared" is open. Local state, so opening it never touches the composer or the launch.
  const [openWhy, setOpenWhy] = useState<string | null>(null);
  // A starter that repeats a strip chip, the top priority, or the same question is dropped, so nothing is offered twice.
  const covered = new Set<string>();
  for (const entry of strip?.chips ?? []) { covered.add(entry.prompt.id); covered.add(entry.prompt.question.trim().toLowerCase()); }
  if (strip?.urgent) { covered.add(strip.urgent.prompt.id); covered.add(strip.urgent.prompt.question.trim().toLowerCase()); }
  const shownStarters = starters.filter((prompt) => !covered.has(prompt.id) && !covered.has(prompt.question.trim().toLowerCase())).slice(0, 3);
  // Dashboard-parity slice: the same two priority partitions always occupy these cards.
  const contextLine = (entry: StripChip) => {
    const reasons = entry.explanation?.reasons.filter(Boolean) ?? [];
    const whyId = `why-${entry.id}`;
    const open = openWhy === entry.id;
    return (
      <li key={entry.id} className={cn('flex h-full min-w-0 flex-col rounded-2xl border p-4 shadow-[0_2px_10px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgba(15,23,42,0.08)] sm:p-5', open && 'pb-4', TONE[entry.tone].chip)}>
        <button type="button" data-strip-chip={entry.id} onClick={() => onAsk(entry.prompt, entry.source)} className="group flex flex-1 flex-col text-left">
          <span className="flex items-center justify-between gap-3">
            <span className={cn('inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]', TONE[entry.tone].label)}>
              <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', TONE[entry.tone].dot)} />
              {entry.label}
            </span>
            {entry.count !== undefined && <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums', TONE[entry.tone].badge)} aria-label={`${entry.count} items`}>{entry.count}</span>}
          </span>
          {entry.detail && <span className="mt-2 block text-base font-semibold leading-snug text-stone-950">{entry.detail}</span>}
          <span className="mt-auto inline-flex items-center gap-1 pt-3 text-sm font-semibold text-emerald-900">Review <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" /></span>
        </button>
        {reasons.length > 0 && <>
          <button type="button" data-why-toggle={entry.id} aria-expanded={open} aria-controls={whyId} onClick={() => setOpenWhy(open ? null : entry.id)} className="mt-1 min-h-7 rounded-lg text-xs font-medium text-stone-400 underline-offset-2 hover:text-stone-700 hover:underline">Why this appeared</button>
          <ul id={whyId} hidden={!open} data-why-panel={entry.id} className="mt-1 list-disc space-y-1 pl-4 text-[13px] leading-5 text-stone-600 marker:text-stone-400">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </>}
      </li>
    );
  };
  const stripChips = (strip?.chips ?? []).filter((entry) => entry.id === 'strip-needs-attention' || entry.id === 'strip-plan-ahead');
  // Quiet: both priority partitions are available and empty.
  const quiet = stripChips.length === 2 && stripChips.every((entry) => entry.count === 0);
  const secondaryStripChips = (strip?.chips ?? []).filter((entry) => entry.id !== 'strip-needs-attention' && entry.id !== 'strip-plan-ahead');
  return (
    <div data-calm-landing="">
      <section aria-label="Your home today" data-calm-state-strip="">
        {loading && <p className="flex items-center gap-2 text-sm text-slate-500" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Checking your home…</p>}
        {!loading && !hasProperty && <p className="text-sm text-slate-500">Add or select a home for record-based answers, or ask a general home question below.</p>}
        {!loading && hasProperty && (failed || !strip) && <p className="text-sm text-slate-500">Your home overview is temporarily unavailable. You can still ask anything below.</p>}
        {strip && !loading && <>
          {!headlineShownAbove && stripChips.length === 0 && strip.headline && <p className="text-[15px] leading-6 text-slate-600">{strip.headline}</p>}
          {strip.notes.map((note) => <p key={note} className="mt-2 text-xs text-slate-500">{note}</p>)}
        </>}
      </section>
      {/* FRD v1.151: recent changes and decision continuations remain useful, but are secondary suggestion pills rather than replacing either priority card. */}
      {/* When nothing needs attention and nothing is coming up, two empty cards would only say "nothing" twice: one calm line replaces them. */}
      {quiet && !loading && (
        <section data-calm-quiet="" aria-label="Home priorities" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-emerald-100 bg-emerald-50/60 px-4 py-3.5 sm:px-5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-emerald-700" aria-hidden="true"><CheckCircle2 className="h-5 w-5" /></span>
          <p className="min-w-0 flex-1 basis-48 text-[15px] font-semibold leading-5 text-emerald-950">You&rsquo;re all caught up<span className="block text-sm font-normal text-emerald-900/80">Nothing needs attention and nothing is coming up to plan for.</span></p>
          {stripChips.map((entry) => <button key={entry.id} type="button" data-strip-chip={entry.id} onClick={() => onAsk(entry.prompt, entry.source)} className="min-h-10 rounded-full px-3 text-sm font-semibold text-emerald-900 underline-offset-4 hover:underline">{entry.id === 'strip-plan-ahead' ? 'Look ahead' : 'Review anyway'}</button>)}
        </section>
      )}
      {!quiet && stripChips.length > 0 && !loading && <ul className="grid gap-3 sm:grid-cols-2" aria-label="Home priorities">{stripChips.map(contextLine)}</ul>}
      {composer && <div className="mt-6">{composer}</div>}
      {(secondaryStripChips.length > 0 || shownStarters.length > 0 || children) && !loading && <ul className={cn(ROW, 'mt-3')} aria-label="Suggestions">
        {secondaryStripChips.map((entry) => <li key={entry.id} className="shrink-0"><button type="button" onClick={() => onAsk(entry.prompt, entry.source)} className="min-h-9 whitespace-nowrap rounded-full border border-stone-300 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-emerald-700 hover:text-emerald-950 sm:text-sm">{entry.label}</button></li>)}
        {shownStarters.map((prompt) => <li key={prompt.id} className="shrink-0"><button type="button" onClick={() => onAsk(prompt, usingFallbackStarters ? 'FALLBACK' : prompt.source)} className="min-h-9 whitespace-nowrap rounded-full border border-stone-300 bg-white/80 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-emerald-700 hover:text-emerald-950 sm:text-sm">{prompt.question}</button></li>)}
        {children && <li className="shrink-0">{children}</li>}
      </ul>}
      {view && !loading && !failed && (view.homeContinuity.state === 'UNAVAILABLE' || view.homeContinuity.decisions.length > 0 || Boolean(view.homeContinuity.activeMajorMoment)) && (() => {
        const showDecisions = view.homeContinuity.state === 'UNAVAILABLE' || view.homeContinuity.decisions.length > 0;
        const showMajorMoment = view.homeContinuity.state === 'UNAVAILABLE' || Boolean(view.homeContinuity.activeMajorMoment);
        return (
        <section className={cn('mt-5 grid gap-3', showDecisions && showMajorMoment ? 'sm:grid-cols-2' : 'sm:grid-cols-1')} aria-label="Decisions and active work">
          {showDecisions && <article className="flex min-w-0 flex-col rounded-2xl border border-stone-200/85 bg-white p-4 shadow-[0_2px_8px_rgba(28,25,23,0.04)]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-800" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-stone-950">Decisions to make</h3>
              <span className="text-xs text-stone-500">· Choices that need your answer</span>
            </div>
            <div className={cn('mt-2.5', !showMajorMoment && view.homeContinuity.decisions.length > 1 ? 'grid gap-2 sm:grid-cols-2' : 'space-y-2')}>
              {view.homeContinuity.state === 'UNAVAILABLE'
                ? <p className="text-sm text-stone-500">Your decisions are temporarily unavailable.</p>
                : view.homeContinuity.decisions.slice(0, 2).map((decision) => (
                    <button key={decision.id} type="button" onClick={() => onAsk({
                      id: `continuity-${decision.id}`,
                      categoryId: decision.askCategoryId,
                      categoryLabel: decision.askCategoryLabel,
                      question: decision.askQuestion,
                      context: { propertyId: view.propertyId, entityType: 'HOME_ACTION', entityId: decision.id, actionId: decision.id, capabilityId: 'home-operations', operationId: 'HOME_ACTIONS' },
                    }, 'DECISION')} className="group block w-full rounded-xl border border-stone-200/85 bg-stone-50/40 p-3 text-left transition hover:border-teal-300 hover:bg-teal-50/40">
                      <p className="line-clamp-2 text-sm font-semibold text-stone-950">{decision.title}</p>
                      {decision.summary && decision.summary.trim().toLowerCase() !== decision.title.trim().toLowerCase() && <p className="mt-1 line-clamp-2 text-xs text-stone-500">{decision.summary}</p>}
                    </button>
                  ))}
            </div>
          </article>}

          {showMajorMoment && <article className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700" aria-hidden="true"><Milestone className="h-5 w-5" /></span>
              <div><h3 className="font-semibold text-slate-950">Active major moment</h3><p className="mt-0.5 text-sm text-slate-500">Your current project or guided plan.</p></div>
            </div>
            <div className="mt-4 flex flex-1 flex-col">
              {view.homeContinuity.state === 'UNAVAILABLE'
                ? <p className="text-sm text-slate-500">Your active work is temporarily unavailable.</p>
                : view.homeContinuity.activeMajorMoment && <>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500"><span>{view.homeContinuity.activeMajorMoment.kind === 'PROJECT' ? 'Project' : 'Guided plan'}</span><span className="rounded-full border border-slate-200 px-2 py-0.5 normal-case tracking-normal text-slate-700">{majorMomentStageLabel(view.homeContinuity.activeMajorMoment.stage)}</span></div>
                    <h4 className="mt-2 line-clamp-1 text-sm font-semibold text-slate-950">{view.homeContinuity.activeMajorMoment.title}</h4>
                    {view.homeContinuity.activeMajorMoment.context && <p className="mt-1 line-clamp-2 text-xs text-slate-500">{view.homeContinuity.activeMajorMoment.context}</p>}
                    {view.homeContinuity.activeMajorMoment.blocker && <p className="mt-2 flex gap-1.5 text-xs text-amber-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{view.homeContinuity.activeMajorMoment.blocker}</p>}
                    <p className="mt-2 text-xs text-slate-600">Next: {view.homeContinuity.activeMajorMoment.nextMilestone}</p>
                    <Link href={view.homeContinuity.activeMajorMoment.href} className="mt-auto inline-flex min-h-10 items-center gap-1 self-start pt-3 text-sm font-semibold text-teal-800 hover:text-teal-950">Continue in workspace <ArrowUpRight className="h-4 w-4" aria-hidden="true" /></Link>
                  </>}
            </div>
          </article>}
        </section>
        );
      })()}
    </div>
  );
}
