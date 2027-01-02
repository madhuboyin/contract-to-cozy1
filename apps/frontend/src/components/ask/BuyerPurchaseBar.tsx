'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import type { BuyerPlanWorkspaceKey } from '@/app/(dashboard)/dashboard/properties/[id]/buyer-plan/BuyerPlanExperience';
import { api } from '@/lib/api/client';
import type { BuyerClosingHomeOverview } from '@/types';

const BuyerToolsDialog = dynamic(() => import('./BuyerToolsDialog'), { ssr: false });

const shortcuts: Record<string, [string, BuyerPlanWorkspaceKey]> = {
  BUYER_CLOSING_DAY_READINESS: ['Review closing checklist', 'CLOSE_MOVE_IN'],
  BUYER_WALKTHROUGH_READINESS: ['Review walkthrough and photos', 'CLOSING_PREP'],
  BUYER_DISCLOSURE_FUNDS_READINESS: ['Review disclosure', 'CLOSING_PREP'],
  BUYER_DOCUMENT_READINESS: ['Review documents', 'DUE_DILIGENCE'],
  BUYER_INSPECTION_REVIEW: ['Review findings', 'DUE_DILIGENCE'],
  BUYER_FINANCING_READINESS: ['Review loan estimates', 'FINANCING_PROTECTION'],
  BUYER_TITLE_ESCROW_READINESS: ['Review title and escrow', 'FINANCING_PROTECTION'],
  BUYER_INSURANCE_READINESS: ['Review insurance proof', 'FINANCING_PROTECTION'],
  BUYER_MOVE_STATUS: ['Review moving tasks', 'CLOSE_MOVE_IN'],
};
const prompts = {
  priorities: ['First steps', 'Show my remaining purchase tasks', 'BUYER_PLAN_STATUS'],
  move: ['Moving tasks', 'How is my move progressing?', 'BUYER_MOVE_STATUS'],
  costs: ['First 90 days costs', 'What could cost me money in the first 90 days?', 'BUYER_COST_READINESS'],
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

export function BuyerPurchaseBar({ propertyId, operation, refreshKey, disabled, onAsk }: {
  propertyId: string; operation?: string; refreshKey: string; disabled: boolean; onAsk(message: string, operationId: string): void;
}) {
  const [tool, setTool] = useState<BuyerPlanWorkspaceKey | null | undefined>();
  const [retry, refresh] = useState(0);
  const [canResume, setCanResume] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const reload = () => refresh(value => value + 1);
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, []);
  const [overview, setOverview] = useState<Pick<BuyerClosingHomeOverview, 'property' | 'journey'> | null>(null);
  useEffect(() => {
    let active = true;
    setFailed(false);
    api.getBuyerClosingHome(propertyId).then(response => {
      const data = response.success ? response.data : null;
      if (active && !response.success) setFailed(true);
      if (active && data?.overview?.property.id === propertyId) {
        setOverview(data.overview);
        setCanResume(false);
        if (data.overview.journey.status === 'PAUSED') {
          void api.getBuyerPlanOverview(propertyId).then(plan => {
            if (active && plan.success && plan.data?.property.id === propertyId && plan.data.plan.status === 'PAUSED') {
              setCanResume(plan.data.accessRole === 'OWNER');
            }
          }).catch(() => { if (active) setFailed(true); });
        }
      } else if (active && data?.recentOwner?.property.id === propertyId) {
        const { property, journey } = data.recentOwner;
        setOverview({ property, journey: { status: 'ACTIVE', stage: journey.stage, targetCloseDate: null, moveInDate: null,
          progress: { completed: journey.progress.resolved, total: journey.progress.total, percent: journey.progress.percent } } });
      } else if (active && response.success) setOverview(previous => previous?.property.id === propertyId ? null : previous);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [propertyId, refreshKey, retry]);

  if (failed && !overview) return <button type="button" className="p-2 text-sm text-teal-800" onClick={() => refresh(n => n + 1)}>Purchase status unavailable · Retry</button>;
  if (!overview || overview.property.id !== propertyId) return null;
  const { stage, status, progress, targetCloseDate } = overview.journey;

  if (status !== 'ACTIVE' && status !== 'PAUSED') return null;
  const phase = stage === 'OFFER_CONTRACT' || stage === 'DUE_DILIGENCE' || stage === 'CLOSING_PREP' ? phases[stage] : { label: stage.toLowerCase().replace(/_/g, ' '), picks: [] as const };
  const recent = ['CLOSED', 'MOVE_IN', 'FIRST_30_DAYS', 'DAYS_31_TO_90'].includes(stage);
  const shortcut = operation ? shortcuts[operation] : undefined;
  const welcome: Record<string, string> = { CLOSED: 'Welcome home', MOVE_IN: 'Moving in', FIRST_30_DAYS: 'Your first month', DAYS_31_TO_90: 'Days 31–90' };
  const keys: (keyof typeof prompts)[] = recent ? ['priorities', 'move', 'costs'] : status === 'PAUSED' ? ['status'] : ['status', 'dates', ...phase.picks];
  const target = targetCloseDate && new Date(targetCloseDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return <section aria-label="Your purchase" className="mb-3 rounded-2xl border border-teal-100 bg-teal-50/60 px-4 py-3 text-sm text-teal-950">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <strong>{status === 'PAUSED' ? 'Purchase paused' : welcome[stage] ?? phase.label} · {overview.property.address}</strong>
      <span>{target && `Target closing ${target} · `}{progress.percent}% complete</span>
    </div>
    {failed && <button type="button" onClick={() => refresh(n => n + 1)}>Status may be outdated · Retry</button>}
    {tool !== undefined && <BuyerToolsDialog propertyId={propertyId} workspace={tool} close={() => { setTool(undefined); refresh(n => n + 1); }} />}
    <div className="mt-2 flex flex-wrap gap-2">
      {shortcut && status === 'ACTIVE' && <button type="button" className="rounded-full bg-teal-800 px-4 text-white" onClick={() => setTool(shortcut[1])}>{shortcut[0]}</button>}
      {recent && <button type="button" className="rounded-full border bg-white px-4" onClick={() => setTool('CLOSE_MOVE_IN')}>Review handoff</button>}
      <select aria-label="Open purchase tools" value="" className="min-h-10 max-w-full rounded-full border border-teal-300 bg-white px-3 text-xs font-semibold" onChange={event => setTool(event.target.value === 'plan' ? null : event.target.value as BuyerPlanWorkspaceKey)}>
        <option value="" disabled>Purchase tools</option>
        <option value="plan">Plan, personalization and tasks</option>
        <option value="CONTRACT">Contract and deadlines</option>
        <option value="DUE_DILIGENCE">Inspection, findings and evidence</option>
        <option value="FINANCING_PROTECTION">Loan estimates, insurance and title</option>
        <option value="CLOSING_PREP">Disclosure and walkthrough</option>
        <option value="CLOSE_MOVE_IN">Closing checklist, moving and handoff</option>
      </select>
      {status === 'PAUSED' && canResume && <button type="button" className="rounded-full bg-teal-800 px-4 text-white" disabled={disabled} onClick={() => onAsk('Resume my purchase', 'BUYER_LIFECYCLE_UPDATE')}>Resume purchase</button>}
      {keys.map(key => {
      const [label, message, operation] = prompts[key];
      return <button key={key} type="button" disabled={disabled} onClick={() => onAsk(message, operation)}
        className="min-h-10 rounded-full border border-teal-200 bg-white px-3 text-xs font-semibold text-teal-900 hover:bg-teal-100 focus-visible:ring-2 focus-visible:ring-teal-700 disabled:opacity-50">
        {key === 'status' && status === 'PAUSED' ? 'Plan status' : label}
      </button>;
    })}</div>
  </section>;
}
