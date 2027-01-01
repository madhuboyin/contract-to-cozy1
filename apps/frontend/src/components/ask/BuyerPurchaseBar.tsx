'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { BuyerClosingHomeOverview } from '@/types';

const prompts = {
  status: ['Next step', 'What should I do next for this purchase?', 'BUYER_PLAN_STATUS'],
  dates: ['Deadlines', 'What is due before closing?', 'BUYER_DEADLINES'],
  contract: ['Contract dates', 'Which contract dates still need confirmation?', 'BUYER_CONTRACT_TIMELINE'],
  inspection: ['Inspection', 'Which inspection findings still need a decision?', 'BUYER_INSPECTION_REVIEW'],
  financing: ['Financing', 'What financing items could delay closing?', 'BUYER_FINANCING_READINESS'],
  title: ['Title and escrow', 'What is still open with title or escrow?', 'BUYER_TITLE_ESCROW_READINESS'],
  documents: ['Documents', 'Which closing documents need review?', 'BUYER_DOCUMENT_READINESS'],
  disclosure: ['Disclosure', 'What changed in my Closing Disclosure?', 'BUYER_DISCLOSURE_FUNDS_READINESS'],
  walkthrough: ['Walkthrough', 'What is left for my final walkthrough?', 'BUYER_WALKTHROUGH_READINESS'],
  closing: ['Closing day', 'What do I need for closing day?', 'BUYER_CLOSING_DAY_READINESS'],
} as const;

const phases = {
  OFFER_CONTRACT: { label: 'Under contract', picks: ['contract', 'financing', 'documents'] },
  DUE_DILIGENCE: { label: 'Due diligence', picks: ['inspection', 'financing', 'title'] },
  CLOSING_PREP: { label: 'Closing preparation', picks: ['disclosure', 'walkthrough', 'closing'] },
} as const;

export function BuyerPurchaseBar({ propertyId, refreshKey, disabled, onAsk }: {
  propertyId: string; refreshKey: string; disabled: boolean; onAsk(message: string, operationId: string): void;
}) {
  const [overview, setOverview] = useState<BuyerClosingHomeOverview | null>(null);
  useEffect(() => {
    let active = true;
    setOverview(null);
    api.getBuyerClosingHome(propertyId).then(response => {
      const data = response.success ? response.data : null;
      if (active && data?.presentationMode === 'BUYER_CLOSING' && data.overview?.property.id === propertyId) {
        setOverview(data.overview);
      }
    }).catch(() => { /* Optional context. The composer remains usable. */ });
    return () => { active = false; };
  }, [propertyId, refreshKey]);

  if (!overview || overview.property.id !== propertyId) return null;
  const { stage, status, progress, targetCloseDate } = overview.journey;
  if (stage !== 'OFFER_CONTRACT' && stage !== 'DUE_DILIGENCE' && stage !== 'CLOSING_PREP') return null;
  if (status !== 'ACTIVE' && status !== 'PAUSED') return null;
  const phase = phases[stage];
  const keys: (keyof typeof prompts)[] = status === 'PAUSED' ? ['status'] : ['status', 'dates', ...phase.picks];
  const target = targetCloseDate && new Date(targetCloseDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return <section aria-label="Your purchase" className="mb-3 rounded-2xl border border-teal-100 bg-teal-50/60 px-4 py-3 text-sm text-teal-950">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <strong>{status === 'PAUSED' ? 'Purchase paused' : phase.label} · {overview.property.address}</strong>
      <span>{target && `Target closing ${target} · `}{progress.percent}% complete</span>
    </div>
    <div className="mt-2 flex flex-wrap gap-2">{keys.map(key => {
      const [label, message, operation] = prompts[key];
      return <button key={key} type="button" disabled={disabled} onClick={() => onAsk(message, operation)}
        className="min-h-10 rounded-full border border-teal-200 bg-white px-3 text-xs font-semibold text-teal-900 hover:bg-teal-100 focus-visible:ring-2 focus-visible:ring-teal-700 disabled:opacity-50">
        {key === 'status' && status === 'PAUSED' ? 'Plan status' : label}
      </button>;
    })}</div>
  </section>;
}
