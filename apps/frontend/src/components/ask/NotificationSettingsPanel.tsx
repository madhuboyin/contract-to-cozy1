'use client';

import {
  AlertTriangle,
  Bell,
  CalendarClock,
  ClipboardList,
  Droplets,
  Hammer,
  Lock,
  MapPin,
  Moon,
  Percent,
  PiggyBank,
  ShieldAlert,
  ShieldCheck,
  User,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { collectActionEffects, splitActionEffect } from '@/features/ask/actionLabel';
import type { AskPresentationBlock } from '@/features/ask/types';
import type { AskBlockRenderer } from './blocks/types';

type GroupedListBlockType = Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>;
type GroupedItem = GroupedListBlockType['sections'][number]['items'][number];

function resolveCategoryIcon(idOrTitle: string): LucideIcon {
  const upper = idOrTitle.toUpperCase();
  const lower = idOrTitle.toLowerCase();
  if (upper === 'SAFETY' || lower.includes('safety')) return ShieldAlert;
  if (upper === 'ACTIVE_DAMAGE' || lower.includes('damage')) return Droplets;
  if (upper === 'MAINTENANCE' || lower.includes('maintenance')) return Wrench;
  if (upper === 'COVERAGE' || lower.includes('coverage') || lower.includes('insurance') || lower.includes('warrant')) return ShieldCheck;
  if (upper === 'REFINANCE' || lower.includes('refinanc')) return Percent;
  if (upper === 'SAVINGS_BENEFITS' || lower.includes('saving') || lower.includes('benefit')) return PiggyBank;
  if (upper === 'MATERIAL_DEADLINE' || lower.includes('deadline')) return CalendarClock;
  if (upper === 'PROJECT' || lower.includes('project') || lower.includes('quote')) return Hammer;
  if (upper === 'RECALL' || lower.includes('recall')) return AlertTriangle;
  if (upper === 'NEIGHBORHOOD' || lower.includes('neighbor')) return MapPin;
  if (upper === 'ACCOUNT' || lower.includes('account')) return User;
  if (upper === 'WORKFLOW' || lower.includes('workflow') || lower.includes('request') || lower.includes('claim')) return ClipboardList;
  return Bell;
}

type CategoryStatusKind = 'ALWAYS_SENT' | 'ON' | 'SNOOZED' | 'PAUSED';

function classifyStatus(status: string | null | undefined): CategoryStatusKind {
  const value = (status ?? '').trim().toLowerCase();
  if (value === 'always sent') return 'ALWAYS_SENT';
  if (value.startsWith('email snoozed')) return 'SNOOZED';
  if (value === 'email on' || value === 'on') return 'ON';
  return 'PAUSED';
}

function statusPillClasses(kind: CategoryStatusKind): { badge: string; dot: string | null } {
  switch (kind) {
    case 'ALWAYS_SENT':
      return { badge: 'bg-sky-50 text-sky-900 ring-1 ring-inset ring-sky-200/80', dot: null };
    case 'ON':
      return { badge: 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200/80', dot: 'bg-emerald-500' };
    case 'SNOOZED':
      return { badge: 'bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200/80', dot: 'bg-amber-500' };
    case 'PAUSED':
      return { badge: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200/70', dot: null };
  }
}

function QuietHoursCard({
  item,
  disabled,
  onItemAction,
}: {
  item: GroupedItem;
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
}) {
  const isOn = (item.status ?? '').trim().toLowerCase() === 'on';
  const schedule = item.meta[0]?.trim();
  const actions = item.actions ?? [];

  return (
    <section
      data-notification-quiet-hours=""
      className="w-full rounded-2xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:px-5"
      aria-labelledby="notification-quiet-hours-title"
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className={cn(
              'mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border shadow-2xs',
              isOn
                ? 'border-indigo-200/80 bg-indigo-50 text-indigo-700'
                : 'border-slate-200/80 bg-slate-50 text-slate-500',
            )}
          >
            <Moon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="notification-quiet-hours-title" className="text-sm font-semibold text-slate-950">
                {item.title}
              </h3>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                  isOn
                    ? 'bg-indigo-50 text-indigo-800 ring-1 ring-inset ring-indigo-200/80'
                    : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200/70',
                )}
              >
                {isOn && <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" aria-hidden="true" />}
                {item.status ?? (isOn ? 'On' : 'Off')}
              </span>
              {schedule && isOn && (
                <span className="text-xs font-medium text-slate-700">{schedule}</span>
              )}
            </div>
            {item.description && (
              <p className="mt-0.5 text-xs leading-5 text-slate-500">{item.description}</p>
            )}
          </div>
        </div>

        {actions.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 pl-12 sm:pl-0">
            {actions.map((action) => {
              const parsed = splitActionEffect(action.label);
              return (
                <button
                  key={action.id}
                  type="button"
                  disabled={disabled}
                  title={parsed.effect ?? undefined}
                  onClick={() =>
                    onItemAction(
                      action.entityType ?? item.entityType,
                      action.entityId ?? item.id,
                      action.message,
                      action.operationId,
                      action.interactionType,
                    )
                  }
                  className="inline-flex min-h-8 items-center whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 disabled:opacity-50"
                >
                  {parsed.text}
                  {parsed.effect && <span className="sr-only"> · {parsed.effect}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Dedicated Ask Cozy Notification Settings panel (`notification-settings-list`).
 * Replaces 14 full-width generic cards and the unneeded Auto/List/Cards toggle with a
 * quiet-hours card plus a compact, scannable 2-column category grid with concise actions
 * and a single deduplicated BICC-ANS-009 effect legend.
 */
export function NotificationSettingsPanel({
  block,
  disabled,
  onItemAction,
}: {
  block: GroupedListBlockType;
  disabled: boolean;
  onItemAction: Parameters<AskBlockRenderer<'GROUPED_LIST'>>[0]['onItemAction'];
}) {
  const quietSection = block.sections.find((section) => section.id === 'quiet');
  const quietItem = quietSection?.items[0] ?? null;
  const categorySection = block.sections.find((section) => section.id === 'categories');
  const categories = categorySection?.items ?? [];

  const alwaysSentCount = categories.filter((item) => classifyStatus(item.status) === 'ALWAYS_SENT').length;
  const onCount = categories.filter((item) => classifyStatus(item.status) === 'ON').length;
  const pausedCount = categories.length - alwaysSentCount - onCount;

  const allActionLabels = [
    ...(quietItem?.actions ?? []).map((action) => action.label),
    ...categories.flatMap((item) => (item.actions ?? []).map((action) => action.label)),
  ];
  const actionEffects = collectActionEffects(allActionLabels);

  return (
    <div className="w-full space-y-3" data-notification-settings-panel="">
      {quietItem && <QuietHoursCard item={quietItem} disabled={disabled} onItemAction={onItemAction} />}

      {categorySection && (
        <section
          className="w-full overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
          aria-labelledby="notification-categories-title"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/70 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <h3 id="notification-categories-title" className="text-xs font-semibold uppercase tracking-[0.06em] text-slate-600">
                {categorySection.title}
              </h3>
              <span className="rounded-full bg-slate-200/75 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                {categorySection.count}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
              {alwaysSentCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-sky-900 ring-1 ring-inset ring-sky-200/70 tabular-nums">
                  <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                  {alwaysSentCount} always sent
                </span>
              )}
              {onCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800 ring-1 ring-inset ring-emerald-200/70 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  {onCount} on
                </span>
              )}
              {pausedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-amber-900 ring-1 ring-inset ring-amber-200/70 tabular-nums">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                  {pausedCount} paused
                </span>
              )}
            </div>
          </div>

          <ul
            className={cn(
              'grid grid-cols-1 divide-y divide-slate-100',
              categories.length > 1 && 'md:grid-cols-2 md:divide-y-0',
            )}
            aria-label={categorySection.title}
          >
            {categories.map((item, index) => {
              const Icon = resolveCategoryIcon(item.id || item.title);
              const kind = classifyStatus(item.status);
              const tone = statusPillClasses(kind);
              const actions = item.actions ?? [];
              const isLastRow =
                categories.length > 1 && index >= categories.length - (categories.length % 2 || 2);

              return (
                <li
                  key={item.id}
                  data-ask-task-id={item.id}
                  className={cn(
                    'flex flex-col justify-between gap-2.5 px-4 py-3 transition-colors hover:bg-slate-50/70 sm:px-5',
                    categories.length > 1 && 'md:border-b md:border-slate-100 md:[&:nth-child(odd)]:border-r',
                    isLastRow && 'md:border-b-0',
                  )}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border',
                        kind === 'ALWAYS_SENT'
                          ? 'border-sky-200/80 bg-sky-50/80 text-sky-700'
                          : kind === 'SNOOZED'
                            ? 'border-amber-200/80 bg-amber-50/80 text-amber-700'
                            : kind === 'PAUSED'
                              ? 'border-slate-200/80 bg-slate-50 text-slate-400'
                              : 'border-slate-200/80 bg-slate-50/80 text-slate-600',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-950">{item.title}</p>
                        <span
                          className={cn(
                            'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                            tone.badge,
                          )}
                        >
                          {kind === 'ALWAYS_SENT' && <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />}
                          {tone.dot && <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} aria-hidden="true" />}
                          {item.status ?? 'Email on'}
                        </span>
                      </div>
                      {item.description && (
                        <p className="mt-0.5 text-xs leading-5 text-slate-500">{item.description}</p>
                      )}
                    </div>
                  </div>

                  {actions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-11">
                      {actions.map((action) => {
                        const parsed = splitActionEffect(action.label);
                        const isPrimary = action.style === 'PRIMARY';
                        return (
                          <button
                            key={action.id}
                            type="button"
                            disabled={disabled}
                            title={parsed.effect ?? undefined}
                            onClick={() =>
                              onItemAction(
                                action.entityType ?? item.entityType,
                                action.entityId ?? item.id,
                                action.message,
                                action.operationId,
                                action.interactionType,
                              )
                            }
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
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {actionEffects.length > 0 && (
            <div className="border-t border-slate-100 bg-slate-50/50 px-4 py-2 sm:px-5">
              <p className="text-[11px] leading-5 text-slate-500" data-ask-action-effect-legend="">
                {actionEffects.map((entry, index) => (
                  <span key={entry.text}>
                    {index > 0 ? ' · ' : ''}
                    <span className="font-medium text-slate-600">{entry.text}</span> {entry.effect}
                  </span>
                ))}
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
