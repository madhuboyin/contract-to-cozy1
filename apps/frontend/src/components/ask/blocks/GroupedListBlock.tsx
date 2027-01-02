'use client';

import { useContext, useState, type ComponentType } from 'react';
import type { AskCollectionDescriptor, AskListRecordKind, AskPresentationBlock } from '@/features/ask/types';
import { declaredActionArgs } from '@/features/ask/types';
import { cn } from '@/lib/utils';
import { formatLegacyAskMaintenanceItem } from '@/features/ask/presentationCompatibility';
import { resolveGroupedListView, type GroupedListPresentationPreference } from '@/features/ask/adaptivePresentation';
import { ResultViewContext } from '@/features/ask/useResultView';
import { groupedListItems, PATTERN_LABELS, resolveGroupedListPattern } from '@/features/ask/displayPatterns';
import { CardDeckView } from '../patterns/CardDeckView';
import { ChoiceGridView } from '../patterns/ChoiceGridView';
import { BudgetBreakdownView } from '../patterns/BudgetBreakdownView';
import { PatternFrame } from '../patterns/PatternParts';
import { RoomMapView } from '../patterns/RoomMapView';
import { ShelvesView } from '../patterns/ShelvesView';
import { StatusAccordionView } from '../patterns/StatusAccordionView';
import { CollectionStatusNote } from '../patterns/CollectionStatusNote';
import { sectionHasNextPage } from '@/features/ask/collectionStatus';
import { DocumentResultList } from '../DocumentResultList';
import { HomeEventResultList } from '../HomeEventResultList';
import { HouseholdResultList } from '../HouseholdResultList';
import { InventoryResultList } from '../InventoryResultList';
import { MaintenanceResultList } from '../MaintenanceResultList';
import { MaintenanceForecastResultList } from '../MaintenanceForecastResultList';
import { ClaimResultList } from '../ClaimResultList';
import { PermitResultList } from '../PermitResultList';
import { InspectionFindingResultList } from '../InspectionFindingResultList';
import { SellerPrepItemResultList } from '../SellerPrepItemResultList';
import { BuyerTaskResultList } from '../BuyerTaskResultList';
import { RadarEventResultList } from '../RadarEventResultList';
import { ReserveAllocationResultList } from '../ReserveAllocationResultList';
import { RoomResultList } from '../RoomResultList';
import { FACT_SHEET_BLOCK_IDS, FactSheetResultList, PLAN_LAYOUT_BLOCK_IDS, SeasonalPlanResultList } from '../SeasonalPlanResultList';
import { WarrantyResultList } from '../WarrantyResultList';
import { MaterialSpecResultList } from '../MaterialSpecResultList';
import { HomeContinuityPlanResultList } from '../HomeContinuityPlanResultList';
import { PlantRecommendationResultList } from '../PlantRecommendationResultList';
import { HomeRecordOverviewBlock } from '../HomeRecordOverviewBlock';
import { GUIDANCE_JOURNEY_LIST_ID, GuidanceJourneyListView } from '../GuidanceJourneyList';
import { PROPERTY_BRIEF_PREVIEW_IDS, PropertyBriefFactSheet, PropertyBriefSharePanel, PropertyBriefsListBlock } from '../PropertyBriefPreview';
import { ActionLink, AskBlockActionContext, AskContextLink } from './context';
import type { AskBlockRenderer } from './types';
import { rendererRequirementsMet } from '@/features/ask/answerFamilyAnatomy';
import { formatStatusLabel } from '@/features/ask/statusLabel';
import { collectActionEffects, splitActionEffect } from '@/features/ask/actionLabel';
import { AskCollection, AskCollectionState } from '../presentation/AskLayoutPrimitives';
import { AttachEvidenceControl, EVIDENCE_ATTACH_MESSAGES } from '../AttachEvidenceControl';
import { FinancingNumbers, FinancingOptions, FinancingPlanner, FinancingScenarios } from '../FinancingOverviewResult';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CalendarDays, CheckCircle2, ChevronRight, CircleHelp, Droplets, Flame, Home, Package, ShieldCheck, Wrench } from 'lucide-react';
import { WorkOverviewResultList } from '../WorkOverviewResultList';
import { SavedResultsListBlock } from '../SavedResultsListBlock';
import { RecurringCostsGrid, SavingsOpportunityGroupsBlock } from '../SavingsOpportunityPanels';
import {
  OwnershipCostExpensesBlock,
  OwnershipCostMissingGrid,
  OwnershipCostViewsBar,
} from '../OwnershipCostPanels';
import { NotificationSettingsPanel } from '../NotificationSettingsPanel';

// Blocks whose items carry longer text revealed on demand (`item.detail`). The Negotiation Shield draft is collapsed by default so a long
// message does not push the analysis down; the producer sets the id, the client only implements the expand/collapse.
const NEGOTIATION_DRAFT_BLOCK_ID = 'negotiation-shield-draft';
const INLINE_DETAIL_BLOCK_IDS: ReadonlySet<string> = new Set(['project-detail-records', NEGOTIATION_DRAFT_BLOCK_ID]);

// B07 fix: exported (previously module-private, as part of AskWorkspace's
// own BlockView) so the generic GROUPED_LIST renderer's selection
// marker/highlight can be tested directly, same convention as
// MaintenanceResultList's own export.
const MAX_INLINE_ITEM_ACTIONS = 2;
const itemActionClass = (style: string | undefined, label?: string) => {
  const isDestructive = Boolean(label && /\b(?:delete|remove)\b/i.test(label));
  return cn(
    'min-h-8 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50',
    isDestructive
      ? 'border border-rose-200 bg-rose-50/70 text-rose-700 hover:border-rose-300 hover:bg-rose-100'
      : style === 'PRIMARY'
        ? 'bg-teal-700 text-white hover:bg-teal-800'
        : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
  );
};

// Presentation Quality 2C: a row shows at most two actions inline; the rest sit behind "More" so a row never becomes a wall of pills.
function ItemActionRow({ item, disabled, onItemAction, className }: {
  item: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['sections'][number]['items'][number];
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
  className?: string;
}) {
  const actions = item.actions ?? [];
  const ordered = [...actions.filter((action) => action.style === 'PRIMARY'), ...actions.filter((action) => action.style !== 'PRIMARY')];
  const inline = ordered.slice(0, MAX_INLINE_ITEM_ACTIONS);
  const overflow = ordered.slice(MAX_INLINE_ITEM_ACTIONS);
  const run = (action: (typeof actions)[number]) => onItemAction(action.entityType ?? item.entityType, action.entityId ?? item.id, action.message, action.operationId, action.interactionType, ...declaredActionArgs(action));
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className ?? 'mt-3')}>
      {inline.map((action) => <button key={action.id} type="button" disabled={disabled} onClick={() => run(action)} className={itemActionClass(action.style, action.label)}>{action.label}</button>)}
      {overflow.length > 0 && <details className="relative">
        <summary className="flex min-h-8 cursor-pointer list-none items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">More<span className="sr-only"> actions for {item.title}</span></summary>
        <div className="absolute left-0 z-10 mt-1 min-w-40 space-y-1 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
          {overflow.map((action) => <button key={action.id} type="button" disabled={disabled} onClick={() => run(action)} className="block w-full rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{action.label}</button>)}
        </div>
      </details>}
    </div>
  );
}

