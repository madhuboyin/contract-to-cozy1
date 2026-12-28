'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AskItemActionInteractionType } from '@/features/ask/types';
import { cn } from '@/lib/utils';

type CorrectionAction = { id: string; label: string; message: string; operationId: string; interactionType: AskItemActionInteractionType };

export type CorrectionActionHandler = (
  entityType: string | null | undefined,
  entityId: string,
  message: string,
  operationId: string,
  interactionType: AskItemActionInteractionType,
) => void;

const DESTRUCTIVE_ACTION_PATTERN = /\b(?:delete|remove)\b/i;

// The correction buttons a record's inline detail offers. Up to three sit inline; a longer list is folded behind one
// "Correct a detail" disclosure so the detail stays readable. Each button dispatches its exact declared action with
// the record's own identity.
export function CorrectionActions({ actions, subject, entityType, entityId, disabled, onAction, className }: {
  actions: readonly CorrectionAction[];
  subject: string;
  entityType: string | null | undefined;
  entityId: string;
  disabled?: boolean;
  onAction: CorrectionActionHandler;
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (actions.length === 0) return null;
  const buttons = actions.map((action) => {
    const isDestructive = DESTRUCTIVE_ACTION_PATTERN.test(action.label);
    return (
      <button
        key={action.id} type="button" disabled={disabled}
        className={cn(
          'min-h-9 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50',
          isDestructive
            ? 'border-rose-200 bg-rose-50/70 text-rose-700 hover:border-rose-300 hover:bg-rose-100'
            : 'border-stone-200 bg-white text-stone-800 hover:border-stone-300 hover:bg-stone-50',
        )}
        onClick={() => onAction(entityType, entityId, action.message, action.operationId, action.interactionType)}
      >
        {action.label}<span className="sr-only"> for {subject}</span>
      </button>
    );
  });
  const group = <div className="flex flex-wrap gap-2" role="group" aria-label={`Corrections for ${subject}`}>{buttons}</div>;
  if (buttons.length <= 3) return <div className={cn('mt-4', className)}>{group}</div>;
  return (
    <div className={cn('mt-4 rounded-xl border border-stone-200/90 bg-white p-3', className)}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full min-h-8 items-center justify-between gap-2 text-left text-xs font-semibold text-emerald-900 hover:text-teal-700"
      >
        <span>Correct a detail</span>
        <ChevronDown className={cn('h-4 w-4 text-stone-400 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
      </button>
      {expanded && <div className="mt-3 border-t border-stone-100 pt-3">{group}</div>}
    </div>
  );
}
