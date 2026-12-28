'use client';

import { useEffect, useState } from 'react';
import { pendingStage, pendingStageText, pendingStatusLabel, SLOW_AFTER_MS, STILL_WORKING_AFTER_MS } from '@/features/ask/pendingStatus';

// ASK_COZY_INLINE_WORKSPACE_FRD §11.12 IW-CONV-006/012 (FRD v1.112): the turn as soon as a question is sent. The question appears at
// once as the homeowner's message, and the answer's place is held by a status line and two quiet placeholder bars, so the answer
// replaces them in the same spot without pushing anything. The Stop control is the composer's.
export function PendingTurn({ message }: { message: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    const timers = [
      window.setTimeout(() => setElapsed(900), 900),
      window.setTimeout(() => setElapsed(STILL_WORKING_AFTER_MS), STILL_WORKING_AFTER_MS),
      window.setTimeout(() => setElapsed(SLOW_AFTER_MS), SLOW_AFTER_MS),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [message]);
  const stage = pendingStage(elapsed);
  const text = elapsed < 900 ? 'Understanding your question…' : pendingStageText(stage, pendingStatusLabel(message));
  const activeStep = elapsed < 900 ? 0 : elapsed < STILL_WORKING_AFTER_MS ? 1 : 2;
  const steps = ['Understanding', 'Checking home record', 'Preparing answer'];
  return (
    <article data-pending-turn="" aria-busy="true" className="space-y-3">
      <div className="ml-auto w-fit max-w-[88%] rounded-2xl rounded-br-md bg-[#1E3A2F] px-4 py-2.5 text-sm leading-6 text-white shadow-[0_1px_2px_rgba(28,25,23,0.08)]">{message}</div>
      {/* Same height as the "Change and resend" line an answer shows under the question, so nothing moves when the answer arrives. */}
      <div aria-hidden="true" className="h-[1.6rem]" />
      <div className="flex items-center gap-2 text-xs font-semibold text-teal-800">
        <span aria-hidden="true" className="grid h-6 w-6 place-items-center rounded-full bg-teal-700 text-[11px] font-bold text-white">C</span>
        <span>Cozy</span>
      </div>
      <div className="inline-flex items-center gap-2 rounded-full border border-teal-200/70 bg-teal-50/50 px-3 py-1">
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-teal-600 animate-pulse motion-reduce:animate-none" />
        <p role="status" aria-live="polite" className="text-xs font-medium text-teal-900">{text}</p>
      </div>
      <div aria-hidden="true" className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
        {steps.map((label, idx) => (
          <span key={label} className={idx <= activeStep ? 'font-medium text-teal-700' : 'text-slate-400'}>
            {idx > 0 ? ' · ' : ''}{label}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="space-y-2 pt-0.5">
        <div className="h-5 w-3/4 max-w-lg animate-pulse rounded-md bg-slate-200/70 motion-reduce:animate-none" />
        <div className="h-4 w-1/2 max-w-sm animate-pulse rounded-md bg-slate-200/55 motion-reduce:animate-none" />
      </div>
    </article>
  );
}