function MaintenanceTemplateCatalogue({ block, disabled, onItemAction }: {
  block: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
}) {
  const total = block.sections.reduce((count, section) => count + section.items.length, 0);
  const readySection = block.sections.find((section) => section.id === 'maintenance-templates-ready');
  const onListSection = block.sections.find((section) => section.id === 'maintenance-templates-on-list');
  const needsDetailSection = block.sections.find((section) => section.id === 'maintenance-templates-needs-detail');
  const statusChips = [
    readySection && { label: `${readySection.count} ready to add`, tone: 'border-teal-200 bg-teal-50 text-teal-800' },
    onListSection && { label: `${onListSection.count} already added`, tone: 'border-emerald-200 bg-emerald-50 text-emerald-800' },
    needsDetailSection && { label: `${needsDetailSection.count} need home details`, tone: 'border-amber-200 bg-amber-50 text-amber-800' },
  ].filter(Boolean) as Array<{ label: string; tone: string }>;
  const categoryIcon = (meta: string[]) => {
    const category = meta.at(-1)?.toLowerCase() ?? '';
    if (category.includes('insurance') || category.includes('warranty')) return ShieldCheck;
    if (category.includes('inspection') || category.includes('record')) return CircleHelp;
    return Wrench;
  };

  return (
    <section className="w-full overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-50/45 shadow-2xs" data-maintenance-template-catalogue="">
      <div className="border-b border-slate-200/80 bg-gradient-to-r from-white via-white to-teal-50/60 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-teal-700">Maintenance setup</p>
            <h3 className="mt-1 text-lg font-bold tracking-tight text-slate-950">{total} maintenance recommendations</h3>
            <p className="mt-1 max-w-2xl text-sm leading-5 text-slate-600">Choose a task to review. Nothing is added until you confirm its details.</p>
          </div>
          <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold tabular-nums text-slate-600">{total} total</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Recommendation status">
          {statusChips.map((chip) => <span key={chip.label} className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold', chip.tone)}>{chip.label}</span>)}
        </div>
      </div>
      <div className="space-y-5 p-3 sm:p-4">
        {block.sections.map((section) => {
          const ready = section.id === 'maintenance-templates-ready';
          const alreadyAdded = section.id === 'maintenance-templates-on-list';
          return (
            <section key={section.id} aria-labelledby={`${section.id}-heading`}>
              <div className="mb-2.5 flex items-center gap-2 px-1">
                <h4 id={`${section.id}-heading`} className="text-xs font-bold uppercase tracking-[0.12em] text-slate-600">{section.title}</h4>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold tabular-nums text-slate-500 shadow-xs">{section.count}</span>
              </div>
              <ul className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {section.items.map((item) => {
                  const Icon = categoryIcon(item.meta);
                  const [cadence, category] = item.meta;
                  const action = ready ? item.actions?.[0] : undefined;
                  return (
                    <li key={item.id} data-ask-task-id={item.id} className={cn('flex min-h-36 flex-col rounded-xl border bg-white p-3.5 transition-colors', ready ? 'border-slate-200 hover:border-teal-300 hover:bg-teal-50/20' : alreadyAdded ? 'border-emerald-200/80 bg-emerald-50/25' : 'border-amber-200/80 bg-amber-50/25')}>
                      <div className="flex items-start gap-3">
                        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', ready ? 'bg-teal-50 text-teal-700' : alreadyAdded ? 'bg-emerald-100/70 text-emerald-700' : 'bg-amber-100/70 text-amber-700')} aria-hidden="true"><Icon className="h-[18px] w-[18px]" /></span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold leading-5 text-slate-950">{item.title}</p>
                            {alreadyAdded && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-label="Already added" />}
                          </div>
                          {item.description && <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-600">{item.description}</p>}
                        </div>
                      </div>
                      <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-3">
                        <div className="flex flex-wrap gap-1.5">
                          {cadence && <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600"><CalendarDays className="h-3 w-3" aria-hidden="true" />{cadence}</span>}
                          {category && <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600">{category}</span>}
                          {!ready && item.status && <span className={cn('rounded-md px-2 py-1 text-[11px] font-semibold', alreadyAdded ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')}>{item.status}</span>}
                        </div>
                        {action && <button type="button" disabled={disabled} onClick={() => onItemAction(action.entityType ?? item.entityType, action.entityId ?? item.id, action.message, action.operationId, action.interactionType, ...declaredActionArgs(action))} className="min-h-9 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-teal-800 disabled:opacity-50">{action.label}</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </section>
  );
}

function ReservePlanningControls({ block, disabled, onItemAction }: {
  block: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
}) {
  const balance = block.sections.find((section) => section.id === 'fund-actions');
  const postures = block.sections.find((section) => section.id === 'postures');
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" data-reserve-planning-controls="">
      <div className="border-b border-slate-100 px-4 py-3">
        <h3 className="font-semibold text-slate-950">{block.title}</h3>
        {block.description && <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">{block.description}</p>}
      </div>
      <div className="space-y-5 p-4">
        {balance && <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{balance.title}</h4>
          <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {balance.items.map((item) => <li key={item.id} className="flex flex-col rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <p className="text-sm font-semibold text-slate-950">{item.title}</p>
              {item.description && <p className="mt-1 text-xs leading-5 text-slate-600">{item.description}</p>}
              <div className="mt-auto pt-1"><ItemActionRow item={item} disabled={disabled} onItemAction={onItemAction} /></div>
            </li>)}
          </ul>
        </div>}
        {postures && <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{postures.title}</h4>
          <ul className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-3" aria-label={postures.title}>
            {postures.items.map((item) => {
              const current = item.status === 'CURRENT';
              return <li key={item.id} className={cn('flex flex-col rounded-xl border p-3', current ? 'border-teal-500 bg-teal-50/70 ring-1 ring-teal-500' : 'border-slate-200 bg-white')}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-950">{item.title}</p>
                  {current && <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">Current</span>}
                </div>
                {item.description && <p className="mt-2 text-xs leading-5 text-slate-600">{item.description}</p>}
                {(item.actions?.length ?? 0) > 0 && <div className="mt-auto pt-1"><ItemActionRow item={item} disabled={disabled} onItemAction={onItemAction} /></div>}
              </li>;
            })}
          </ul>
        </div>}
      </div>
    </section>
  );
}

const OWNERSHIP_COST_BADGE_BY_ID: Record<string, string> = {
  'ownership-cost-missing': 'Coverage Gaps',
  'ownership-cost-changes': 'Category Deltas',
  'ownership-cost-notifications': 'Cost Alerts',
  'ownership-cost-forecast-drivers': 'Forecast Drivers',
  'ownership-cost-forecast-actions': 'Next Steps',
  'ownership-cost-scenarios': 'Scenario Simulator',
  'ownership-cost-buffer-options': 'Reserve Sizing',
};

function OwnershipCostNotificationsBlock({ block, disabled, onItemAction }: {
  block: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
}) {
  const items = block.sections.flatMap((section) => section.items);
  return (
    <details className="w-full rounded-xl border border-slate-200 bg-white" data-ownership-cost-notifications="">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 text-sm font-semibold text-slate-900">
        <span>Cost alerts</span>
        <span className="text-xs font-normal text-slate-500">{items.filter((item) => item.status === 'ON').length} on</span>
      </summary>
      <div className="border-t border-slate-100 px-3.5 py-2">
        {items.map((item) => {
          const action = item.actions?.[0];
          const enabled = item.status === 'ON';
          return (
            <div key={item.id} className="flex min-h-10 items-center justify-between gap-3 border-b border-slate-100 py-2 last:border-b-0">
              <span className="text-sm text-slate-700">{item.title}</span>
              {action ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`${item.title}: ${action.label}`}
                  disabled={disabled}
                  onClick={() => onItemAction(action.entityType ?? item.entityType, action.entityId ?? item.id, action.message, action.operationId, action.interactionType, ...declaredActionArgs(action))}
                  className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50', enabled ? 'bg-teal-700' : 'bg-slate-300')}
                >
                  <span className={cn('absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform', enabled ? 'left-6' : 'left-1')} />
                </button>
              ) : <span className="text-xs text-slate-500">{enabled ? 'On' : 'Off'}</span>}
            </div>
          );
        })}
        {block.description && <p className="pt-2 text-xs leading-5 text-slate-500">{block.description}</p>}
      </div>
    </details>
  );
}

function HomeUpgradePlannerList({ block, disabled, onItemAction }: {
  block: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
}) {
  const activeSections = block.sections.filter((section) => section.id !== 'home-upgrade-manage-archived');
  const archived = block.sections.find((section) => section.id === 'home-upgrade-manage-archived');
  const [selectedSystemId, setSelectedSystemId] = useState<string>(() => activeSections[0]?.id ?? 'all');
  const visibleSections = activeSections.length > 1 && selectedSystemId !== 'all'
    ? activeSections.filter((section) => section.id === selectedSystemId)
    : activeSections;
  const totalActive = activeSections.reduce((sum, section) => sum + section.items.length, 0);
  const run = (
    item: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['sections'][number]['items'][number],
    action: NonNullable<Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['sections'][number]['items'][number]['actions']>[number],
  ) => onItemAction(action.entityType ?? item.entityType, action.entityId ?? item.id, action.message, action.operationId, action.interactionType, ...declaredActionArgs(action));

  const optionCard = (item: (typeof activeSections)[number]['items'][number], archivedRow = false) => {
    const attributes = Object.fromEntries((item.attributes ?? []).map((attribute) => [attribute.label, attribute.value]));
    const metrics = ['Upfront cost', 'Annual savings', 'Payback'].map((label) => ({
      label,
      value: attributes[label] ?? 'Not calculated',
    }));
    const allUncalculated = metrics.every((m) => /^not calculated/i.test(m.value) || m.value === '—');
    const actions = item.actions ?? [];
    const primary = actions.find((action) => action.style === 'PRIMARY') ?? actions[0];
    const overflow = actions.filter((action) => action !== primary);
    const titleLower = item.title.toLowerCase();
    const CardIcon = /wait|monitor/.test(titleLower)
      ? CalendarDays
      : /repair/.test(titleLower)
        ? Wrench
        : /hvac|furnace|heat/.test(titleLower)
          ? Flame
          : /water|plumb/.test(titleLower)
            ? Droplets
            : Home;
    const iconTone = /wait|monitor/.test(titleLower)
      ? 'bg-stone-100 text-stone-600'
      : /repair/.test(titleLower)
        ? 'bg-amber-50 text-amber-700'
        : 'bg-emerald-50 text-emerald-800';
    const rawStatus = item.status?.trim() ?? '';
    const displayStatus = archivedRow
      ? 'Archived'
      : /out of date|failed/i.test(rawStatus)
        ? rawStatus.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())
        : /calculating|queued/i.test(rawStatus)
          ? 'Calculating…'
          : allUncalculated
            ? 'Needs estimate'
            : 'Calculated';
    const statusTone = archivedRow
      ? 'border-stone-200 bg-stone-100 text-stone-600'
      : /out of date|failed/i.test(rawStatus)
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : /calculating|queued/i.test(rawStatus)
          ? 'border-sky-200 bg-sky-50 text-sky-800'
          : allUncalculated
            ? 'border-stone-200 bg-stone-50 text-stone-600'
            : 'border-emerald-200 bg-emerald-50 text-emerald-800';
    const nonRedundantMeta = item.meta.filter((entry) => {
      const normalized = entry.trim().toLowerCase();
      return normalized && !titleLower.includes(normalized.replace(/\s+component$/, ''));
    });

    return (
      <li key={item.id} data-ask-task-id={item.id} className="flex h-full flex-col justify-between rounded-2xl border border-stone-200/85 bg-white p-4 shadow-[0_2px_8px_rgba(15,36,29,0.03)] transition-all hover:border-stone-300 hover:shadow-[0_10px_24px_-12px_rgba(15,36,29,0.1)]">
        <div>
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span aria-hidden="true" className={cn('inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', iconTone)}>
                <CardIcon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold tracking-[-0.01em] text-[#0F241D]">{item.title}</p>
                {nonRedundantMeta.length > 0 && <p className="mt-0.5 truncate text-xs text-stone-500">{nonRedundantMeta.join(' · ')}</p>}
              </div>
            </div>
            <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold', statusTone)}>{displayStatus}</span>
          </div>

          {allUncalculated ? (
            <p className="mt-3 rounded-xl bg-stone-50/80 px-3 py-2 text-xs leading-5 text-stone-500">
              Run an estimate to see upfront cost, annual savings, and payback.
            </p>
          ) : (
            <dl className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-stone-100 bg-stone-50/60 p-2.5">
              {metrics.map((metric) => (
                <div key={metric.label} className="min-w-0">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-stone-400">{metric.label}</dt>
                  <dd className={cn('mt-0.5 truncate text-xs font-semibold tabular-nums', /^not calculated/i.test(metric.value) ? 'font-normal text-stone-400' : 'text-[#0F241D]')}>
                    {/^not calculated/i.test(metric.value) ? '—' : metric.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-stone-100 pt-3">
          {actions.length > 0 ? (
            <>
              {primary && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => run(item, primary)}
                  className="inline-flex min-h-8 items-center gap-1 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-xs font-semibold text-emerald-900 transition-colors hover:border-emerald-800 hover:bg-emerald-900 hover:text-white disabled:opacity-50"
                >
                  {primary.label === 'Calculate' ? 'Calculate estimate' : primary.label}
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              {overflow.length > 0 && (
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button type="button" disabled={disabled} aria-label={`More actions for ${item.title}`} className="inline-flex min-h-8 items-center rounded-xl border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-stone-600 hover:bg-stone-50 disabled:opacity-50">
                      More
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-44">
                    {overflow.map((action) => (
                      <DropdownMenuItem key={action.id} disabled={disabled} onSelect={() => run(item, action)} className="min-h-8 text-xs font-semibold text-stone-700">
                        {action.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          ) : (
            <span className="text-xs text-stone-400">View only</span>
          )}
        </div>
      </li>
    );
  };

  return (
    <section className="w-full overflow-hidden rounded-2xl border border-stone-200/85 bg-white shadow-[0_6px_20px_-10px_rgba(15,36,29,0.08)]" data-home-upgrade-planner="">
      <div className="border-b border-stone-100 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div>
            <h3 className="text-base font-semibold tracking-[-0.015em] text-[#0F241D] sm:text-lg">{block.title}</h3>
            {block.description && <p className="mt-1 max-w-3xl text-xs leading-5 text-stone-500">{block.description}</p>}
          </div>
          <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-stone-600">
            {totalActive} active
          </span>
        </div>

        {activeSections.length > 1 && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter upgrade options by system">
            {activeSections.map((section) => {
              const active = selectedSystemId === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedSystemId(section.id)}
                  className={cn(
                    'min-h-8 rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                    active
                      ? 'border-[#0F241D] bg-[#0F241D] text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-950',
                  )}
                >
                  {section.title} <span className={cn('ml-0.5 tabular-nums', active ? 'text-emerald-200' : 'text-stone-400')}>{section.count}</span>
                </button>
              );
            })}
            <button
              type="button"
              role="tab"
              aria-selected={selectedSystemId === 'all'}
              onClick={() => setSelectedSystemId('all')}
              className={cn(
                'min-h-8 rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                selectedSystemId === 'all'
                  ? 'border-[#0F241D] bg-[#0F241D] text-white'
                  : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-stone-950',
              )}
            >
              All <span className={cn('ml-0.5 tabular-nums', selectedSystemId === 'all' ? 'text-emerald-200' : 'text-stone-400')}>{totalActive}</span>
            </button>
          </div>
        )}
      </div>

      <div className="divide-y divide-stone-100 p-4 sm:p-5">
        {visibleSections.map((section) => (
          <section key={section.id} aria-labelledby={`${section.id}-title`} className="py-2 first:pt-0 last:pb-0">
            {(selectedSystemId === 'all' || activeSections.length === 1) && (
              <div className="mb-3 flex items-center justify-between">
                <h4 id={`${section.id}-title`} className="text-xs font-bold uppercase tracking-[0.12em] text-stone-500">{section.title}</h4>
                <span className="text-xs font-medium text-stone-400">{section.count} {section.count === 1 ? 'option' : 'options'}</span>
              </div>
            )}
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {section.items.map((item) => optionCard(item))}
            </ul>
          </section>
        ))}
      </div>

      {archived && (
        <details className="border-t border-stone-100 bg-stone-50/50">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 py-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 sm:px-5">
            <span>Archived options</span>
            <span className="font-medium text-stone-400">{archived.count} · Show</span>
          </summary>
          <ul className="grid grid-cols-1 gap-3 border-t border-stone-100 bg-white p-4 md:grid-cols-2 sm:p-5">
            {archived.items.map((item) => optionCard(item, true))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function GenericGroupedListBlock({ block, executionId, propertyId, onItemAction, itemActionsDisabled, onFilterClick, onCollectionPage }: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]) {
  const controls = useContext(ResultViewContext);
  const workflowControls = useContext(AskBlockActionContext);
  const [focusedDisclosure, setFocusedDisclosure] = useState<'DETAILS' | 'SNOOZE' | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({});
  if (block.id === 'notification-settings-list') return <NotificationSettingsPanel block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'maintenance-templates-list') return <MaintenanceTemplateCatalogue block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'savings-recurring-setup') return <RecurringCostsGrid block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'savings-opportunity-groups') return <SavingsOpportunityGroupsBlock block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'reserve-planning-controls') return <ReservePlanningControls block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'ownership-cost-missing') return <OwnershipCostMissingGrid block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'ownership-cost-expenses') return <OwnershipCostExpensesBlock block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'ownership-cost-views') return <OwnershipCostViewsBar block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'ownership-cost-notifications') return <OwnershipCostNotificationsBlock block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'home-upgrade-options') return <HomeUpgradePlannerList block={block} disabled={itemActionsDisabled} onItemAction={onItemAction} />;
  if (block.id === 'focused-home-action-guidance') {
    const next = block.sections.find((section) => section.id === 'next-step');
    const why = block.sections.find((section) => section.id === 'why-it-matters')?.items[0];
    const facts = block.sections.find((section) => section.id === 'known-details')?.items ?? [];
    const checklist = block.sections.find((section) => section.id === 'checklist');
    const policyConflicts = block.sections.find((section) => section.id === 'policy-conflicts');
    const evidence = block.sections.find((section) => section.id === 'work-evidence');
    const evidenceRows = evidence?.items.filter((item) => !item.evidenceTarget) ?? [];
    const evidenceTarget = evidence?.items.find((item) => item.evidenceTarget);
    const snoozeAction = block.actions.find((action) => action.interactionType === 'START_WORKFLOW' && /^Snooze reminders?$/i.test(action.label));
    const primaryActions = block.actions.filter((action) => action !== snoozeAction);
    const hasDetails = Boolean(why?.description || facts.length > 0);
    const detailsOpen = focusedDisclosure === 'DETAILS';
    const snoozeOpen = focusedDisclosure === 'SNOOZE';
    const startSnooze = (message: string) => {
      if (!snoozeAction || !workflowControls || workflowControls.disabled) return;
      setFocusedDisclosure(null);
      workflowControls.invoke({ ...snoozeAction, message });
    };
    return (
      <section className="w-full max-w-[900px] overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="p-3.5 sm:p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-teal-700">{block.title}</p>
        <div className="mt-2">
          {next?.items.map((item) => (
            <div key={item.id} className="flex flex-col gap-1">
              <p className="font-semibold text-slate-950">{item.title}</p>
              {item.description && <p className="text-sm leading-5 text-slate-700">{item.description}</p>}
              {item.meta.length > 0 && <p className="text-xs text-slate-500">{item.meta.join(' · ')}</p>}
            </div>
          ))}
        </div>
        {evidence && (evidenceRows.length > 0 || evidenceTarget) && (
          <div className="mt-4 border-t border-slate-100 pt-3" data-work-evidence="">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{evidence.title}</p>
            {evidenceRows.length > 0 ? (
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {evidenceRows.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium text-slate-900">{item.title}</p>
                      {item.meta.length > 0 && <p className="text-xs text-slate-500">{item.meta.join(' · ')}</p>}
                    </div>
                    {item.status && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{item.status}</span>}
                  </li>
                ))}
              </ul>
            ) : null}
            {evidenceTarget && (
              <div className={cn('flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between [&>div]:mt-0', evidenceRows.length > 0 ? 'mt-2' : 'mt-1')}>
                <p className="text-xs leading-5 text-slate-600">{evidenceRows.length > 0 ? evidenceTarget.description : 'No evidence is attached yet.'}</p>
                {(evidenceTarget.actions?.length ?? 0) > 0 && <ItemActionRow item={evidenceTarget} disabled={itemActionsDisabled} onItemAction={onItemAction} />}
              </div>
            )}
          </div>
        )}
        {detailsOpen && hasDetails && (
          <div id={`${block.id}-details`} className="mt-4 border-t border-slate-100 pt-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Details</p>
              {why?.description && (
                <div className="mt-3 rounded-xl bg-slate-50 px-3 py-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Planning rationale</p>
                  <p className="mt-1 text-sm leading-5 text-slate-700">{why.description}</p>
                </div>
              )}
            </div>
            {facts.length > 0 && (
              <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[32rem] border-collapse text-left text-sm" aria-label="Planning details">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <tr><th scope="col" className="px-3 py-2.5">Category</th><th scope="col" className="px-3 py-2.5">Detail</th><th scope="col" className="px-3 py-2.5">Value</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {facts.map((fact) => (
                      <tr key={fact.id}>
                        <td className="px-3 py-2.5 text-slate-500">{fact.meta[0] ?? 'Home details'}</td>
                        <th scope="row" className="px-3 py-2.5 font-medium text-slate-700">{fact.title}</th>
                        <td className="px-3 py-2.5 font-medium text-slate-900">{fact.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {checklist && checklist.items.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{checklist.title}</p>
            <div className="mt-2 overflow-hidden rounded-xl border border-slate-200">
              <table className="block w-full text-left text-sm md:table" aria-label={checklist.title}>
                <thead className="hidden bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 md:table-header-group">
                  <tr><th className="px-3 py-2.5">System</th><th className="px-3 py-2.5">Current condition</th><th className="px-3 py-2.5">Recommended action</th><th className="px-3 py-2.5">Priority</th></tr>
                </thead>
                <tbody className="block divide-y divide-slate-200 bg-white md:table-row-group">
                  {checklist.items.map((item) => (
                    <tr key={item.id} className="block p-3 md:table-row md:p-0">
                      <th scope="row" className="block font-semibold text-slate-950 md:table-cell md:w-[16%] md:px-3 md:py-3 md:align-top">{item.title}</th>
                      <td className="mt-2 block leading-5 text-slate-600 md:mt-0 md:table-cell md:w-[28%] md:px-3 md:py-3 md:align-top"><span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-slate-400 md:hidden">Current condition</span>{item.condition ?? 'Not recorded'}</td>
                      <td className="mt-2 block leading-5 text-slate-700 md:mt-0 md:table-cell md:px-3 md:py-3 md:align-top"><span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-slate-400 md:hidden">Recommended action</span>{item.description}</td>
                      <td className="mt-2 block md:mt-0 md:table-cell md:w-[8.5rem] md:px-3 md:py-3 md:align-top">{item.meta[0] && <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">{item.meta[0]}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {/* FRD v1.171: each conflicting policy fact is resolved here through the existing confirmation-gated
            DOCUMENT_PROMOTION_CONFIRM. Without this branch the section would be silently dropped, exactly as the
            checklist section would be by this fixed-id renderer. */}
        {policyConflicts && policyConflicts.items.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{policyConflicts.title}</p>
            <ul className="mt-2 space-y-2">
              {policyConflicts.items.map((item) => (
                <li key={item.id} className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-slate-950">{item.title}</p>
                    {item.meta.length > 0 && <span className="shrink-0 text-xs text-slate-500">{item.meta[0]}</span>}
                  </div>
                  {item.description && <p className="mt-1 text-sm leading-5 text-slate-700">{item.description}</p>}
                  {item.actions && item.actions.length > 0 && (
                    <ItemActionRow item={item} disabled={itemActionsDisabled} onItemAction={onItemAction} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        </div>
        {(primaryActions.length > 0 || snoozeAction || hasDetails) && <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/50 px-3.5 py-2.5 sm:px-4">
          {primaryActions.map((action) => <ActionLink key={action.id} action={action} />)}
          {snoozeAction && <button type="button" disabled={!workflowControls || workflowControls.disabled} aria-expanded={snoozeOpen} aria-controls={`${block.id}-snooze`} onClick={() => setFocusedDisclosure(snoozeOpen ? null : 'SNOOZE')} className="inline-flex min-h-10 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50">{snoozeAction.label}</button>}
          {hasDetails && <button type="button" aria-expanded={detailsOpen} aria-controls={`${block.id}-details`} onClick={() => setFocusedDisclosure(detailsOpen ? null : 'DETAILS')} className="inline-flex min-h-10 items-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50">{detailsOpen ? 'Hide details' : 'View details'}</button>}
        </div>}
        {snoozeOpen && snoozeAction && <div id={`${block.id}-snooze`} className="border-t border-teal-100 bg-teal-50/40 p-4">
          <p className="text-sm font-semibold text-slate-900">When should Cozy remind you?</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">You will review the date before the reminder is changed.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={workflowControls?.disabled} onClick={() => startSnooze('Snooze this work item until tomorrow.')} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50">Tomorrow</button>
            <button type="button" disabled={workflowControls?.disabled} onClick={() => startSnooze('Snooze this work item for one week.')} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50">One week</button>
            <button type="button" disabled={workflowControls?.disabled} onClick={() => startSnooze('Snooze this work item for two weeks.')} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50">Two weeks</button>
            <button type="button" disabled={workflowControls?.disabled} onClick={() => startSnooze('Snooze this work item until next month.')} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50">One month</button>
          </div>
        </div>}
      </section>
    );
  }
  const preference = controls?.view.groupedListModes[block.id] ?? 'AUTO';
  const dense = block.listDensity === 'DENSE';
  const isPickerList = block.id === 'room-selection' || block.id === 'warranty-selection' || block.id === 'policy-selection' || block.id === 'inventory-entity-selection' || block.id === 'diy-project-selection' || block.id === 'home-habit-selection' || block.id === 'work-request-selection' || block.id === 'provider-search-results' || block.id === 'booking-results' || block.id === 'home-setup-checklist';
  // Coverage gaps and entity pickers are focused selection lists, not alternate-view
  // workspaces. A stable compact layout keeps choices scannable and avoids asking
  // homeowners to toggle Auto / List / Cards on a simple picker.
  const decision = dense || block.id === 'ownership-cost-missing' || isPickerList
    ? { mode: 'COMPACT_LIST' as const, offersChoice: false }
    : resolveGroupedListView(block, preference);
  const presentation = decision.mode;
  const setPreference = (mode: GroupedListPresentationPreference) => controls?.change((view) => ({
    ...view, groupedListModes: { ...view.groupedListModes, [block.id]: mode },
  }));
  const isDriversBlock = block.id === 'sell-hold-rent-drivers' || block.id === 'break-even-drivers';
  const isOwnershipCostList = block.id.startsWith('ownership-cost-');
  const isServicePriceRadarList = block.id === 'service-price-radar-checks';
  const isCoverageGroupsList = block.id === 'coverage-groups' || block.id === 'coverage-comparison-options';
  const isPlantCareList = block.id === 'plant-care-items';
  const isFramedDecisionList = isDriversBlock || isOwnershipCostList || isServicePriceRadarList || isCoverageGroupsList || isPlantCareList;
  const ownershipCostBadge = OWNERSHIP_COST_BADGE_BY_ID[block.id];
  // A list whose producer gave it no heading, description, filters or layout choice has no header to draw (UI review 2026-11-21, slice 4): the answer above already says what it is.
  const suppressSimplePickerHeader = isPickerList && !block.description && block.filters.length === 0 && block.sections.length === 1;
  const hasListHeader = !suppressSimplePickerHeader && Boolean(block.title.trim() || block.description || block.filters.length > 0 || (decision.offersChoice && controls) || isFramedDecisionList || block.id === 'home-work-items');
  // A single section whose heading is empty or only repeats the list's heading adds a second heading and a second count: it stays for assistive technology and is not drawn.
  const redundantSectionHeader = (sectionTitle: string) => suppressSimplePickerHeader || (block.sections.length === 1 && (!sectionTitle.trim() || sectionTitle.trim().toLowerCase() === block.title.trim().toLowerCase()));
  return (
    <section
      data-ownership-cost-list={isOwnershipCostList ? block.id : undefined}
      data-service-price-radar-checks={isServicePriceRadarList ? '' : undefined}
      data-coverage-groups-list={isCoverageGroupsList ? block.id : undefined}
      data-plant-care-list={isPlantCareList ? block.id : undefined}
      className={cn(
        isFramedDecisionList ? 'w-full rounded-2xl border border-stone-200/90 bg-white shadow-[0_2px_8px_rgba(28,25,23,0.04)]' : 'overflow-hidden rounded-2xl border border-stone-200/80 bg-white shadow-[0_1px_4px_rgba(28,25,23,0.03)]',
        block.id === 'home-work-items' && 'w-full',
      )}
      data-grouped-list-presentation={presentation.toLowerCase()}
      data-list-density={dense ? 'dense' : undefined}
    >
      {hasListHeader && <div
        className={cn(
          'border-b border-slate-100',
          block.id === 'home-work-items' && 'sr-only',
          isFramedDecisionList && 'rounded-t-2xl bg-gradient-to-r from-slate-50/90 via-white to-teal-50/30 px-4 py-2.5 sm:px-5',
          !isFramedDecisionList && (dense ? 'px-3 py-2.5' : 'px-4 py-3'),
        )}
      >
        <div className="flex items-baseline gap-2">
          {block.title.trim() ? <h3 className={cn('text-slate-950', isFramedDecisionList ? 'text-sm font-bold tracking-tight sm:text-base' : 'font-semibold')}>{block.title}</h3> : null}
          {isDriversBlock && <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700">Key Drivers</span>}
          {isServicePriceRadarList && <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700">Benchmark Comparison</span>}
          {isCoverageGroupsList && (
            <span className="text-[10px] font-bold uppercase tracking-wider text-teal-700">
              {block.id === 'coverage-groups' ? 'Item-Level Protection' : 'Policy Options'}
            </span>
          )}
          {isPlantCareList && (
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
              Forecast &amp; Cadence
            </span>
          )}
          {ownershipCostBadge && (
            <span className={cn('text-[10px] font-bold uppercase tracking-wider', block.id === 'ownership-cost-missing' ? 'text-amber-700' : 'text-teal-700')}>
              {ownershipCostBadge}
            </span>
          )}
        </div>
        {block.description && <p className="mt-1 text-xs text-slate-500">{block.description}</p>}
        {block.filters.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter">
            {block.filters.map((filter) => (
              <button
                key={filter.id}
                type="button"
                aria-pressed={filter.active}
                disabled={itemActionsDisabled || filter.active}
                onClick={() => onFilterClick(filter.message)}
                className={cn(
                  'min-h-8 rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:cursor-default',
                  filter.active ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50',
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        )}
      </div>}
      <div className="divide-y divide-slate-100">
        {block.sections.map((section) => {
          const declaredVisibleCount = section.initialVisibleCount;
          const canExpand = Boolean(declaredVisibleCount && declaredVisibleCount < section.items.length);
          const expanded = Boolean(expandedSections[section.id]);
          const visibleItems = canExpand && !expanded ? section.items.slice(0, declaredVisibleCount) : section.items;
          const hiddenItemCount = canExpand ? section.items.length - declaredVisibleCount! : 0;
          const listId = `${block.id}-${section.id}-items`;
          const isConfirmedGapSection = block.id === 'coverage-groups' && (/no.?coverage|expired|confirmed/i.test(section.id) || /no coverage|expired/i.test(section.title));
          const isUnclearOrExpiringSection = block.id === 'coverage-groups' && (/unclear|expir/i.test(section.id) || /unclear|expiring/i.test(section.title));
          const isEvidenceMissingSection = block.id === 'coverage-groups' && (/evidence/i.test(section.id) || /evidence/i.test(section.title));
          const isPlantCareNowSection = isPlantCareList && section.id === 'plant-care-now';
          const isPlantCareSoonSection = isPlantCareList && section.id === 'plant-care-soon';
          const isPlantCareRoutineSection = isPlantCareList && (section.id === 'plant-care-routine' || section.id === 'plant-care-garden');
          return (
          <div key={section.id} className={isFramedDecisionList ? 'px-4 py-3 sm:px-5' : dense ? 'px-3 py-2.5' : 'px-4 py-3'}>
            <div className={cn('flex items-center justify-between', (isFramedDecisionList && !isCoverageGroupsList && !isPlantCareList) || redundantSectionHeader(section.title) ? 'sr-only' : isCoverageGroupsList || isPlantCareList ? 'mb-2.5' : dense ? 'mb-1.5' : 'mb-2')}>
              <div className="flex items-center gap-2">
                {(block.id === 'coverage-groups' || isPlantCareList) && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      isConfirmedGapSection || isPlantCareNowSection
                        ? 'bg-rose-500'
                        : isUnclearOrExpiringSection || isPlantCareSoonSection
                          ? 'bg-amber-500'
                          : isEvidenceMissingSection
                            ? 'bg-sky-500'
                            : isPlantCareRoutineSection
                              ? 'bg-emerald-500'
                              : 'bg-teal-500',
                    )}
                  />
                )}
                <div>
                  <h4 className={cn('font-semibold text-slate-800', isCoverageGroupsList || isPlantCareList ? 'text-xs font-bold uppercase tracking-wider text-slate-700' : 'text-sm')}>{section.title.trim() ? section.title : 'Matching records'}</h4>
                  {section.caption && <p className="mt-0.5 text-xs text-slate-500">{section.caption}</p>}
                </div>
              </div>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                  isConfirmedGapSection || isPlantCareNowSection
                    ? 'border border-rose-200 bg-rose-50 text-rose-800'
                    : isUnclearOrExpiringSection || isPlantCareSoonSection
                      ? 'border border-amber-200 bg-amber-50 text-amber-800'
                      : isEvidenceMissingSection
                        ? 'border border-sky-200 bg-sky-50 text-sky-800'
                        : isPlantCareRoutineSection
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'bg-slate-100 text-slate-600',
                )}
              >
                {section.count}
              </span>
            </div>
            {section.items.length === 0 ? <AskCollectionState kind="EMPTY" title={section.title} action={block.sections.length === 1 && block.actions[0] ? <ActionLink action={block.actions[0]} /> : undefined} /> : (() => {
              const isCompactBentoSection = !dense
                && block.id !== 'project-detail-records'
                && block.id !== 'coverage-groups'
                && block.id !== 'insurance-policies-list'
                && block.id !== 'ownership-cost-missing'
                && block.id !== 'repair-replace-selection'
                && block.id !== 'provider-search-results'
                && !isPickerList
                && !isPlantCareList
                && !isServicePriceRadarList
                && !isOwnershipCostList
                && visibleItems.length > 0
                && visibleItems.every((entry) => !entry.description && (entry.actions?.length ?? 0) === 0 && (entry.meta?.length ?? 0) <= 2 && entry.title.length <= 48);
              return (
              <AskCollection id={listId} className={cn(
                (block.id === 'project-detail-records' || isCompactBentoSection) && 'grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3',
                (block.id === 'coverage-groups' || block.id === 'insurance-policies-list') && 'grid grid-cols-1 gap-3 sm:grid-cols-2',
                (block.id === 'ownership-cost-missing' || block.id === 'repair-replace-selection' || isPickerList) && 'grid grid-cols-1 gap-2 sm:grid-cols-2',
                block.id !== 'project-detail-records' && !isCompactBentoSection && block.id !== 'coverage-groups' && block.id !== 'insurance-policies-list' && block.id !== 'ownership-cost-missing' && block.id !== 'repair-replace-selection' && !isPickerList && (dense ? 'divide-y divide-slate-100' : presentation === 'COMPACT_LIST' ? 'space-y-1' : 'space-y-2'),
              )} data-project-record-grid={block.id === 'project-detail-records' ? '' : undefined} data-coverage-groups-grid={block.id === 'coverage-groups' ? '' : undefined} data-plant-care-grid={isPlantCareList ? '' : undefined}>
                {visibleItems.map((sourceItem) => {
                  const item = block.id === 'maintenance-groups' ? formatLegacyAskMaintenanceItem(sourceItem) : sourceItem;
                  const selected = controls?.view.selectedTaskId === item.id;
                  const detailKey = `${section.id}:${item.id}`;
                  const itemDetailsExpanded = Boolean(expandedItems[detailKey]);
                  const hasInlineDetails = INLINE_DETAIL_BLOCK_IDS.has(block.id) && Boolean(item.detail);
                  const projectActions = block.id === 'project-detail-records' ? (item.actions ?? []) : [];
                  const dominantProjectAction = projectActions.find((action) => action.style === 'PRIMARY') ?? projectActions[0];
                  const overflowProjectActions = projectActions.filter((action) => action !== dominantProjectAction);
                  const denseActions = dense ? (item.actions ?? []) : [];
                  const dominantDenseAction = denseActions.find((action) => action.style === 'PRIMARY') ?? denseActions[0];
                  const inlineDenseActions = denseActions.length <= 2 ? denseActions : dominantDenseAction ? [dominantDenseAction] : [];
                  const overflowDenseActions = denseActions.length <= 2 ? [] : denseActions.filter((action) => action !== dominantDenseAction);
                  const statusLabel = item.status ? formatStatusLabel(item.status) : undefined;
                  const visibleStatus = statusLabel?.trim().toLowerCase() === section.title.trim().toLowerCase() ? null : statusLabel;
                  const homeWorkItemList = block.id === 'home-work-items';
                  const overdueWorkItem = homeWorkItemList && item.tone === 'CRITICAL';
                  const sellHoldRentDriversList = block.id === 'sell-hold-rent-drivers' || block.id === 'break-even-drivers';
                  const impactMatch = visibleStatus ? /^(high|medium|low)\s+impact$/i.exec(visibleStatus.trim()) : null;
                  const impactLevel = impactMatch ? impactMatch[1].toUpperCase() as 'HIGH' | 'MEDIUM' | 'LOW' : null;
                  const quoteMeta = isServicePriceRadarList ? item.meta.find((m) => /^Quote\s+\$/i.test(m)) : null;
                  const expectedMeta = isServicePriceRadarList ? item.meta.find((m) => /^Expected\s+/i.test(m)) : null;
                  const isCoverageGapItem = block.id === 'coverage-groups';
                  const isConfirmedGapItem = isCoverageGapItem && (item.status === 'NO_COVERAGE' || item.status === 'EXPIRED');
                  const isUnclearGapItem = isCoverageGapItem && (item.status === 'COVERAGE_UNCLEAR' || item.status === 'EXPIRING_SOON');
                  const isEvidenceGapItem = isCoverageGapItem && item.status === 'EVIDENCE_MISSING';
                  const isPlantCareNowItem = isPlantCareList && item.status === 'NOW';
                  const isPlantCareSoonItem = isPlantCareList && item.status === 'SOON';
                  const isPlantCareRoutineItem = isPlantCareList && (item.status === 'ROUTINE' || item.status === 'SEASONAL');
                  const coverageLocationMeta = (isCoverageGapItem || isPlantCareList) && item.meta[0]
                    ? (/^hvac$/i.test(item.meta[0].trim())
                      ? 'HVAC'
                      : /^[a-z][a-z0-9_ ]*$/.test(item.meta[0].trim())
                        ? item.meta[0].trim().replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
                        : item.meta[0].trim())
                    : null;
                  const coverageExposureMeta = isCoverageGapItem ? item.meta.find((m) => /exposure|replacement value/i.test(m)) : null;
                  const coverageOtherMeta = (isCoverageGapItem || isPlantCareList)
                    ? item.meta.slice(1).filter((m) => m !== coverageExposureMeta)
                    : [];
                  const coverageStatusText = item.status ? item.status.replace(/_/g, ' ') : null;
                  const coverageStatusDuplicatesSection = Boolean(
                    coverageStatusText &&
                    (coverageStatusText.trim().toLowerCase() === section.title.trim().toLowerCase()
                      || section.title.trim().toLowerCase().includes(coverageStatusText.trim().toLowerCase())),
                  );
                  if (isCoverageGapItem) {
                    const coverageItemActions = item.actions ?? [];
                    return (
                      <li
                        key={item.id}
                        data-ask-task-id={item.id}
                        tabIndex={-1}
                        className={cn(
                          'flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 outline-offset-2 transition-colors',
                          selected
                            ? 'border-teal-600 bg-teal-50'
                            : isConfirmedGapItem
                              ? 'border-rose-200/85 border-l-4 border-l-rose-500 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-rose-300/90'
                              : isUnclearGapItem
                                ? 'border-amber-200/85 border-l-4 border-l-amber-500 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-amber-300/90'
                                : isEvidenceGapItem
                                  ? 'border-slate-200/90 border-l-4 border-l-sky-500 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300/90'
                                  : 'border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300',
                        )}
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              {item.href ? (
                                <AskContextLink className="text-sm font-semibold text-slate-950 hover:text-teal-700" href={item.href}>
                                  {item.title}
                                </AskContextLink>
                              ) : (
                                <p className="text-sm font-semibold text-slate-950">{item.title}</p>
                              )}
                              {coverageLocationMeta && (
                                <span aria-hidden="true" className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                  {coverageLocationMeta}
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              {coverageExposureMeta && (
                                <span
                                  className={cn(
                                    'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tabular-nums',
                                    isConfirmedGapItem
                                      ? 'border-rose-200/80 bg-rose-50/80 text-rose-900'
                                      : 'border-slate-200/90 bg-slate-50 text-slate-800',
                                  )}
                                >
                                  {coverageExposureMeta}
                                </span>
                              )}
                              {coverageStatusText && !coverageStatusDuplicatesSection && (
                                <span
                                  className={cn(
                                    'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                                    isConfirmedGapItem
                                      ? 'border border-rose-200 bg-rose-50 text-rose-800'
                                      : isUnclearGapItem
                                        ? 'border border-amber-200 bg-amber-50 text-amber-800'
                                        : isEvidenceGapItem
                                          ? 'border border-sky-200 bg-sky-50 text-sky-800'
                                          : 'border border-slate-200 bg-slate-50 text-slate-600',
                                  )}
                                >
                                  {coverageStatusText}
                                </span>
                              )}
                            </div>
                          </div>

                          {item.description && (
                            <p className="text-xs leading-5 text-slate-600">{item.description}</p>
                          )}

                          {item.meta.length > 0 && (
                            <p className="sr-only">{item.meta.join(' · ')}</p>
                          )}
                        </div>

                        {(coverageOtherMeta.length > 0 || coverageItemActions.length > 0 || (isEvidenceGapItem && item.entityType === 'INVENTORY_ITEM' && item.actions !== undefined)) ? (
                          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                            <div
                              aria-hidden="true"
                              className={cn('flex min-w-0 flex-wrap items-center gap-1.5', isConfirmedGapItem && 'sm:flex-nowrap')}
                              data-coverage-item-meta=""
                            >
                              {coverageOtherMeta.map((metaItem) => (
                                <span
                                  key={metaItem}
                                  className={cn(
                                    'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium',
                                    /no linked policy/i.test(metaItem)
                                      ? 'border-rose-200/70 bg-rose-50/50 text-rose-800'
                                      : /^expires|^expired/i.test(metaItem)
                                        ? 'border-amber-200/80 bg-amber-50/60 text-amber-900'
                                        : 'border-slate-200/80 bg-slate-50/70 text-slate-600',
                                  )}
                                >
                                  {metaItem}
                                </span>
                              ))}
                            </div>

                            {(coverageItemActions.length > 0 || (isEvidenceGapItem && item.entityType === 'INVENTORY_ITEM' && item.actions !== undefined)) && (
                              <div className="flex flex-wrap items-center gap-1.5" data-coverage-item-actions={isEvidenceGapItem ? '' : undefined}>
                                {coverageItemActions.map((itemAction) => {
                                  const parsed = splitActionEffect(itemAction.label);
                                  const isPrimary = itemAction.style === 'PRIMARY';
                                  return (
                                    <button
                                      key={itemAction.id}
                                      type="button"
                                      disabled={itemActionsDisabled}
                                      title={parsed.effect ?? undefined}
                                      onClick={() => onItemAction(item.entityType, item.id, itemAction.message, itemAction.operationId, itemAction.interactionType, ...declaredActionArgs(itemAction))}
                                      className={cn(
                                        'inline-flex min-h-8 items-center whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50',
                                        isPrimary
                                          ? 'border border-teal-200 bg-teal-50/80 text-teal-900 hover:border-teal-700 hover:bg-teal-700 hover:text-white'
                                          : 'border border-slate-200/90 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950',
                                      )}
                                    >
                                      {parsed.text}
                                      {parsed.effect && <span className="sr-only"> · {parsed.effect}</span>}
                                    </button>
                                  );
                                })}
                                {isEvidenceGapItem && item.entityType === 'INVENTORY_ITEM' && item.actions !== undefined && (
                                  <AttachEvidenceControl
                                    event={{ entityType: item.entityType, id: item.id, title: item.title }}
                                    propertyId={propertyId}
                                    disabled={itemActionsDisabled}
                                    label="Add evidence"
                                    className="mt-0"
                                    onAttached={(documentId) => onItemAction(item.entityType, item.id, EVIDENCE_ATTACH_MESSAGES.INVENTORY_ITEM, 'CAPTURE_EVIDENCE_CONFIRM', 'MUTATE_RECORD', documentId)}
                                  />
                                )}
                              </div>
                            )}
                          </div>
                        ) : (
                          item.meta.length > 0 && (
                            <div
                              aria-hidden="true"
                              className={cn('hidden', isConfirmedGapItem && 'sm:flex-nowrap')}
                              data-coverage-item-meta=""
                            />
                          )
                        )}
                      </li>
                    );
                  }
                  const hasGenericActions = !dense && block.id !== 'project-detail-records' && !isEvidenceGapItem && Boolean(item.actions && item.actions.length > 0);
                  const isCompactInlineRow = !dense
                    && !item.description
                    && !hasInlineDetails
                    && !isCoverageGapItem
                    && !isPlantCareList
                    && !isServicePriceRadarList
                    && !isOwnershipCostList
                    && block.id !== 'project-detail-records';
                  const isClickableBentoPicker = (block.id === 'repair-replace-selection' || isPickerList) && (item.actions?.length ?? 0) === 1;
                  if (isClickableBentoPicker) {
                    const pickerAction = item.actions![0];
                    const visibleMeta = item.meta.filter((entry) => entry.trim().toLowerCase() !== item.title.trim().toLowerCase());
                    const hint = `${item.title} ${visibleMeta.join(' ')}`.toLowerCase();
                    const PickerIcon = /hvac|furnace|ac|air|heat/.test(hint)
                      ? Flame
                      : /plumb|water|pipe|boiler/.test(hint)
                        ? Droplets
                        : /roof|exterior|siding|gutter|room|bed|kitchen|basement|laundry|office|nursery/.test(hint)
                          ? Home
                          : /safety|smoke|detector|alarm|security/.test(hint)
                            ? ShieldCheck
                            : Package;
                    const iconTone = /hvac|furnace|heat/.test(hint)
                      ? 'bg-amber-50 text-amber-700'
                      : /plumb|water/.test(hint)
                        ? 'bg-sky-50 text-sky-700'
                        : /safety|smoke|detector/.test(hint)
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-emerald-50 text-emerald-800';
                    const rawStatus = item.status?.trim() ?? '';
                    const hideStatus = !rawStatus || /^unknown$/i.test(rawStatus);
                    const statusLabelClean = rawStatus.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
                    const statusTone = /^good|new|excellent$/i.test(rawStatus)
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : /^fair|aging|watch$/i.test(rawStatus)
                        ? 'border-amber-200 bg-amber-50 text-amber-900'
                        : /^poor|critical|replace$/i.test(rawStatus)
                          ? 'border-rose-200 bg-rose-50 text-rose-800'
                          : 'border-stone-200 bg-stone-50 text-stone-600';
                    return (
                      <li key={item.id} data-ask-task-id={item.id} tabIndex={-1} className="h-full">
                        <button
                          type="button"
                          disabled={itemActionsDisabled}
                          onClick={() => onItemAction(pickerAction.entityType ?? item.entityType, pickerAction.entityId ?? item.id, pickerAction.message, pickerAction.operationId, pickerAction.interactionType, ...declaredActionArgs(pickerAction))}
                          className={cn(
                            'group flex h-full w-full items-center justify-between gap-3 rounded-2xl border p-3.5 text-left transition-all duration-150 disabled:opacity-50',
                            selected
                              ? 'border-emerald-700 bg-emerald-50/40'
                              : 'border-stone-200/85 bg-white shadow-[0_2px_8px_rgba(15,36,29,0.03)] hover:-translate-y-0.5 hover:border-teal-400/80 hover:shadow-[0_10px_24px_-12px_rgba(15,36,29,0.12)]',
                          )}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span aria-hidden="true" className={cn('inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', iconTone)}>
                              <PickerIcon className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold tracking-[-0.01em] text-[#0F241D] group-hover:text-teal-800">{item.title}</p>
                              {(visibleMeta.length > 0 || item.description) && (
                                <p className="mt-0.5 truncate text-xs text-stone-500">{[...visibleMeta, item.description].filter(Boolean).join(' · ')}</p>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {!hideStatus && (
                              <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-semibold', statusTone)}>{statusLabelClean}</span>
                            )}
                            <ChevronRight className="h-4 w-4 text-stone-300 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-700" aria-hidden="true" />
                          </div>
                        </button>
                      </li>
                    );
                  }
                  return <li key={item.id} data-ask-task-id={item.id} tabIndex={-1} className={cn('border outline-offset-2', dense ? 'border-b-0 border-r-0 border-t-0 px-2 py-2' : 'rounded-2xl', dense && (overdueWorkItem ? 'border-l-4 border-l-rose-400 bg-rose-50/70' : sellHoldRentDriversList && impactLevel === 'HIGH' ? 'border-l-4 border-l-amber-400 bg-amber-50/30 py-2.5' : sellHoldRentDriversList ? 'border-l-4 border-l-teal-500/60 py-2.5' : 'border-l-0'), !dense && (presentation === 'COMPACT_LIST' ? 'px-3 py-2' : isCompactInlineRow ? 'px-3.5 py-2.5' : isCoverageGapItem || isPlantCareList ? 'px-3.5 py-2.5' : isOwnershipCostList || isServicePriceRadarList ? 'px-3 py-2.5' : 'p-4'), selected ? 'border-teal-600 bg-teal-50' : !dense && (isConfirmedGapItem || isPlantCareNowItem ? 'border-rose-200/85 border-l-4 border-l-rose-500 bg-gradient-to-br from-rose-50/35 via-white to-white shadow-2xs' : isUnclearGapItem || isPlantCareSoonItem ? 'border-amber-200/85 border-l-4 border-l-amber-500 bg-gradient-to-br from-amber-50/35 via-white to-white shadow-2xs' : isPlantCareRoutineItem ? 'border-emerald-200/85 border-l-4 border-l-emerald-500 bg-gradient-to-br from-emerald-50/30 via-white to-white shadow-2xs' : isEvidenceGapItem ? 'border-slate-200/90 border-l-4 border-l-sky-500 bg-slate-50/50' : presentation === 'COMPACT_LIST' && block.id !== 'ownership-cost-missing' ? 'border-transparent bg-white' : isCompactInlineRow ? 'border-stone-200/85 bg-white shadow-[0_2px_8px_rgba(15,36,29,0.03)] hover:border-stone-300' : isOwnershipCostList || isServicePriceRadarList || isCoverageGroupsList || isPlantCareList ? 'border-stone-200/85 bg-white shadow-[0_2px_8px_rgba(15,36,29,0.03)]' : 'border-stone-200/85 bg-white shadow-[0_2px_8px_rgba(15,36,29,0.03)]'))}>
                    {dense ? <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3" data-dense-row-content="">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2" data-dense-primary-line="">
                          {item.href ? <AskContextLink className="font-medium text-slate-950 hover:text-teal-700" href={item.href}>{item.title}</AskContextLink> : <p className={cn('font-medium text-slate-950', sellHoldRentDriversList && 'font-semibold')}>{item.title}</p>}
                          {item.description && <p className="text-xs leading-5 text-slate-600">{item.description}</p>}
                        </div>
                        {item.meta.length > 0 && <p className="mt-0.5 truncate text-xs text-slate-500" title={item.meta.join(' · ')}>{item.meta.join(' · ')}</p>}
                      </div>
                      {(visibleStatus || overdueWorkItem || inlineDenseActions.length > 0) && <div className={cn('flex shrink-0 items-center gap-1.5', homeWorkItemList && 'w-full flex-wrap sm:w-auto sm:flex-nowrap sm:justify-end')}>
                        {overdueWorkItem && <span className="rounded-full bg-rose-100 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-rose-700">Overdue</span>}
                        {impactLevel && (
                          <span aria-hidden="true" className="inline-flex items-end gap-0.5 px-1">
                            <span className={cn('h-2 w-1 rounded-xs', impactLevel === 'HIGH' ? 'bg-amber-500' : impactLevel === 'MEDIUM' ? 'bg-teal-500' : 'bg-slate-400')} />
                            <span className={cn('h-3 w-1 rounded-xs', impactLevel === 'HIGH' ? 'bg-amber-500' : impactLevel === 'MEDIUM' ? 'bg-teal-500' : 'bg-slate-200')} />
                            <span className={cn('h-4 w-1 rounded-xs', impactLevel === 'HIGH' ? 'bg-amber-500' : 'bg-slate-200')} />
                          </span>
                        )}
                        {visibleStatus && <span data-item-status={visibleStatus.toLowerCase()} className={cn('rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-wide', impactLevel === 'HIGH' ? 'border border-amber-200 bg-amber-100/80 text-amber-900' : impactLevel === 'MEDIUM' ? 'border border-teal-200 bg-teal-50 text-teal-800' : impactLevel === 'LOW' ? 'border border-slate-200 bg-slate-100 text-slate-600' : 'bg-white text-slate-500')}>{visibleStatus}</span>}
                        {inlineDenseActions.length > 0 && <div className={cn('flex items-center gap-1.5', homeWorkItemList && 'mt-1 basis-full border-t border-slate-100 pt-2 sm:mt-0 sm:basis-auto sm:border-t-0 sm:pt-0')} data-home-work-item-actions={homeWorkItemList ? '' : undefined}>
                          {inlineDenseActions.map((itemAction) => <button key={itemAction.id} type="button" disabled={itemActionsDisabled} onClick={() => onItemAction(item.entityType, item.id, itemAction.message, itemAction.operationId, itemAction.interactionType, ...declaredActionArgs(itemAction))} className={cn('min-h-8 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50', itemAction.style === 'PRIMARY' ? 'bg-teal-700 text-white hover:bg-teal-800' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>{itemAction.label}</button>)}
                          {overflowDenseActions.length > 0 && <details className="relative">
                            <summary className="flex min-h-8 cursor-pointer list-none items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">More</summary>
                            <div className="absolute right-0 z-10 mt-1 min-w-36 space-y-1 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
                              {overflowDenseActions.map((itemAction) => <button key={itemAction.id} type="button" disabled={itemActionsDisabled} onClick={() => onItemAction(item.entityType, item.id, itemAction.message, itemAction.operationId, itemAction.interactionType, ...declaredActionArgs(itemAction))} className="block min-h-8 w-full rounded-md px-2.5 py-1 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{itemAction.label}</button>)}
                            </div>
                          </details>}
                        </div>}
                      </div>}
                    </div> : block.id === 'provider-search-results' ? (() => {
                      const initials = item.title.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || 'P';
                      const ratingMeta = item.meta.find((m) => m.includes('★'));
                      const otherMeta = item.meta.filter((m) => m !== ratingMeta);
                      return <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-900/10 text-xs font-bold tracking-wide text-emerald-900">{initials}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.href ? <AskContextLink className="truncate text-sm font-semibold text-stone-950 hover:text-teal-800" href={item.href}>{item.title}</AskContextLink> : <p className="truncate text-sm font-semibold text-stone-950">{item.title}</p>}
                              {ratingMeta && <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200/70">{ratingMeta}</span>}
                            </div>
                            {otherMeta.length > 0 && <p className="mt-0.5 truncate text-xs text-stone-500">{otherMeta.join(' · ')}</p>}
                          </div>
                        </div>
                        {item.href && (
                          <AskContextLink href={item.href} className="inline-flex shrink-0 items-center rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 shadow-[0_1px_2px_rgba(28,25,23,0.04)] transition hover:border-teal-300 hover:bg-teal-50/60">
                            View &amp; book →
                          </AskContextLink>
                        )}
                      </div>;
                    })() : isCompactInlineRow ? (() => {
                      const visibleMeta = item.meta.filter((entry) => entry.trim().toLowerCase() !== item.title.trim().toLowerCase());
                      const metaText = visibleMeta.join(' · ');
                      const isMissingValue = /^(?:no amount|not recorded|missing|none|not entered|unavailable)$/i.test(metaText.trim());
                      const hasCurrency = /\$\d/.test(metaText);
                      if (isCompactBentoSection) {
                        return <div className="flex h-full flex-col justify-between gap-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', isMissingValue ? 'bg-stone-300' : hasCurrency ? 'bg-emerald-500' : 'bg-teal-600')} />
                              {item.href ? <AskContextLink className="truncate text-sm font-semibold tracking-[-0.01em] text-[#0F241D] hover:text-teal-800" href={item.href}>{item.title}</AskContextLink> : <p className="truncate text-sm font-semibold tracking-[-0.01em] text-[#0F241D]">{item.title}</p>}
                            </div>
                            {item.status && <span className={cn('shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold', item.tone === 'CAUTION' ? 'border-amber-200 bg-amber-50 text-amber-800' : item.tone === 'POSITIVE' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-stone-200 bg-stone-50 text-stone-600')}>{item.status.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span>}
                          </div>
                          {metaText && (
                            <p className={cn('pl-4 text-xs tabular-nums', isMissingValue ? 'text-stone-400' : hasCurrency ? 'font-semibold text-emerald-900' : 'font-medium text-stone-600')}>
                              {metaText}
                            </p>
                          )}
                        </div>;
                      }
                      return <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          {item.href ? <AskContextLink className="text-sm font-semibold text-slate-950 hover:text-teal-700" href={item.href}>{item.title}</AskContextLink> : <p className="text-sm font-semibold text-slate-950">{item.title}</p>}
                          {visibleMeta.length > 0 && <p className="text-xs text-slate-500">{metaText}</p>}
                        </div>
                      </div>
                      {(item.status || hasGenericActions) && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                          {item.status && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', item.tone === 'CAUTION' ? 'border border-amber-200 bg-amber-50 text-amber-800' : item.tone === 'POSITIVE' ? 'border border-emerald-200 bg-emerald-50 text-emerald-800' : 'border border-slate-200 bg-white text-slate-600')}>{item.status.replace(/_/g, ' ')}</span>}
                          {hasGenericActions && <ItemActionRow item={item} disabled={itemActionsDisabled} onItemAction={onItemAction} className="mt-0" />}
                        </div>
                      )}
                    </div>;
                    })() : <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.href ? <AskContextLink className={cn('font-medium text-slate-950 hover:text-teal-700', (isOwnershipCostList || isServicePriceRadarList || isCoverageGroupsList || isPlantCareList) && 'text-xs font-bold sm:text-sm')} href={item.href}>{item.title}</AskContextLink> : <p className={cn('font-medium text-slate-950', (isOwnershipCostList || isServicePriceRadarList || isCoverageGroupsList || isPlantCareList) && 'text-xs font-bold sm:text-sm')}>{item.title}</p>}
                          {coverageLocationMeta && (
                            <span aria-hidden="true" className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {coverageLocationMeta}
                            </span>
                          )}
                        </div>
                        {item.description && <p className={cn('text-slate-600', isOwnershipCostList || isServicePriceRadarList || isCoverageGroupsList || isPlantCareList ? 'mt-0.5 text-xs leading-5' : 'mt-1 text-sm leading-5')}>{item.description}</p>}
                        {isServicePriceRadarList && (quoteMeta || expectedMeta) && (
                          <div aria-hidden="true" className="mt-1.5 flex flex-wrap items-center gap-2">
                            {quoteMeta && (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-xs font-bold tabular-nums text-slate-900">
                                {quoteMeta}
                              </span>
                            )}
                            {expectedMeta && (
                              <span className="inline-flex items-center gap-1 rounded-lg border border-teal-200/80 bg-teal-50/70 px-2 py-0.5 text-xs font-semibold tabular-nums text-teal-900">
                                {expectedMeta}
                              </span>
                            )}
                          </div>
                        )}
                        {(isCoverageGapItem || isPlantCareList) && item.meta.length > 0 && (
                          <div aria-hidden="true" className={cn('mt-1.5 flex flex-wrap items-center gap-1.5', isConfirmedGapItem && 'sm:flex-nowrap')} data-coverage-item-meta={isCoverageGapItem ? '' : undefined}>
                            {coverageExposureMeta && (
                              <span
                                className={cn(
                                  'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold tabular-nums',
                                  isConfirmedGapItem
                                    ? 'border-rose-200/80 bg-rose-50/80 text-rose-900'
                                    : 'border-slate-200 bg-white text-slate-800',
                                )}
                              >
                                {coverageExposureMeta}
                              </span>
                            )}
                            {coverageOtherMeta.map((metaItem) => (
                              <span
                                key={metaItem}
                                className={cn(
                                  'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium',
                                  /no linked policy/i.test(metaItem)
                                    ? 'border-rose-200/70 bg-rose-50/50 text-rose-800'
                                    : /^expires|^expired|^check every/i.test(metaItem)
                                      ? 'border-teal-200/70 bg-teal-50/50 text-teal-900'
                                      : 'border-slate-200/80 bg-white text-slate-600',
                                )}
                              >
                                {metaItem}
                              </span>
                            ))}
                          </div>
                        )}
                        {item.meta.length > 0 && <p className={cn('text-xs text-slate-500', isCoverageGapItem || isPlantCareList ? 'sr-only' : isOwnershipCostList || isServicePriceRadarList ? 'mt-1' : 'mt-2')}>{item.meta.join(' · ')}</p>}
                      </div>
                      {item.status && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide', isConfirmedGapItem || isPlantCareNowItem ? 'border border-rose-200 bg-rose-50 text-rose-800' : isUnclearGapItem || isPlantCareSoonItem ? 'border border-amber-200 bg-amber-50 text-amber-800' : isPlantCareRoutineItem ? 'border border-emerald-200 bg-emerald-50 text-emerald-800' : isEvidenceGapItem ? 'border border-sky-200 bg-sky-50 text-sky-800' : item.tone === 'CAUTION' ? 'border border-amber-200 bg-amber-50 text-amber-800' : item.tone === 'POSITIVE' ? 'border border-emerald-200 bg-emerald-50 text-emerald-800' : 'border border-slate-200 bg-white text-slate-600')}>{item.status.replace(/_/g, ' ')}</span>}
                    </div>}
                    {hasInlineDetails && (
                      <div className="mt-2">
                        <button
                          type="button"
                          aria-expanded={itemDetailsExpanded}
                          aria-controls={`${block.id}-${section.id}-${item.id}-details`}
                          onClick={() => setExpandedItems((current) => ({ ...current, [detailKey]: !itemDetailsExpanded }))}
                          className="min-h-8 text-xs font-semibold text-teal-800 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                        >
                          {itemDetailsExpanded ? `Hide ${block.id === NEGOTIATION_DRAFT_BLOCK_ID ? 'the draft' : 'details'}` : `${block.id === NEGOTIATION_DRAFT_BLOCK_ID ? 'Show the draft' : 'View details'}`}
                          <span className="sr-only"> for {item.title}</span>
                        </button>
                        {itemDetailsExpanded && <p id={`${block.id}-${section.id}-${item.id}-details`} className="whitespace-pre-line rounded-lg bg-white px-3 py-2 text-xs leading-5 text-slate-600">{item.detail}</p>}
                      </div>
                    )}
                    {hasGenericActions && !isCompactInlineRow && (
                      <ItemActionRow item={item} disabled={itemActionsDisabled} onItemAction={onItemAction} />
                    )}
                    {isEvidenceGapItem && item.entityType === 'INVENTORY_ITEM' && item.actions !== undefined && (
                      <div className="mt-2 flex flex-wrap items-center gap-2" data-coverage-item-actions="">
                        {item.actions.length > 0 && <ItemActionRow item={item} disabled={itemActionsDisabled} onItemAction={onItemAction} className="mt-0" />}
                        <AttachEvidenceControl
                          event={{ entityType: item.entityType, id: item.id, title: item.title }}
                          propertyId={propertyId}
                          disabled={itemActionsDisabled}
                          label="Add evidence"
                          className="mt-0"
                          onAttached={(documentId) => onItemAction(item.entityType, item.id, EVIDENCE_ATTACH_MESSAGES.INVENTORY_ITEM, 'CAPTURE_EVIDENCE_CONFIRM', 'MUTATE_RECORD', documentId)}
                        />
                      </div>
                    )}
                    {dominantProjectAction && (
                      <div className="mt-3 flex items-center gap-2" data-project-record-actions="">
                        <button type="button" disabled={itemActionsDisabled} onClick={() => onItemAction(item.entityType, item.id, dominantProjectAction.message, dominantProjectAction.operationId, dominantProjectAction.interactionType, ...declaredActionArgs(dominantProjectAction))} className={cn('min-h-8 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-50', dominantProjectAction.style === 'PRIMARY' ? 'bg-teal-700 text-white hover:bg-teal-800' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50')}>{dominantProjectAction.label}</button>
                        {overflowProjectActions.length > 0 && <details className="relative">
                          <summary className="flex min-h-8 cursor-pointer list-none items-center rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">More actions</summary>
                          <div className="absolute right-0 z-10 mt-1 min-w-40 space-y-1 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg">
                            {overflowProjectActions.map((itemAction) => <button key={itemAction.id} type="button" disabled={itemActionsDisabled} onClick={() => onItemAction(item.entityType, item.id, itemAction.message, itemAction.operationId, itemAction.interactionType, ...declaredActionArgs(itemAction))} className="block min-h-8 w-full rounded-md px-2.5 py-1 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">{itemAction.label}</button>)}
                          </div>
                        </details>}
                      </div>
                    )}
                  </li>;
                })}
              </AskCollection>
              );
            })()}
            {block.id === 'coverage-groups' && (() => {
              const effects = collectActionEffects(
                visibleItems.flatMap((entry) => (entry.actions ?? []).map((action) => action.label)),
              );
              return effects.length > 0 ? (
                <p className="mt-2 text-[11px] leading-5 text-slate-500" data-ask-action-effect-legend="">
                  {effects.map((entry, idx) => (
                    <span key={entry.text}>
                      {idx > 0 ? ' · ' : ''}
                      <span className="font-medium text-slate-600">{entry.text}</span> {entry.effect}
                    </span>
                  ))}
                </p>
              ) : null;
            })()}
            {canExpand && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={listId}
                onClick={() => setExpandedSections((current) => ({ ...current, [section.id]: !expanded }))}
                className="mt-3 inline-flex min-h-9 items-center rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-teal-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
              >
                {expanded ? 'Show fewer' : block.id === 'property-completeness' ? 'Show all areas' : `Show ${hiddenItemCount} more`}
              </button>
            )}
            {/* Presentation Quality 5: keyed on the section's own declared window, not on one block id. Blocks with their own list component never reach this renderer. */}
            {section.offset !== undefined && (section.offset > 0 || sectionHasNextPage(block, section)) && (
              <div className="mt-3 flex gap-2">
                {section.offset > 0 && <button type="button" disabled={itemActionsDisabled} onClick={() => onCollectionPage(section.id, 'PREVIOUS')} className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 disabled:opacity-50">Previous page<span className="sr-only"> of {section.title}</span></button>}
                {sectionHasNextPage(block, section) && <button type="button" disabled={itemActionsDisabled} onClick={() => onCollectionPage(section.id, 'NEXT')} className="min-h-9 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Next page<span className="sr-only"> of {section.title}</span></button>}
              </div>
            )}
            {section.offset === undefined && section.count > section.items.length && (
              block.actions[0]?.href
                ? <AskContextLink href={block.actions[0].href} className="mt-3 inline-block text-sm font-semibold text-teal-700 hover:underline">+{section.count - section.items.length} more · {block.actions[0].label}</AskContextLink>
                : <p className="mt-3 text-sm text-slate-500">+{section.count - section.items.length} more not shown here.</p>
            )}
          </div>
          );
        })}
      </div>
      <CollectionStatusNote collection={block.collection} />
      {block.actions.length > 0 && !(block.sections.length === 1 && block.sections[0].items.length === 0) && (
        <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
          {block.actions.map((action) => <ActionLink key={action.id} action={action} />)}
        </div>
      )}
    </section>
  );
}

// Bespoke rendering exceptions in the registry include the Home Continuity Plan's compact section workspace and a
// `GROUPED_LIST` block with id `maintenance-groups`; Inventory's
// item-detail-eligible ids (`inventory-results`, the primary result;
// `inventory-entity-selection`, the disambiguation list; and
// `property-inventory`, PROPERTY_SUMMARY's own bounded collection -- all
// three list the same INVENTORY_ITEM entity shape, so all three open the
// same inline detail); one of the HomeEvent detail blocks (`inventory-history`,
// events linked to an inventory item, or `property-recent-events`, events
// surfaced by PROPERTY_SUMMARY -- a different entity type, so its own
// component); `property-rooms` (canonical InventoryRoom records from
// PROPERTY_SUMMARY); `document-lookup-groups` / `property-documents`
// (canonical documents surfaced by DOCUMENT_LOOKUP or PROPERTY_SUMMARY);
// `property-household` (canonical HouseholdMember records from
// PROPERTY_SUMMARY); `property-warranties` (canonical Warranty records
// from PROPERTY_SUMMARY); `reserve-allocations` (canonical
// ReserveFundLineItem records from CAPITAL_RESERVE_PLAN, FRD Appendix D's
// first reference-journey slice); or `home-event-radar-feed` (canonical
// PropertyRadarMatch records from HOME_EVENT_RADAR_FEED, FRD Appendix D's
// second reference-journey slice). All are still registered under the
// single `GROUPED_LIST` type (see ./registry.tsx) -- the split is by block
// id, not a second block type.

// Presentation Quality 2A: specialized list renderers do not draw the shared "Showing X of Y." note themselves, so it is added once here.
function withCollectionNote<P extends { block: { collection?: AskCollectionDescriptor } }>(Component: ComponentType<P>) {
  return function NotedList(props: P) {
    return <><Component {...props} /><CollectionStatusNote collection={props.block.collection} /></>;
  };
}
const NotedMaintenanceResultList = withCollectionNote(MaintenanceResultList);
const NotedRoomResultList = withCollectionNote(RoomResultList);
const NotedInventoryResultList = withCollectionNote(InventoryResultList);
const NotedHomeEventResultList = withCollectionNote(HomeEventResultList);
const NotedDocumentResultList = withCollectionNote(DocumentResultList);
const NotedHouseholdResultList = withCollectionNote(HouseholdResultList);
const NotedWarrantyResultList = withCollectionNote(WarrantyResultList);
const NotedMaterialSpecResultList = withCollectionNote(MaterialSpecResultList);
const NotedReserveAllocationResultList = withCollectionNote(ReserveAllocationResultList);
const NotedBuyerTaskResultList = withCollectionNote(BuyerTaskResultList);
const NotedClaimResultList = withCollectionNote(ClaimResultList);
const NotedSeasonalPlanResultList = withCollectionNote(SeasonalPlanResultList);
const NotedInspectionFindingResultList = withCollectionNote(InspectionFindingResultList);
const NotedSellerPrepItemResultList = withCollectionNote(SellerPrepItemResultList);

const INVENTORY_ITEM_DETAIL_BLOCK_IDS = new Set(['inventory-results', 'inventory-entity-selection', 'property-inventory']);
const HOME_EVENT_DETAIL_BLOCK_IDS = new Set(['inventory-history', 'property-recent-events']);

// ASK_COZY_INLINE_WORKSPACE_FRD §11.10 (IW-PRES-014/015/019/022, FRD v1.72): a grouped list whose server declared a
// shared pattern, and whose data fits it, renders through that pattern. The homeowner can switch it to the plain
// list and back; the choice is kept with the result like the other view choices.
// The id the renderer is chosen by, for each record kind whose domain renderer is selected by block id. A producer that declares the kind (`recordKind`) gets that renderer whatever its own block
// id is. The block itself is never changed: its identity keys view state, detail targets and evidence references, so a renderer receives the list exactly as the producer sent it
// (owner review of the first five UI slices). Maintenance and document lists are routed when their rows carry the metadata those renderers require (RENDERER_ROW_REQUIREMENTS).
const RENDERER_ID_OF_RECORD_KIND: Partial<Record<AskListRecordKind, string>> = {
  CLAIM: 'incident-claim-list', PERMIT: 'permit-tracker-permits', WARRANTY: 'warranty-results', INVENTORY_ITEM: 'inventory-results', HOME_EVENT: 'inventory-history',
  MAINTENANCE_TASK: 'maintenance-groups', DOCUMENT: 'document-lookup-groups',
};
export function canonicalRendererId(block: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>): string {
  const rendererId = block.recordKind ? RENDERER_ID_OF_RECORD_KIND[block.recordKind] : undefined;
  // Maintenance and document renderers open the live record by the row's id, so they are chosen only for a list whose rows carry the metadata they require (answerFamilyAnatomy.ts); any other list
  // of that kind is shown by the shared list, never by a renderer that would fail on it.
  return rendererId && rendererRequirementsMet(block) ? rendererId : block.id;
}

export const GroupedListBlock: AskBlockRenderer<'GROUPED_LIST'> = (props) => {
  const controls = useContext(ResultViewContext);
  const preference = controls?.view.groupedListModes[props.block.id] ?? 'AUTO';
  const resolved = resolveGroupedListPattern(props.block, preference);
  // IW-PRES-015 (FRD v1.75): a deck that collects decisions needs the batch sender; where a renderer has none, the
  // plain list is used rather than sending the collected decisions one by one.
  const batchUnavailable = resolved.pattern === 'DECK' && Boolean(resolved.batch) && !props.onBatchItemAction;
  const decision = batchUnavailable ? { pattern: null, offersChoice: false, reason: 'NO_PATTERN' as const } : resolved;
  const setPreference = (mode: GroupedListPresentationPreference) => controls?.change((view) => ({
    ...view, groupedListModes: { ...view.groupedListModes, [props.block.id]: mode },
  }));
  if (props.block.id === 'financing-numbers') return <FinancingNumbers block={props.block} propertyId={props.propertyId} />;
  if (props.block.id === 'financing-planner') return <FinancingPlanner block={props.block} propertyId={props.propertyId} />;
  if (props.block.id === 'financing-options') return <FinancingOptions block={props.block} />;
  if (props.block.id === 'financing-scenarios') return <FinancingScenarios block={props.block} propertyId={props.propertyId} />;
  // The Property Brief preview is one exact recipient snapshot: a fixed fact sheet, never the Auto/List/Cards chooser.
  if (props.block.id === PROPERTY_BRIEF_PREVIEW_IDS.sections) return <PropertyBriefFactSheet {...props} />;
  if (props.block.id === PROPERTY_BRIEF_PREVIEW_IDS.shares) return <PropertyBriefSharePanel {...props} />;
  if (props.block.id === PROPERTY_BRIEF_PREVIEW_IDS.listItems) return <PropertyBriefsListBlock {...props} />;
  // The guided-journey list opens a journey in this same card (see GuidanceJourneyList).
  if (props.block.id === GUIDANCE_JOURNEY_LIST_ID) return <GuidanceJourneyListView props={props} renderList={(onItemAction) => <GenericGroupedListBlock {...props} onItemAction={onItemAction} />} />;
  if (props.block.id === 'property-record-index') return <HomeRecordOverviewBlock {...props} />;
  if (props.block.id === 'digital-will-items') {
    return <HomeContinuityPlanResultList block={props.block} propertyId={props.propertyId} disabled={props.itemActionsDisabled} onAction={props.onItemAction} />;
  }
  if (props.block.id === 'room-plant-recommendations' || props.block.id === 'previous-room-plant-recommendations') {
    return <PlantRecommendationResultList block={props.block} disabled={props.itemActionsDisabled} onAction={props.onItemAction} />;
  }
  // Maintenance keeps its own component in both layouts, so its live-record detail, paging and selection are the
  // same whichever the homeowner chooses. The pattern still comes only from the server's declaration.
  if (canonicalRendererId(props.block) === 'maintenance-groups') {
    const { block, propertyId, itemActionsDisabled, onFilterClick, onCollectionPage, onItemAction, onWorkspaceExecutionComplete, onAccessLost } = props;
    const declaresShelves = block.presentation?.pattern === 'SHELVES';
    return <NotedMaintenanceResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onFilter={onFilterClick} onPage={onCollectionPage} onAction={onItemAction} onExecutionComplete={onWorkspaceExecutionComplete} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>}
      layout={decision.pattern === 'SHELVES' ? 'SHELVES' : 'LIST'}
      onChooseLayout={declaresShelves && decision.offersChoice && controls ? (layout) => setPreference(layout === 'LIST' ? 'LIST' : 'AUTO') : undefined} />;
  }
  if (props.block.id === 'maintenance-forecast-items') {
    return <MaintenanceForecastResultList block={props.block} />;
  }
  // Rooms keep their own component in both layouts too, so the live room detail and its corrections stay (FRD v1.79).
  if (props.block.id === 'property-rooms') {
    const { block, propertyId, itemActionsDisabled, onItemAction, onAccessLost } = props;
    const declaresMap = block.presentation?.pattern === 'ROOM_MAP';
    return <NotedRoomResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>}
      layout={decision.pattern === 'ROOM_MAP' ? 'MAP' : 'LIST'}
      onChooseLayout={declaresMap && decision.offersChoice && controls ? (layout) => setPreference(layout === 'LIST' ? 'LIST' : 'AUTO') : undefined} />;
  }
  // The seasonal home-care plan is a read-only, numbered "do soon / can wait" list in both layouts; its next steps are the answer's own actions.
  if (FACT_SHEET_BLOCK_IDS.has(props.block.id)) return <FactSheetResultList block={props.block} />;
  if (PLAN_LAYOUT_BLOCK_IDS.has(props.block.id)) return <NotedSeasonalPlanResultList block={props.block} onItemAction={props.onItemAction} disabled={props.itemActionsDisabled} />;
  if (props.block.id === 'inspection-findings') {
    const { block, propertyId, itemActionsDisabled, onItemAction, onAccessLost, onBatchItemAction } = props;
    const declaresDeck = block.presentation?.pattern === 'DECK';
    return <NotedInspectionFindingResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>}
      deck={decision.pattern === 'DECK' ? {
        swipeRightActionId: decision.swipeRightActionId, swipeLeftActionId: decision.swipeLeftActionId, batch: decision.batch,
        onBatch: decision.batch && onBatchItemAction ? (decisions) => onBatchItemAction({ operationId: decision.batch!.operationId, entityType: decision.batch!.entityType, message: decision.batch!.message, decisions }) : undefined,
      } : null}
      onChooseLayout={declaresDeck && decision.offersChoice && controls ? (layout) => setPreference(layout === 'LIST' ? 'LIST' : 'AUTO') : undefined} />;
  }
  // Seller-prep keeps its own component in both layouts, so the live item detail and its decisions stay (FRD v1.84).
  if (props.block.id === 'seller-prep-open-items') {
    const { block, propertyId, itemActionsDisabled, onItemAction, onAccessLost } = props;
    const declaresShelves = block.presentation?.pattern === 'SHELVES';
    return <NotedSellerPrepItemResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>}
      layout={decision.pattern === 'SHELVES' ? 'SHELVES' : 'LIST'}
      onChooseLayout={declaresShelves && decision.offersChoice && controls ? (layout) => setPreference(layout === 'LIST' ? 'LIST' : 'AUTO') : undefined} />;
  }
  // Home Event Radar keeps its own component in both layouts, so the filters and the live event detail stay (FRD v1.92).
  if (props.block.id === 'home-event-radar-feed') {
    const { block, propertyId, itemActionsDisabled, onFilterClick, onItemAction, onAccessLost } = props;
    const declaresDeck = block.presentation?.pattern === 'DECK';
    return <>
      <RadarEventResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onFilter={onFilterClick} onAction={onItemAction} onAccessLost={onAccessLost}
        link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>}
        deck={decision.pattern === 'DECK' ? { swipeRightActionId: decision.swipeRightActionId, swipeLeftActionId: decision.swipeLeftActionId } : null}
        onChooseLayout={declaresDeck && decision.offersChoice && controls ? (layout) => setPreference(layout === 'LIST' ? 'LIST' : 'AUTO') : undefined} />
      <CollectionStatusNote collection={block.collection} />
    </>;
  }
  if (decision.pattern) {
    const { block, itemActionsDisabled, onFilterClick, onItemAction, onBatchItemAction } = props;
    return (
      <PatternFrame title={block.title} description={block.description} pattern={decision.pattern.toLowerCase()} patternLabel={PATTERN_LABELS[decision.pattern]}
        onChooseList={decision.offersChoice && controls ? () => setPreference('LIST') : undefined} filters={block.filters} onFilterClick={onFilterClick}
        disabled={itemActionsDisabled} actions={block.actions}>
        {decision.pattern === 'CHOICE_GRID' && <ChoiceGridView sections={block.sections} onItemAction={onItemAction} disabled={itemActionsDisabled} />}
        {decision.pattern === 'BUDGET_BREAKDOWN' && <BudgetBreakdownView sections={block.sections} presentation={block.presentation?.pattern === 'BUDGET_BREAKDOWN' ? block.presentation : undefined} />}
        {decision.pattern === 'STATUS_ACCORDION' && <StatusAccordionView sections={block.sections} collection={block.collection} onItemAction={onItemAction} disabled={itemActionsDisabled} />}
        {decision.pattern === 'SHELVES' && <ShelvesView sections={block.sections} moreAction={block.actions[0]} onItemAction={onItemAction} disabled={itemActionsDisabled} />}
        {decision.pattern === 'DECK' && <CardDeckView items={groupedListItems(block)} swipeRightActionId={decision.swipeRightActionId} swipeLeftActionId={decision.swipeLeftActionId} onItemAction={onItemAction} disabled={itemActionsDisabled}
          batch={decision.batch} onBatch={decision.batch && onBatchItemAction ? (decisions) => onBatchItemAction({ operationId: decision.batch!.operationId, entityType: decision.batch!.entityType, message: decision.batch!.message, decisions }) : undefined} />}
        {decision.pattern === 'ROOM_MAP' && <RoomMapView items={groupedListItems(block)} onItemAction={onItemAction} disabled={itemActionsDisabled} />}
        {decision.pattern !== 'STATUS_ACCORDION' && <CollectionStatusNote collection={block.collection} />}
      </PatternFrame>
    );
  }
  if (decision.reason === 'HOMEOWNER_CHOSE_LIST' && props.block.presentation && controls) {
    const label = PATTERN_LABELS[props.block.presentation.pattern];
    return (
      <div className="space-y-2">
        <div className="flex justify-end">
          <button type="button" onClick={() => setPreference('AUTO')} className="min-h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-teal-800 hover:bg-slate-50">Show as {label.toLowerCase()}</button>
        </div>
        <DeclaredListBlock {...props} />
      </div>
    );
  }
  return <DeclaredListBlock {...props} />;
};

const DeclaredListBlock: AskBlockRenderer<'GROUPED_LIST'> = (props) => {
  const { block, propertyId, itemActionsDisabled, onFilterClick, onCollectionPage, onItemAction, onAccessLost } = props;
  const rendererId = canonicalRendererId(block);
  if (rendererId === 'work-overview-results') {
    return <WorkOverviewResultList {...props} />;
  }
  if (rendererId === 'saved-results-list') {
    return <SavedResultsListBlock {...props} />;
  }
  if (INVENTORY_ITEM_DETAIL_BLOCK_IDS.has(rendererId)) {
    return <NotedInventoryResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onFilter={onFilterClick} onPage={onCollectionPage} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  if (HOME_EVENT_DETAIL_BLOCK_IDS.has(rendererId)) {
    return <NotedHomeEventResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onFilter={onFilterClick} onPage={onCollectionPage} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  if (rendererId === 'property-rooms') {
    return <NotedRoomResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  if (rendererId === 'document-lookup-groups' || rendererId === 'property-documents') {
    return <NotedDocumentResultList block={block} propertyId={propertyId} onFilter={onFilterClick} onPage={onCollectionPage} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  if (rendererId === 'property-household') {
    return <NotedHouseholdResultList block={block} propertyId={propertyId} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  // 'material-specs-items' is the MATERIAL_SPECS_LIST answer (FRD v1.390): compact rows, inline canonical detail, Edit material in its Manage region.
  if (rendererId === 'material-specs-items') {
    return <NotedMaterialSpecResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onAccessLost={onAccessLost} />;
  }
  // 'warranty-results' is the WARRANTY_LOOKUP answer (Warranties W-1); 'property-warranties' is the Property Summary section. Same rows, same detail.
  if (rendererId === 'property-warranties' || rendererId === 'warranty-results') {
    return <NotedWarrantyResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onFilter={onFilterClick} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  // Home Capital Timeline reference journey (FRD Appendix D), first inline-detail slice: reserve-allocations'
  // line items get canonical detail the same way every other read-only Property Records collection does.
  // capital-timeline-table (a TABLE block, not GROUPED_LIST) got its own row-click-to-detail platform
  // capability separately -- see ./TableBlock.tsx, not this file.
  if (rendererId === 'reserve-allocations') {
    return <NotedReserveAllocationResultList block={block} propertyId={propertyId} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  // Buyer-closing capability-card slice (FRD v1.46): blocking tasks open inline, with Mark complete while open.
  if (rendererId === 'buyer-deadlines-list' || rendererId === 'buyer-task-update-options' || block.id === 'buyer-cost-items' || block.id === 'buyer-move-status-tasks' || block.id === 'buyer-finding-disposition-select') {
    return <NotedBuyerTaskResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onFilter={onFilterClick} onAction={onItemAction} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  // Inspection-hub capability-card slice (FRD v1.43): findings open inline, re-read through their report.
  // Claims capability-card slice (FRD v1.42): claim rows open the canonical claim inline, with its legal status
  // changes as declared CLAIM_TRANSITION actions; incident rows keep their link.
  if (rendererId === 'incident-claim-list') {
    return <NotedClaimResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onFilter={onFilterClick} onAccessLost={onAccessLost}
      link={(href, label) => <AskContextLink href={href}>{label}</AskContextLink>} />;
  }
  if (rendererId === 'permit-tracker-permits') {
    return <PermitResultList block={block} propertyId={propertyId} disabled={itemActionsDisabled} onAction={onItemAction} onAccessLost={onAccessLost} />;
  }
  return <GenericGroupedListBlock {...props} />;
};
