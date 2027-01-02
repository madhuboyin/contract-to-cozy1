import { Intro } from './Intro';
import { readable } from '../readable';
import { Children, useEffect, useContext, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { dueWord } from '../due';
import { CALL_911_HINT, call911 } from '../../ui/call911';
import { DocumentDetail } from '../../documents/DocumentViews';
import { DOCUMENT_LIST_BLOCK_IDS, documentFilterWords, documentIcon, documentWords, documentRef } from '../../documents/documents';
import { useOpenConsidered, useOpenIntake, useOpenWalk, useReadFile } from '../../intake/IntakeContext';
import {
  GUIDANCE_JOURNEY_LIST_ID, GUIDANCE_JOURNEY_WORKSPACE_ID, journeyPercent, opensJourney, readJourney, useReadInPlace, type OpenedJourney, centred, rowProgress } from '../journeys';
import { journeyWords } from '../plainWords';
import { noTownFeed, openTownSites } from '../townSite';
import { api } from '../../services';
import { FlatContext } from '../../ui/flat';
import { haptics } from '../../ui/haptics';
import { Bone, Skeleton } from '../../ui/Skeleton';
import { Btn, PickRow } from '../Interactions';
import { HowToSteps } from '../HowToSteps';
import { mentionsHomes } from '../buyerHomes';
import { cardMessages, ItemCard, saidByCard, useItemCard } from '../ItemCard';
import { OverdueCleanupBanner, rowOverdueDays } from '../OverdueCleanupSheet';
import { RoomContents, ScanSuggestions } from '../RoomContents';
import { RoomStatuses, roomStatusWords, useRoomStatus, useWholeHome } from '../RoomStatus';
import { filtersHere, hasNext, heldBy, isInstant, NEXT_FROM, type InstantFilter } from '../instantFilters';
import type { ItemCardAsk, OpenTaskStatus } from '../../api/endpoints';
import { useUploadHome } from '../UploadHome';
import { useQuery } from '@tanstack/react-query';
import { EVENT_FILE_MESSAGE, EventFile, WARRANTY_FILE_MESSAGE } from '../EventFile';
import { asOfNow, kindsOf, narrowed as narrowedEvents, TIMELINE_FIND_FROM, TIMELINE_SHOWN, yearsOf, type TimelineItem } from '../timeline';
import { morningOf, offersCommand, reminderAt, reminderChoices, reminderWords, runHomeActionCommand, type CommandOutcome, type HomeActionCommand } from '../homeActionCommand';
import { Icon, IconTile, iconFor, iconTint, type IconName } from '../../ui/Icon';
import { RoomArt } from '../../ui/RoomArt';
import { Sheet, useSheet } from '../../ui/Sheet';
import { DoneMark } from '../../ui/DoneMark';
import { Tap } from '../../ui/Tap';
import { DateField } from '../../ui/DateField';
import { COMPLETE_TASK_MESSAGE, HOLD_MS, HOLD_SPOKEN_MS, SNOOZE_TASK_MESSAGE, useQuickMark } from '../quickAction';
import { isLate, rowDetails, sharedDetails } from '../rowDetails';
import { HEADING, lift, NUMS, TOUCH, toneColor, useTheme, type Theme } from '../../ui/theme';
import { BudgetBlock } from './Bars';
import { ComparisonBlock, InsightBoardBlock, LifespanBlock, ScenarioComparisonBlock, TrendChartBlock } from './Wave2C';
import {
  ChangeSummaryList, DecisionProgressBlock, DecisionTraceBlock, MonitorBlock, OutcomeSummaryBlock, PreferenceReferenceBlock, ProactiveInsightBlock,
  RecommendationChangeBlock, WhyNowBlock,
} from './Wave2D';
import { InsurerQuestions, isInsurerQuestions } from './InsurerQuestions';
import { FindingDetail, findingAllows, PurchaseTaskDetail, useFinding, usePurchaseTask } from '../PurchaseRecord';
import { TaskFocusContext } from '../taskFollowUp';
import { FOCUSED_ACTION_ID, FOLDED, homeFacts, isIllustration, isNews, recordsBehind, tableShape } from '../answerLayout';
import { displayTitle, isFacts, listed, listSearch, point, sentences, splitChips, splitGroups, titleUnder, wholeFacts, wholeSentences, withoutLead, type Point } from '../rowText';
import {
  actionSupport, itemActionSupport, type ActionSupport, type AskAction, type AskRequest, type GroupedListItem,
  type SupportedBlock, type UnsupportedReason,
} from '../decode';

export type Block<T extends SupportedBlock['type']> = Extract<SupportedBlock, { type: T }>;

export interface BlockProps {
  /** Sends a new Ask message (a follow-up, a workflow button, a row action) with its declared context. */
  onAsk(request: AskRequest): void;
  /** The execution these blocks belong to: every action launched from them names it as its source. */
  executionId: string;
  /** True when the answer carries a pending interaction this build cannot complete. */
  pendingUnsupported: boolean;
  /** True while another action on this answer is in flight. */
  busy?: boolean;
  /** True while the active property is being purchased (pre-closing). */
  buying?: boolean;
  /** The answer's home: document rows read their current record from it. */
  propertyId?: string;
  /** Applies a filter or an order to the list it is on, in place. */
  onRefine?(request: AskRequest): void;
  /** What the filter being applied asks: it shows as chosen at once. */
  refining?: string;
  refineFailed?: boolean;
}

const UNSUPPORTED_ACTION: Record<UnsupportedReason, string> = {
  LINK: 'Available on the website',
  WORKFLOW: 'Needs an app update',
  PENDING: 'Needs an app update',
  INTAKE: 'Not available here',
};

/** Actions that take something away are named in the warning color. */
const REMOVES = /^(delete|remove|cancel|dismiss|discard)\b/i;

export function ActionButton({ label, support, primary, compact = !primary, raised, quiet, busy, onAsk, before }: {
  label: string; support: ActionSupport; primary?: boolean; busy?: boolean; onAsk: BlockProps['onAsk'];
  /** As wide as its words, beside others. Everything but the main thing to do. */
  compact?: boolean;
  /** On a tinted panel. */
  raised?: boolean;
  /** Words only: a button repeated on every row of a list would outweigh the list. */
  quiet?: boolean;
  /** Runs first and carries on with the action when it is ready (a sheet closes before a file screen opens). */
  before?(run: () => void): void;
}) {
  const theme = useTheme();
  const openIntake = useOpenIntake();
  // Without a mounted intake sheet (never on the Ask screen) a file action says so instead of doing nothing.
  const resolved: ActionSupport = support.kind === 'intake' && !openIntake ? { kind: 'unsupported', reason: 'INTAKE' } : support;
  const enabled = resolved.kind !== 'unsupported' && !busy;
  const filled = primary && enabled && !quiet;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={resolved.kind === 'unsupported' ? UNSUPPORTED_ACTION[resolved.reason] : undefined}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={() => {
        const run = () => {
          if (resolved.kind === 'ask') onAsk(resolved.request);
          else if (resolved.kind === 'intake') openIntake?.(resolved.intakeKind);
        };
        if (before) before(run); else run();
      }}
      style={({ pressed }) => [styles.action, compact && styles.compact, quiet && styles.quiet, { backgroundColor: quiet ? 'transparent' : filled ? theme.brand : raised ? theme.surface : theme.tint, opacity: !enabled ? 0.55 : pressed ? 0.8 : 1 }]}
    >
      <Text style={[compact ? styles.compactText : styles.actionText, { color: filled ? theme.brandText : REMOVES.test(label) ? theme.critical : theme.onTint }]}>{label}</Text>
      {resolved.kind === 'unsupported' ? <Text style={[styles.small, { color: theme.muted }]}>{UNSUPPORTED_ACTION[resolved.reason]}</Text> : null}
    </Tap>
  );
}

/** An action that would only ask one thing first asks it here, so the next screen is the form itself. */
function ChoosingButton({ action, support, ...props }: { action: AskAction; support: ActionSupport } & Pick<Parameters<typeof ActionButton>[0], 'primary' | 'compact' | 'raised' | 'busy' | 'onAsk'>) {
  const theme = useTheme();
  const sheet = useSheet();
  if (!action.choices?.length || support.kind !== 'ask') return <ActionButton label={action.label} support={support} {...props} />;
  const { request } = support;
  return (
    <>
      <ActionButton label={action.label} support={support} {...props} before={() => sheet.open()} />
      <Sheet sheet={sheet} label={action.label}>
        <Heading theme={theme}>{action.label}</Heading>
        {action.choices.map(c => (
          <PickRow key={c.entityId} theme={theme} label={c.label} detail={c.description} disabled={props.busy}
            onPress={() => sheet.close(() => props.onAsk({ message: c.message, launchContext: { surface: 'MOBILE_ASK', ...request.launchContext, entityType: c.entityType, entityId: c.entityId } }))} />
        ))}
      </Sheet>
    </>
  );
}

/** The one main thing to do is a full button; the rest sit side by side under it. */
export function Actions({ actions, raised, ...props }: { actions?: AskAction[]; raised?: boolean } & BlockProps) {
  if (!actions?.length) return null;
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const main = actions.filter(a => a.style === 'PRIMARY');
  const rest = actions.filter(a => a.style !== 'PRIMARY');
  const useHorizontalStrip = rest.length >= 2;
  return (
    <View style={styles.actions}>
      {main.map(action => (
        <ChoosingButton key={action.id} action={action} support={actionSupport(action, context)} primary busy={props.busy} onAsk={props.onAsk} />
      ))}
      {rest.length === 1 ? (
        <ChoosingButton key={rest[0].id} action={rest[0]} support={actionSupport(rest[0], context)} raised={raised} busy={props.busy} onAsk={props.onAsk} />
      ) : useHorizontalStrip ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.actionStripBleed} contentContainerStyle={styles.actionStrip}>
          {rest.map(action => <ChoosingButton key={action.id} action={action} support={actionSupport(action, context)} compact raised={raised} busy={props.busy} onAsk={props.onAsk} />)}
        </ScrollView>
      ) : null}
    </View>
  );
}

/** A tone is a shape as well as a color; an ordinary card has neither. */
function markFor(theme: Theme, accent: string): IconName | null {
  if (accent === theme.critical || accent === theme.caution) return 'alert';
  if (accent === theme.positive) return 'check';
  return accent === theme.info ? 'info' : null;
}

export function Card({ theme, accent, children, label }: { theme: Theme; accent?: string; children: React.ReactNode; label?: string }) {
  const mark = accent ? markFor(theme, accent) : null;
  // The mark stands beside the card's first line, whatever that is.
  const [lead, ...rest] = Children.toArray(children);
  const flat = useContext(FlatContext);
  return (
    <View accessible={false} accessibilityLabel={label} style={flat ? styles.flat : [styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      {mark ? <View style={styles.marked}><Icon name={mark} color={accent} size={24} /><View style={styles.grow}>{lead}</View></View> : lead}
      {rest}
    </View>
  );
}

export function Heading({ children, theme }: { children: string; theme: Theme }) {
  return <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{children}</Text>;
}

/** Points and steps with their mark hanging beside them, a step's number in a badge. */
export function Points({ points, theme, color, small }: { points: Point[]; theme: Theme; color?: string; small?: boolean }) {
  return (
    <View style={styles.points}>
      {points.map((p, i) => (
        <View key={i} accessible accessibilityLabel={p.mark ? `Step ${p.mark}: ${p.text}` : p.text} style={styles.pointRow}>
          {p.mark ? (
            <View style={[styles.stepBadge, { backgroundColor: color ?? theme.tint }]}>
              <Text maxFontSizeMultiplier={1.4} style={[styles.stepNumber, { color: color ? theme.surface : theme.onTint }]}>{p.mark}</Text>
            </View>
          ) : <View style={[styles.bullet, small && styles.bulletSmall, { backgroundColor: color ?? theme.brand }]} />}
          <Text style={[small ? styles.small : styles.body, styles.grow, { color: theme.text }]}>{p.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** Text as written, except that a body written as a list is drawn as one. */
function Prose({ text, color, theme }: { text: string; color: string; theme: Theme }) {
  const list = listed(text);
  if (!list) return <Text style={[styles.body, { color }]}>{text}</Text>;
  return (
    <View style={styles.gapSmall}>
      {list.lead.map(l => <Text key={l} style={[styles.body, { color }]}>{l}</Text>)}
      <Points points={list.points} theme={theme} />
    </View>
  );
}

/**
 * The answer itself. `panel`: it is the whole answer, so it gets the subject's color and picture; otherwise it introduces
 * a list and is plain text on the page. As on the web, a producer's one supporting line stands in for its long body.
 */
export function SummaryBlock({ block, panel, counted, later, ...props }: { block: Block<'SUMMARY'>; panel?: boolean; counted?: boolean; /** Not the first in its answer. */ later?: boolean } & BlockProps) {
  const theme = useTheme();
  // Files nobody has checked yet are the usual state of a document list, not a warning.
  const plainFiles = block.id === 'document-lookup-summary' && !(block.chips ?? []).some(c => /\b(?:review|expired)\b/i.test(c.label));
  const tone = toneColor(theme, plainFiles ? 'DEFAULT' : block.tone);
  // The list under it marks what is urgent, item by item.
  const mark = counted ? null : markFor(theme, tone);
  const full = block.headline?.trim() || block.title;
  // "Washer Dryer — Plan to replace soon": the subject names the panel, the verdict is the headline.
  const [, subject, verdict] = (panel && /^(.{2,40}?) — (.+)$/.exec(full)) || [null, null, full];
  // A headline carries no full stop; one that is really a paragraph keeps its own.
  const headline = sentences(verdict).length === 1 ? verdict.replace(/([^.])\.$/, '$1') : verdict;
  const size = later || headline.length > 90 ? styles.headlineSmall : headline.length > 44 ? styles.headlineMedium : null;
  const icon = iconFor(full, 'home');
  const tint = iconTint(theme, icon);
  const cleanRefiCopy = (text: string) => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return text
      .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y: string, m: string, d: string) => {
        const mo = months[Number(m) - 1];
        return mo ? `${mo} ${Number(d)}, ${y}` : `${y}-${m}-${d}`;
      })
      .replace(/(\d+\.\d*?[1-9])0+%/g, '$1%')
      .replace(/(\d+)\.0+%/g, '$1%')
      .replace(/\b(\d+(?:\.\d+)?)pp\b/g, '$1 percentage points');
  };
  const isRefiCopy = /^refinance-|^rate-history|^mortgage-rate|^document-lookup-summary$/i.test(block.id) || /\b\d+\.\d+pp\b|\b\d+\.\d{2}0%\b/.test(`${full} ${block.body}`);
  const polishedHeadline = (isRefiCopy ? cleanRefiCopy(headline) : headline)
    .replace(/^1 blocker remain\b/i, '1 blocker remains')
    .replace(/^No confirmed contract revision is recorded yet$/i, 'No purchase contract recorded yet');
  const displayHeadline = polishedHeadline;
  const displayActions = block.actions.map(a => (/^Start a revision$/i.test(a.label) ? { ...a, label: 'Add purchase contract' } : a));
  // Bullets say the answer point by point; the body beside them says it again (as on the web).
  const said = block.supportLine?.trim() || (block.bullets?.length ? null : block.body);
  const rest = withoutLead(said, full);
  const rawLine = isNews(rest, full, headline) ? rest : null;
  // When 0 rooms exist, avoid telling the user to "select a room" or "add to an empty room".
  const brandedLine = rawLine ? brandCopy(isRefiCopy ? cleanRefiCopy(rawLine) : rawLine) : rawLine;
  const line = brandedLine && /^0 rooms?\b/i.test(headline) && /select a room/i.test(brandedLine)
    ? 'Add your first room to organize appliances, warranties, and tasks by space.'
    : brandedLine;
  const quiet = !panel && !!(block.supportLine?.trim() || block.bullets?.length);
  const worded = block.id === 'document-lookup-summary' ? (block.chips ?? []).flatMap(c => { const label = documentWords(c.label); return label ? [{ ...c, label }] : []; }) : block.chips ?? [];
  const chips = counted ? [] : worded.filter(c => !`${full} ${line ?? ''}`.toLowerCase().includes(c.label.toLowerCase()) && !/^0\s+due\b/i.test(c.label.trim()));
  const isEmptyState = /^no .*(?:has been recorded|has been imported|recorded (?:for this home )?yet|available to classify|currently in negotiation|generated yet)|has not been (?:recorded|scheduled) yet$/i.test(headline);
  const neutralPanel = isEmptyState || (block.tone !== 'POSITIVE' && block.tone !== 'CRITICAL');
  const showWarningMark = !!mark && !subject && !isEmptyState;
  const statusBoardMatch = block.id === 'status-board-summary' ? /(\d+)\s+need action,\s*(\d+)\s+to monitor,\s*(\d+)\s+in good shape/i.exec(displayHeadline) : null;
  const healthCategory = block.id === 'status-board-summary' ? { label: 'EQUIPMENT HEALTH', icon: 'wrench' as IconName, color: theme.brand }
    : /^oracle-|^appliance-oracle/i.test(block.id) || /\bappliances? analyzed\b/i.test(displayHeadline) ? { label: 'APPLIANCE ORACLE', icon: 'alert' as IconName, color: theme.caution }
    : /^refinance-/i.test(block.id) ? { label: 'REFINANCE RADAR', icon: 'dollar' as IconName, color: theme.brand }
    : /^ownership-cost/i.test(block.id) ? { label: 'OWNERSHIP COSTS', icon: 'dollar' as IconName, color: theme.brand }
    : null;
  const statusTotal = statusBoardMatch ? Number(statusBoardMatch[1]) + Number(statusBoardMatch[2]) + Number(statusBoardMatch[3]) : 0;
  const closingBlockerMatch = block.id === 'buyer-closing-day-summary' ? /\b(\d+)\s+blockers?\s+remains?\b/i.exec(displayHeadline) : null;
  const closingItemsMatch = block.id === 'buyer-closing-day-summary' && line ? /\b(\d+)\s+things?\s+(?:is|are)\s+still\s+needed\b/i.exec(line) : null;
  return (
    <View style={panel ? [styles.panel, { backgroundColor: neutralPanel ? theme.surface : tint.bg }, neutralPanel && { borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border }, neutralPanel && lift(theme)] : styles.summary}>
      {panel ? <View style={[styles.panelArt, { backgroundColor: neutralPanel ? theme.subtle : theme.surface }]}>{/* With no subject to name beside it, the mark is the picture (except ordinary empty states, which keep a neutral subject icon). */}
        <Icon name={showWarningMark ? mark : icon} size={48} color={showWarningMark ? tone : tint.fg} strokeWidth={1.4} /></View> : null}
      <View style={panel ? styles.panelHead : null}>
      {healthCategory && !subject ? (
        <View style={[styles.healthCategoryRow, panel && styles.besideArt]}>
          <Icon name={healthCategory.icon} size={13} color={healthCategory.color} />
          <Text style={[styles.healthCategoryText, { color: healthCategory.color }]}>{healthCategory.label}</Text>
        </View>
      ) : null}
      {subject ? (
        <View style={[styles.inline, styles.besideArt]}>
          {mark ? <Icon name={mark} color={tone} size={20} /> : null}
          <Text style={[styles.small, styles.bold, styles.shrink, { color: tint.fg }]}>{subject}</Text>
        </View>
      ) : null}
      <View style={styles.marked}>
        {mark && !panel ? <View style={styles.headMark}><Icon name={mark} color={tone} size={26} /></View> : null}
        <Text accessibilityRole="header" accessibilityLabel={full} style={[styles.headline, size, styles.shrink, panel && styles.besideArt, { color: theme.text }]}>{displayHeadline}</Text>
      </View>
      </View>
      {statusBoardMatch ? (
        <View style={styles.statusBoardKpiWrap}>
          <View style={styles.refiStrip}>
            {[
              { label: 'ACTION', value: statusBoardMatch[1], color: Number(statusBoardMatch[1]) > 0 ? theme.caution : theme.muted },
              { label: 'MONITOR', value: statusBoardMatch[2], color: Number(statusBoardMatch[2]) > 0 ? theme.info : theme.muted },
              { label: 'GOOD', value: statusBoardMatch[3], color: Number(statusBoardMatch[3]) > 0 ? theme.positive : theme.muted },
            ].map(stat => (
              <View key={stat.label} accessible accessibilityLabel={`${stat.label}: ${stat.value}`} style={[styles.refiStat, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: stat.color }]} />
                  <Text style={[styles.microLabel, { color: theme.muted }]}>{stat.label}</Text>
                </View>
                <Text style={[styles.kpiHeroValue, { color: theme.text }]}>{stat.value}</Text>
              </View>
            ))}
          </View>
          {statusTotal > 0 ? (
            <View style={[styles.stackedBar, { backgroundColor: theme.subtle }]}>
              {Number(statusBoardMatch[1]) > 0 ? <View style={[styles.stackedSlice, { flex: Number(statusBoardMatch[1]), backgroundColor: theme.caution }]} /> : null}
              {Number(statusBoardMatch[2]) > 0 ? <View style={[styles.stackedSlice, { flex: Number(statusBoardMatch[2]), backgroundColor: theme.info }]} /> : null}
              {Number(statusBoardMatch[3]) > 0 ? <View style={[styles.stackedSlice, { flex: Number(statusBoardMatch[3]), backgroundColor: theme.positive }]} /> : null}
            </View>
          ) : null}
        </View>
      ) : null}
      {line ? <Prose text={line} color={quiet ? theme.muted : theme.text} theme={theme} /> : null}
      {closingBlockerMatch && closingItemsMatch ? (
        <View style={styles.chips}>
          <Text style={[styles.chip, styles.bold, { color: theme.caution, backgroundColor: theme.caution + '18' }]}>
            {closingBlockerMatch[1]} critical {closingBlockerMatch[1] === '1' ? 'blocker' : 'blockers'}
          </Text>
          <Text style={[styles.chip, { color: theme.muted, backgroundColor: theme.surface }]}>
            {closingItemsMatch[1]} checklist {closingItemsMatch[1] === '1' ? 'item' : 'items'}
          </Text>
        </View>
      ) : null}
      {chips.length ? (
        <View style={styles.chips}>
          {chips.map(chip => (
            <Text key={chip.label} style={[styles.chip, { color: toneColor(theme, chip.tone), backgroundColor: theme.surface }]}>{readable(chip.label)}</Text>
          ))}
        </View>
      ) : null}
      {block.bullets?.filter(b => !/^(?:0 tasks\b|no priority tasks\b)/i.test(b.body.trim())).map((bullet, i) => (
        <View key={i} accessible accessibilityLabel={[bullet.label, bullet.body].filter(Boolean).join(': ')} style={[styles.point, { borderColor: panel ? tint.fg : theme.brand }]}>
          {bullet.label ? <Text style={[styles.body, styles.bold, { color: theme.text }]}>{bullet.label}</Text> : null}
          <Text style={[styles.body, { color: theme.text }]}>{bullet.body}</Text>
        </View>
      ))}
      <OpenConsidered said={block.body} />
      {block.id === 'community-summary' && noTownFeed(full) ? <Btn theme={theme} wide kind={block.actions.some(a => a.style === 'PRIMARY') ? 'quiet' : 'primary'} label="Find my town’s website" hint="Opens USA.gov, the federal list of local government sites" onPress={openTownSites} /> : null}
      {/^no upgrade options yet$/i.test(headline) && !block.actions.length ? (
        <Btn theme={theme} wide kind="primary" label="Ask repair vs. replace" disabled={!!props.busy || props.pendingUnsupported}
          onPress={() => props.onAsk({ message: 'Should I repair or replace my water heater?', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } })} />
      ) : null}
      {line && /\b\d+ home details? still need review\b/i.test(line) && !block.actions.length ? (
        <Btn theme={theme} wide kind="primary" label="Add missing details" disabled={!!props.busy || props.pendingUnsupported}
          onPress={() => props.onAsk({ message: 'Help me fill in my home details', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } })} />
      ) : null}
      {block.id === 'buyer-plan-status-summary' && !block.actions.length && /closing plan|pre-close|next before closing/i.test(`${full} ${block.body}`) ? (
        <View style={styles.rowActions}>
          <Btn theme={theme} kind="primary" label="See deadlines" disabled={!!props.busy || props.pendingUnsupported}
            onPress={() => props.onAsk({ message: 'What is due before closing?', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'BUYER_DEADLINES' } })} />
          <Btn theme={theme} kind="secondary" label="Closing checklist" disabled={!!props.busy || props.pendingUnsupported}
            onPress={() => props.onAsk({ message: 'What do I need for closing day?', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'BUYER_CLOSING_DAY_READINESS' } })} />
        </View>
      ) : null}
      {/^Purchase financing has not been recorded yet$/i.test(headline) && !block.actions.length ? (
        <Btn theme={theme} wide kind="primary" label="Review loan estimates" disabled={!!props.busy || props.pendingUnsupported}
          onPress={() => props.onAsk({ message: 'Show my loan estimates', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'BUYER_LOAN_ESTIMATES' } })} />
      ) : null}
      <Actions actions={displayActions} raised={panel} {...props} />
    </View>
  );
}

/** An answer that says where to add the homes someone might buy also opens it. */
function OpenConsidered({ said }: { said: string }) {
  const theme = useTheme();
  const open = useOpenConsidered();
  return open && mentionsHomes(said) ? <Btn theme={theme} kind="primary" label="Homes I’m considering" hint="Add a home, or change one" onPress={open} /> : null;
}

const KIND_ICON: Record<string, IconName> = {
  MAINTENANCE_TASK: 'wrench', INVENTORY_ITEM: 'box', INVENTORY_ROOM: 'sofa', PROPERTY_RECORD: 'document', HOME_REPORT_EXPORT: 'document', WARRANTY: 'shield',
  INSURANCE_POLICY: 'shield', GUIDANCE_JOURNEY: 'calendar', HOME_EVENT: 'calendar', COMMUNITY_EVENT: 'calendar',
};
const itemIcon = (item: GroupedListItem): IconName => item.meta.some(m => /^Joined /.test(m)) ? 'face' : (item.entityType === 'PROPERTY_RECORD' || item.entityType === 'DOCUMENT') ? 'document' : iconFor(item.title, KIND_ICON[item.entityType ?? ''] ?? 'home');

/** Confirm/edit/dismiss row controls are not offered as buttons here: the confirmation card owns those steps. */
const offered = (item: GroupedListItem) => (item.actions ?? []).filter(a => a.interactionType !== 'CONFIRM' && a.interactionType !== 'EDIT_PROPOSAL');

/** Rows that are an inspection finding: in the inspection's own list, and while buying. */
const FINDINGS = new Set(['INSPECTION_FINDING', 'BUYER_INSPECTION_FINDING']);

/** Everything about one row and what can be done with it. */
function ItemSheet({ sheet, ...rest }: Omit<ItemSheetProps, 'sheet'> & { sheet: ReturnType<typeof useSheet> }) {
  return <Sheet sheet={sheet} label={displayTitle(rest.item.title)}><ItemSheetBody sheet={sheet} {...rest} /></Sheet>;
}

type ItemSheetProps = { item: GroupedListItem; near?: string[]; /** The row's own picture, when its words alone don't give it. */ icon?: IconName; sheet: Pick<ReturnType<typeof useSheet>, 'close'>; /** The row's own record, which says its facts and has the main button. */ children?: ReactNode } & BlockProps;

/** Sends one of an item card's own questions. */
const askOf = (ask: ItemCardAsk, sourceExecutionId: string) =>
  ({ message: ask.message, launchContext: { surface: 'MOBILE_ASK' as const, sourceExecutionId, operationId: ask.operationId, entityType: ask.entityType, entityId: ask.entityId } });

function safeEventHref(href: string | null | undefined): { url: string; host: string } | null {
  if (!href) return null;
  try {
    const parsed = new URL(href.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.replace(/^www\./i, '');
    return { url: parsed.toString(), host };
  } catch {
    return null;
  }
}

/** Actionable buttons inside the Event Detail bottom sheet for a community event. */
function CommunityEventActions({ item, close }: { item: GroupedListItem; close(then?: () => void): void }) {
  const theme = useTheme();
  const link = safeEventHref(item.href);
  // meta format from communityUpdates.handler: [date, "Venue · City, ST", category, source]
  const location = item.meta.find(m => /·|, [A-Z]{2}\b/.test(m)) ?? item.meta[1] ?? null;
  const openEvent = () => { if (link) close(() => { void Linking.openURL(link.url); }); };
  const openDirections = () => {
    if (!location) return;
    const q = encodeURIComponent(location.replace(/\s*·\s*/g, ', '));
    const url = Platform.OS === 'ios' ? `https://maps.apple.com/?q=${q}` : `https://maps.google.com/?q=${q}`;
    close(() => { void Linking.openURL(url); });
  };
  const shareEvent = () => {
    const lines = [displayTitle(item.title), ...item.meta.slice(0, 2), link?.url].filter(Boolean).join('\n');
    void Share.share({ message: lines, ...(link ? { url: link.url } : {}) });
  };
  return (
    <View style={styles.tight}>
      {link ? <Btn theme={theme} wide kind="primary" label={`Open on ${link.host}`} hint="Opens the event page in your browser" onPress={openEvent} /> : null}
      <View style={styles.rowActions}>
        {location ? <Btn theme={theme} label="Directions" hint={`Opens maps for ${location}`} onPress={openDirections} /> : null}
        <Btn theme={theme} label="Share event" onPress={shareEvent} />
      </View>
    </View>
  );
}

/** Resolve the current task link by ID. A task title or room name cannot identify an appliance. */
function TaskItem({ home, taskId, before, ...props }: BlockProps & {
  home: string; taskId: string; before(run: () => void): void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<{ itemId: string | null } | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    api.ask.taskItem(home, taskId, request.signal).then(
      itemId => { if (!request.signal.aborted) setLink({ itemId }); },
      () => { if (!request.signal.aborted) setLink('failed'); },
    );
    return () => request.abort();
  }, [home, taskId, attempt]);
  const state = useItemCard(home, open && link && link !== 'failed' ? link.itemId : null);
  if (link === 'failed') return <Btn theme={theme} label="Retry linked item lookup" onPress={() => { setLink(null); setAttempt(n => n + 1); }} />;
  if (!link?.itemId) return null;
  return <>
    <Btn theme={theme} label={open ? 'Hide item details' : 'View linked item'} onPress={() => setOpen(v => !v)} />
    {state?.kind === 'loaded' ? <Text accessibilityRole="header" style={[styles.rowTitle, { color: theme.text }]}>{state.card.name}</Text> : null}
    {state?.kind === 'absent' ? <Text style={[styles.small, { color: theme.muted }]}>Item details unavailable.</Text>
      : state ? <ItemCard state={state} propertyId={home} busy={props.busy || props.pendingUnsupported}
        onAsk={ask => before(() => props.onAsk(askOf(ask, props.executionId)))} /> : null}
  </>;
}

/** Only while the sheet is up, so an item's card is read when someone opens it and is never old. */
function ItemSheetBody({ item, sheet, near, icon, hideMissing, afterButtons, children, ...props }: ItemSheetProps & { hideMissing?: boolean; afterButtons?: ReactNode }) {
  const theme = useTheme();
  const home = useUploadHome();
  const [boardItemId, setBoardItemId] = useState<string | null>(null);
  useEffect(() => {
    if (!home || item.entityType !== 'STATUS_BOARD_ITEM') { setBoardItemId(null); return; }
    const request = new AbortController();
    api.ask.statusBoardItem?.(home, item.id, request.signal).then(
      id => { if (!request.signal.aborted) setBoardItemId(id); },
      () => { if (!request.signal.aborted) setBoardItemId(null); },
    );
    return () => request.abort();
  }, [home, item.entityType, item.id]);
  const cardItemId = item.entityType === 'INVENTORY_ITEM' ? item.id : item.entityType === 'STATUS_BOARD_ITEM' ? boardItemId : null;
  const state = useItemCard(home, cardItemId);
  const card = state?.kind === 'loaded' ? state.card : null;
  const said = card ? cardMessages(card) : null;
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  // A purchase task and an inspection finding are read from this home's own records; of another home, the row says all there is.
  const here = home && (!props.propertyId || home === props.propertyId) ? home : null;
  const task = usePurchaseTask(here, item.entityType === 'BUYER_TASK' ? item.id : null);
  const finding = useFinding(here, FINDINGS.has(item.entityType ?? '') ? item : null);
  const live = finding?.kind === 'loaded' ? finding.value.finding : null;
  const focus = useContext(TaskFocusContext);
  useEffect(() => {
    if (here && item.entityType === 'BUYER_TASK') focus?.({ home: here, executionId: props.executionId, taskId: item.id, title: item.title });
  }, [focus, here, item.entityType, item.id, item.title, props.executionId]);
  // The task's own sheet has its buttons; a finding offers only what it still allows.
  const own = task ? [] : offered(item).filter(a => !said?.has(a.message) && finding?.kind !== 'gone' && (!live || findingAllows(a.id, live)));
  // A task someone may change can also have its reminders put off.
  const change = item.entityType === 'MAINTENANCE_TASK' ? own.find(a => a.operationId === 'MAINTENANCE_TASK_UPDATE') : undefined;
  const at = own.findIndex(a => a === change) + 1;
  const actions = change ? [...own.slice(0, at), { ...change, id: 'snooze', label: 'Snooze a week', message: SNOOZE_TASK_MESSAGE, style: 'SECONDARY' as const }, ...own.slice(at)] : own;
  // With nothing recorded there is nothing to review yet: adding it leads.
  const add = item.entityType === 'OWNERSHIP_COST_CATEGORY' && item.status === 'MISSING' ? actions.find(a => a.id === 'ownership-cost-expense-add') : undefined;
  const leads = (a: (typeof actions)[number]) => (add ? a === add : a.style === 'PRIMARY' && (!children || item.entityType === 'INVENTORY_ROOM'));
  const mayDelete = (a: (typeof actions)[number]) => REMOVES.test(a.label) && !leads(a);
  const ordered = [...actions.filter(leads), ...actions.filter(a => !leads(a) && !mayDelete(a))];
  // Apart from the rest and last, so it is never the neighbor of Edit.
  const removals = actions.filter(mayDelete);
  // Someone who may edit the warranty may file its paperwork.
  const files = item.entityType === 'WARRANTY' && home && own.some(a => a.operationId === 'WARRANTY_UPDATE');
  // More than three full-width buttons is a wall of them: the main one leads and the rest share lines.
  const few = ordered.length <= 3;
  const button = (compact: boolean) => (action: (typeof ordered)[number]) => (
    <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)} primary={leads(action)} compact={compact}
      busy={props.busy} onAsk={props.onAsk} before={run => sheet.close(run)} />
  );
  // From a coverage review the question is its cover: that answer and its warranties come before the rest of the record.
  const forCover = actions.some(a => a.id === 'edit-item-coverage');
  const buttons = (
    <View style={styles.sheetActions}>
      {ordered.slice(0, few ? undefined : 1).map(button(false))}
      {few ? null : <View style={styles.rowActions}>{ordered.slice(1).map(button(true))}</View>}
      {files ? (
        <EventFile propertyId={home} theme={theme} label="Attach a document" disabled={!!props.busy || props.pendingUnsupported}
          onUploaded={documentId => sheet.close(() => props.onAsk({ message: WARRANTY_FILE_MESSAGE, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'CAPTURE_EVIDENCE_CONFIRM', entityType: 'WARRANTY', entityId: item.id, documentId } }))} />
      ) : null}
      {removals.length ? <View style={[styles.removal, { borderColor: theme.border }]}>
        {removals.map(action => <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)} quiet busy={props.busy} onAsk={props.onAsk} before={run => sheet.close(run)} />)}
      </View> : null}
    </View>
  );
  return (
    <>
      <View style={styles.sheetHead}>
        {item.entityType === 'INVENTORY_ROOM' ? <View style={styles.sheetArt}><RoomArt name={item.title} kind={item.meta?.[0]} height={60} width={76} /></View> : <IconTile name={icon ?? itemIcon(item)} size={54} />}
        <Text accessibilityRole="header" style={[styles.sheetTitle, item.title.length > 70 && styles.sheetTitleLong, { color: theme.text }]}>{displayTitle(item.title)}</Text>
      </View>
      {item.description && !(card && /^Missing: /.test(item.description)) && !(task?.kind === 'loaded' && task.value.description) && !live ? <Prose text={brandCopy(item.description)} color={theme.text} theme={theme} /> : null}
      {state ? <View style={styles.tight}>
        {card?.about.length ? <Text style={[styles.small, { color: theme.muted }]}>{card.about.join(' · ')}</Text> : null}
        {state?.kind === 'loading' ? null : <Details item={item} near={card ? [...(near ?? []), ...rowDetails(item, near).filter(line => saidByCard(card, line))] : near} />}
      </View> : children || task?.kind === 'loaded' || live ? null : <Details item={item} near={near} />}
      {state?.kind === 'absent' && !actions.length ? <Text style={[styles.body, { color: theme.text }]}>There’s nothing more to show for this item yet.</Text> : null}
      {forCover ? buttons : null}
      {state && home ? <ItemCard state={state} propertyId={home} busy={props.busy} coverFirst={forCover} hideMissing={hideMissing} onAsk={ask => sheet.close(() => props.onAsk(askOf(ask, props.executionId)))} /> : null}
      {children}
      {task && here ? <PurchaseTaskDetail state={task} home={here} item={item} disabled={!!props.busy || props.pendingUnsupported}
        ask={(message, operationId) => sheet.close(() => props.onAsk({ message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId, entityType: 'BUYER_TASK', entityId: item.id } }))} /> : null}
      {finding ? <FindingDetail state={finding} /> : null}
      {home && item.entityType === 'MAINTENANCE_TASK' && (!props.propertyId || home === props.propertyId) ? (
        <TaskItem key={home + ':' + item.id} home={home} taskId={item.id} before={run => sheet.close(run)} {...props} />
      ) : null}
      {item.howTo ? <HowToSteps howTo={item.howTo} /> : null}
      {item.entityType === 'COMMUNITY_EVENT' ? <CommunityEventActions item={item} close={sheet.close} /> : null}
      {item.warnings?.map(w => <Text key={w} style={[styles.small, { color: theme.caution }]}>{w}</Text>)}
      {forCover ? null : buttons}
      {afterButtons}
    </>
  );
}

const brandCopy = (text: string) => text.replace(/ ?Review handoff in Purchase tools\./, ' Purchase tasks still open hold up the move to your regular home care. Finish each one or mark it not needed.').replace(/\ball findings are already dispositioned\b/i, 'you’ve already reviewed all available findings').replace(/\bAsk (will|compares|found)\b/g, 'Cozy $1').replace(/\b(?:Service Price Radar|Project Tracker|HOA Compliance)\b/g, 'Cozy');

/** About two lines of a row, at the usual text size. */
const CUT = 70;
const isDated = (detail: string) => /\b(?:due|overdue|expire[sd]?|renews?|ends?|until)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d/i.test(detail);

/** A row's facts, with the timing in its tone's color. */
function Details({ item, near, lines }: { item: GroupedListItem; near?: string[]; lines?: number }) {
  const theme = useTheme();
  const said = rowDetails(item, near);
  // A line that will be cut short starts with the date: that is what the row is read for.
  const details = lines && said.join(' · ').length > CUT ? wholeFacts([...said.filter(isDated), ...said.filter(d => !isDated(d))], CUT) : said;
  if (!details.length) return null;
  const toned = item.timingLabel && item.tone && item.tone !== 'DEFAULT' ? item.timingLabel : null;
  return (
    <Text numberOfLines={lines} style={[styles.small, { color: theme.muted }]}>
      {details.map((detail, i) => (
        <Text key={detail} style={detail === toned ? [styles.bold, { color: toneColor(theme, item.tone) }] : isLate(detail) ? [styles.bold, { color: theme.critical }] : /^blocks closing$/i.test(detail) ? [styles.bold, { color: theme.caution }] : null}>{i ? ' · ' : ''}{detail}</Text>
      ))}
    </Text>
  );
}

/** Longer than a row shows: the rest is in the row's sheet. */
const LONG = 110;
/** A row whose only action is to choose or open it does that when pressed; a sheet in between would only ask again. */
const OPENS = /^(?:choose|select|open|view|see|show|continue)\b/i;
/** These start or read something and change nothing yet. The same words on an action that changes a record keep their sheet. */
const BEGINS = /^(?:start|review)\b/i;
/** Filling in part of the home record opens a form that is reviewed before anything is saved. */
const goesStraight = (action: { label: string; interactionType?: string | null; operationId?: string | null }) => action.operationId === 'PROPERTY_CONTEXT_AREA_CAPTURE' || action.label === 'Set up plan' || OPENS.test(action.label) || (BEGINS.test(action.label) && !!action.interactionType && action.interactionType !== 'MUTATE_RECORD');

/** The answer is one item someone asked to see: its card is here, not behind one more tap. */
const inPlace = { close: (then?: () => void) => then?.() };
function OneItem({ item, said, ...props }: { item: GroupedListItem; said?: string[] } & BlockProps) {
  const theme = useTheme();
  const hideMissing = !!said?.some(s => /\bnot (?:added|recorded) yet:/i.test(s));
  return <Card theme={theme}><ItemSheetBody item={item} sheet={inPlace} hideMissing={hideMissing} {...props} /></Card>;
}

function ListRow({ item, document, first, lone, near = [], shared = [], summaryActions, ...props }: {
  item: GroupedListItem; first?: boolean; /** A list of files: a row opens its current record. */ document?: boolean;
  /** The only row of its list: its one button stays with it. */
  lone?: boolean;
  /** Headings around the row, which it need not say again. */
  near?: string[];
  /** What every row here says. Left out of the row when its sheet can say it. */
  shared?: string[];
  /** Action labels already shown on the summary above, so a lone row doesn't repeat them. */
  summaryActions?: string[];
} & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const dealt = useQuickMark(props.executionId, item.id);
  const doc = document ? documentRef(item) : null;
  const readFile = useReadFile();
  const picture = document ? documentIcon(near[0]) : itemIcon(item);
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const actions = offered(item);
  const ours = useUploadHome();
  // Its own record opens, whoever reads it.
  const record = !!ours && (!props.propertyId || ours === props.propertyId) && (item.entityType === 'BUYER_TASK' || (FINDINGS.has(item.entityType ?? '') && !!item.parentId));
  const title = item.entityType === 'HOME_UPGRADE_SCENARIO' ? titleUnder(displayTitle(item.title), near[0]) : displayTitle(item.title);
  // A row is read; what can be done with it is in its sheet. The same buttons on every row would bury the list.
  const inline = lone && actions.length === 1 && !doc && !record && !summaryActions?.includes(actions[0].label.trim().toLowerCase());
  const all = rowDetails(item, near);
  const long = Math.max(item.title.length, item.description?.length ?? 0, all.join(' · ').length) > LONG;
  const only = actions.length === 1 && !inline && !doc && !record && goesStraight(actions[0]) ? itemActionSupport(actions[0], item, context) : null;
  const direct = only?.kind === 'ask' ? only.request : null;
  // An item of the home always opens: its card is there even for someone who can change nothing.
  const card = !!ours && (item.entityType === 'INVENTORY_ITEM' || item.entityType === 'MAINTENANCE_TASK');
  // A forecast or community event row opens every time so tapping reveals full details and actions.
  const opens = !!doc || card || record || item.entityType === 'MAINTENANCE_FORECAST' || item.entityType === 'COMMUNITY_EVENT' || (!inline && (actions.length > 0 || long));
  const around = opens && !direct ? [...near, ...shared] : near;
  const details = rowDetails(item, around);
  const tall = !!item.description || details.length > 2 || title.length > 48;
  // Cut short only where pressing the row shows the rest.
  const cut = opens && !direct ? 2 : undefined;
  const steps = rowProgress(item);
  const description = item.description ? brandCopy(item.description) : item.description;
  const completeAction = item.entityType === 'MAINTENANCE_TASK'
    ? actions.find(a => a.operationId === 'MAINTENANCE_TASK_COMPLETE' || /\b(?:mark.*done|mark.*complete|complete task)\b/i.test(a.label))
    : undefined;
  const completeSupport = completeAction ? itemActionSupport(completeAction, item, context) : null;
  const quickComplete = completeSupport?.kind === 'ask' ? completeSupport.request : null;
  const isCoveragePass = item.entityType === 'INSURANCE_POLICY' || item.entityType === 'WARRANTY';
  // Calendar date-block badge (e.g. "JAN" / "4") for Community Events.
  const eventDateMatch = item.entityType === 'COMMUNITY_EVENT'
    ? /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\b/i.exec([item.timingLabel, ...item.meta].filter(Boolean).join(' '))
    : null;
  const leadingTile = eventDateMatch ? (
    <View style={[styles.dateTile, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={[styles.dateTileHead, { backgroundColor: theme.brand }]}>
        <Text style={[styles.dateTileMonth, { color: theme.brandText }]}>{eventDateMatch[1].slice(0, 3).toUpperCase()}</Text>
      </View>
      <Text style={[styles.dateTileDay, NUMS, { color: theme.text }]}>{eventDateMatch[2]}</Text>
    </View>
  ) : quickComplete ? (
    <Pressable accessibilityRole="checkbox" accessibilityLabel={`Mark ${title} done`} accessibilityState={{ checked: false, disabled: !!props.busy }} disabled={!!props.busy}
      onPress={() => { haptics.choose(); props.onAsk(quickComplete); }}
      style={({ pressed }) => [styles.checkRingHit, pressed && styles.pressed]}>
      <View style={[styles.checkRing, { borderColor: theme.brand, backgroundColor: theme.surface }]} />
    </Pressable>
  ) : <IconTile name={picture} />;
  // Wallet-style renewal/expiration countdown badge for Insurance Policies and Warranties.
  const coverageCountdown = (item.entityType === 'INSURANCE_POLICY' || item.entityType === 'WARRANTY') ? (() => {
    const raw = [item.timingLabel, ...item.meta].filter(Boolean).join(' ');
    const m = /\b(renews?|expires?|ends?)\s+(?:on\s+)?([A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4})/i.exec(raw);
    if (!m) return null;
    const target = Date.parse(m[2]);
    if (!Number.isFinite(target)) return null;
    const diff = Math.round((target - Date.now()) / 86_400_000);
    if (diff < 0) return { label: 'Expired', urgent: true };
    if (diff > 90) return null;
    const verb = /^renew/i.test(m[1]) ? 'Renews' : 'Expires';
    return { label: diff === 0 ? `${verb} today` : `${verb} in ${diff}d`, urgent: diff <= 30 };
  })() : null;
  const words = (
    <View style={styles.rowWords}>
      <View style={styles.rowTitleLine}>
        <Text style={[styles.rowTitle, styles.shrink, { color: theme.text }]}>{title}</Text>
        {coverageCountdown ? (
          <View style={[styles.walletPill, { backgroundColor: coverageCountdown.urgent ? theme.caution + '18' : theme.subtle }]}>
            <Text style={[styles.walletPillText, NUMS, { color: coverageCountdown.urgent ? theme.caution : theme.muted }]}>{coverageCountdown.label}</Text>
          </View>
        ) : null}
      </View>
      {description ? <Text numberOfLines={cut} style={[styles.small, { color: theme.text }]}>{cut ? wholeSentences(description, CUT) : description}</Text> : null}
      {steps ? (
        <View style={[styles.rowTrack, { backgroundColor: theme.subtle }]}><View style={[styles.fill, { width: `${(steps.completed / steps.total) * 100}%`, backgroundColor: theme.brand }]} /></View>
      ) : null}
      <Details item={item} near={around} lines={cut} />
      {item.warnings?.map(w => <Text key={w} style={[styles.small, { color: theme.caution }]}>{w}</Text>)}
    </View>
  );
  const spoken = [title, description, ...details, ...(item.warnings ?? [])].filter(Boolean).join(', ');
  const main = [styles.rowMain, tall && styles.rowTall];
  // Dealt with from this list: it stays where it was, so nothing jumps, and says so.
  if (dealt) {
    const text = dealt === 'done' ? 'Done' : 'Snoozed for a week';
    return (
      <View accessible accessibilityLabel={`${title}, ${text}`} style={[styles.row, first ? styles.firstRow : { borderColor: theme.border }]}>
        <View style={main}>
          {dealt === 'done' ? (
            <View style={[styles.checkRingDone, { backgroundColor: theme.positive }]}>
              <Icon name="check" size={14} color={theme.brandText} strokeWidth={2.6} />
            </View>
          ) : <IconTile name="bell" />}
          <View style={styles.rowWords}>
            <Text numberOfLines={2} style={[styles.rowTitle, { color: theme.muted }, dealt === 'done' && styles.struck]}>{title}</Text>
            <Text style={[styles.small, styles.bold, { color: dealt === 'done' ? theme.positive : theme.muted }]}>{text}</Text>
          </View>
        </View>
      </View>
    );
  }
  if (isCoveragePass) {
    const isInsurance = item.entityType === 'INSURANCE_POLICY';
    const bandBg = isInsurance ? theme.tints[0].bg : theme.tints[3].bg;
    const bandFg = isInsurance ? theme.tints[0].fg : theme.tints[3].fg;
    const passStatus = coverageCountdown
      ? coverageCountdown
      : item.status && /active/i.test(item.status)
        ? { label: 'Active', urgent: false }
        : null;
    return (
      <View style={[styles.walletPass, { backgroundColor: theme.surface, borderColor: theme.border }, lift(theme)]}>
        <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint="Shows coverage details and actions"
          disabled={!opens || (!!direct && !!props.busy)} onPress={direct ? () => props.onAsk(direct) : opens ? sheet.open : undefined}
          style={({ pressed }) => [pressed && styles.pressed]}>
          <View style={[styles.walletPassHead, { backgroundColor: bandBg }]}>
            <View style={styles.walletPassHeadLeft}>
              <Icon name="shield" size={15} color={bandFg} />
              <Text style={[styles.walletPassKind, { color: bandFg }]}>{isInsurance ? 'INSURANCE POLICY' : 'WARRANTY'}</Text>
            </View>
            {passStatus ? (
              <View style={[styles.walletPill, { backgroundColor: passStatus.urgent ? theme.caution : theme.surface }]}>
                <Text style={[styles.walletPillText, NUMS, { color: passStatus.urgent ? theme.brandText : bandFg }]}>{passStatus.label}</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.walletPassBody}>
            <View style={styles.rowWords}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>{title}</Text>
              {description ? <Text numberOfLines={2} style={[styles.small, { color: theme.text }]}>{wholeSentences(description, CUT)}</Text> : null}
              <Details item={item} near={around} lines={2} />
            </View>
            {opens ? <Icon name="next" size={18} color={theme.muted} /> : null}
          </View>
        </Pressable>
        {opens && !direct ? <ItemSheet item={item} sheet={sheet} near={near} icon={picture} {...props} /> : null}
      </View>
    );
  }
  return (
    <View style={[styles.row, first ? styles.firstRow : { borderColor: theme.border }]}>
      {opens ? (
        <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint={direct ? actions[0].label : doc ? 'Shows the current record and its file' : item.entityType === 'COMMUNITY_EVENT' ? 'Shows event details and link' : card && item.entityType === 'MAINTENANCE_TASK' ? 'Shows task details and any linked item' : card ? 'Shows its warranty, tasks and details' : actions.length ? 'Shows what you can do' : 'Shows all of it'}
          accessibilityState={{ disabled: !!direct && !!props.busy }} disabled={!!direct && !!props.busy} onPress={direct ? () => props.onAsk(direct) : sheet.open}
          style={({ pressed }) => [main, pressed && styles.pressed]}>
          {leadingTile}{words}<View style={styles.rowEnd}><Icon name="next" size={18} color={theme.muted} /></View>
        </Pressable>
      ) : <View accessible accessibilityLabel={spoken} style={main}>{leadingTile}{words}</View>}
      {inline ? (
        actions.length === 1 ? (
          <View style={styles.loneAction}>
            <ActionButton label={actions[0].label} support={itemActionSupport(actions[0], item, context)}
              primary={actions[0].style === 'PRIMARY'} compact={false} busy={props.busy} onAsk={props.onAsk} />
          </View>
        ) : (
          <View style={[styles.rowActions, styles.underWords]}>
            {actions.map(action => (
              <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)}
                primary={action.style === 'PRIMARY'} compact busy={props.busy} onAsk={props.onAsk} />
            ))}
          </View>
        )
      ) : null}
      {opens && !direct ? <ItemSheet item={item} sheet={sheet} near={near} icon={picture} {...props}>{doc && props.propertyId ? <DocumentDetail propertyId={props.propertyId} doc={doc} onRead={readFile ? id => sheet.close(() => readFile(id)) : undefined} /> : null}</ItemSheet> : null}
    </View>
  );
}

/** Apple Home–style 2-column status tile for inventory appliances & systems. */
function InventoryTile({ item, near = [], ...props }: { item: GroupedListItem; near?: string[] } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const { fontScale } = useWindowDimensions();
  const title = displayTitle(item.title);
  const icon = itemIcon(item);
  const raw = [item.description, item.timingLabel, item.status, ...item.meta].filter(Boolean).join(' ');
  const isPast = /past expected life|replace now|critical/i.test(raw);
  const isWarn = !isPast && (/action needed|monitor|replace soon|missing|expir/i.test(raw) || item.tone === 'CAUTION');
  const dotColor = isPast ? theme.critical : isWarn ? theme.caution : theme.positive;
  const sub = rowDetails(item, near).slice(0, 2).join(' · ') || item.description || '';
  return (
    <>
      <Tap accessibilityRole="button" accessibilityLabel={[title, sub].filter(Boolean).join(', ')} accessibilityHint="Shows warranty, lifespan and details"
        onPress={sheet.open}
        style={({ pressed }) => [styles.homeTile, fontScale > 1.4 && styles.tileWide, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.8 : 1 }, lift(theme)]}>
        <View style={styles.homeTileTop}>
          <IconTile name={icon} size={38} />
          <View style={[styles.homeTileStatus, { backgroundColor: dotColor + '1A' }]}>
            <View style={[styles.homeTileDot, { backgroundColor: dotColor }]} />
            {isPast ? <Text style={[styles.homeTileBadgeText, { color: dotColor }]}>Past life</Text> : null}
          </View>
        </View>
        <View style={styles.homeTileWords}>
          <Text numberOfLines={2} style={[styles.rowTitle, { color: theme.text }]}>{title}</Text>
          {sub ? <Text numberOfLines={1} style={[styles.tiny, { color: theme.muted }]}>{sub}</Text> : null}
        </View>
      </Tap>
      <ItemSheet item={item} sheet={sheet} near={near} icon={icon} {...props} />
    </>
  );
}

/** One choice from a list of them, in a sheet. */
function ChoiceSheet({ sheet, title, options, on, ask }: { sheet: ReturnType<typeof useSheet>; title: string; options: Filters; on(option: Filters[number]): boolean; ask(message: string): void }) {
  const theme = useTheme();
  return (
    <Sheet sheet={sheet} label={title}>
      <Text accessibilityRole="header" style={[styles.sheetTitle, styles.sheetAlone, { color: theme.text }]}>{title}</Text>
      <View accessibilityRole="radiogroup">
        {options.map((o, i) => (
          <Pressable key={o.id} accessibilityRole="radio" accessibilityLabel={o.label} accessibilityState={{ selected: on(o) }}
            onPress={() => { haptics.choose(); return on(o) ? sheet.close() : sheet.close(() => ask(o.message)); }} style={[styles.choice, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
            <Text style={[styles.body, styles.grow, on(o) && styles.bold, { color: theme.text }]}>{o.label}</Text>
            {on(o) ? <Icon name="check" size={20} color={theme.brand} /> : null}
          </Pressable>
        ))}
      </View>
    </Sheet>
  );
}
type Filters = NonNullable<Block<'GROUPED_LIST'>['filters']>;

/** A second way to narrow a list ("All types") is one button beside the first: two rows of filters in one strip read as one, with two lit. */
function FilterMenu({ options, on, ask, off }: { options: Filters; on(option: Filters[number]): boolean; ask(message: string): void; off: boolean }) {
  const theme = useTheme();
  const sheet = useSheet();
  const current = options.find(on) ?? options[0];
  const narrowed = current !== options[0];
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={current.label} accessibilityHint="Shows other choices" accessibilityState={{ disabled: off, selected: narrowed }} disabled={off} onPress={sheet.open}
        style={[styles.filter, styles.inline, { backgroundColor: narrowed ? theme.brand : theme.subtle }]}>
        <Text style={[styles.filterText, { color: narrowed ? theme.brandText : theme.text }]}>{current.label}</Text>
        <Icon name="down" size={14} color={narrowed ? theme.brandText : theme.muted} />
      </Pressable>
      <ChoiceSheet sheet={sheet} title="Show" options={options} on={on} ask={ask} />
    </>
  );
}

/** One way of ordering a list at a time, chosen from a sheet. */
function OrderControl({ order, ask, off }: { order: NonNullable<Block<'GROUPED_LIST'>['filters']>; ask(message: string): void; off: boolean }) {
  const theme = useTheme();
  const sheet = useSheet();
  const current = order.find(o => o.active);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={'Order: ' + (current?.label ?? 'not chosen')} accessibilityHint="Shows other ways to order this list" accessibilityState={{ disabled: off }} disabled={off}
        onPress={sheet.open} style={[styles.inline, styles.order]}>
        <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{current?.label ?? 'Order'}</Text><Icon name="down" size={14} color={theme.brand} />
      </Pressable>
      <ChoiceSheet sheet={sheet} title="Order this list" options={order} on={o => o.active} ask={ask} />
    </>
  );
}

/** The first overdue task, in the order the server gave, with its own actions. */
function FirstUp({ item, ...props }: { item: GroupedListItem } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  return (
    <View style={[styles.hero, { backgroundColor: theme.hero }]}>
      <View style={styles.heroArt}><Icon name={itemIcon(item)} size={92} color={theme.heroMuted} strokeWidth={1.2} /></View>
      <View style={styles.heroWords}>
        <Text style={[styles.small, styles.bold, { color: theme.heroMuted }]}>First up</Text>
        <Text style={[styles.heroTitle, { color: theme.heroText }]}>{item.title}</Text>
        {item.timingLabel ? <Text style={[styles.small, { color: theme.heroMuted }]}>{item.timingLabel}</Text> : null}
      </View>
      <Tap accessibilityRole="button" accessibilityLabel={'Open ' + item.title} accessibilityHint="Shows what you can do" onPress={sheet.open}
        style={({ pressed }) => [styles.heroButton, { backgroundColor: theme.heroText, opacity: pressed ? 0.8 : 1 }]}>
        <Text style={[styles.actionText, { color: theme.hero }]}>Review task</Text>
      </Tap>
      <ItemSheet item={item} sheet={sheet} {...props} />
    </View>
  );
}

/** The room's own tasks, and the way to the list where they can be done or moved. */
function RoomTasks({ status, title = 'To do here', busy, onOpen }: { status: OpenTaskStatus; title?: string; busy?: boolean; onOpen(): void }) {
  const theme = useTheme();
  const shown = status.tasks.slice(0, 5);
  return (
    <View style={styles.roomTasks}>
      {title ? <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.muted }]}>{title}</Text> : null}
      {shown.map(task => (
        <View key={task.id} accessible>
          <Text style={[styles.body, styles.bold, { color: theme.text }]}>{task.title}</Text>
          <Text style={[styles.small, { color: task.state === 'NO_DATE' ? theme.muted : toneColor(theme, task.state === 'OVERDUE' ? 'CRITICAL' : 'CAUTION') }]}>{task.timing}</Text>
        </View>
      ))}
      {status.tasks.length > shown.length ? <Text style={[styles.small, { color: theme.muted }]}>And {status.tasks.length - shown.length} more.</Text> : null}
      <Btn theme={theme} label="Open maintenance list" disabled={busy} onPress={onOpen} />
    </View>
  );
}

function RoomTile({ item, ...props }: { item: GroupedListItem } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const count = item.countLabel ?? item.meta[item.meta.length - 1];
  const { fontScale } = useWindowDimensions();
  const home = useUploadHome();
  const isRoom = item.entityType === 'INVENTORY_ROOM' && !!home && (!props.propertyId || home === props.propertyId);
  const openWalk = useOpenWalk();
  const [inside, setInside] = useState<{ id: string; name: string } | null>(null);
  const status = useRoomStatus(item.id);
  const due = roomStatusWords(status);
  const opens = isRoom || offered(item).length > 0;
  return (
    <>
      <Tap accessibilityRole={opens ? 'button' : undefined} accessibilityLabel={[item.title, count, due?.text].filter(Boolean).join(', ')} accessibilityHint={isRoom ? 'Shows what’s inside' : opens ? 'Shows what you can do' : undefined}
        disabled={!opens} onPress={() => { setInside(null); sheet.open(); }} style={({ pressed }) => [styles.tile, fontScale > 1.4 && styles.tileWide, { backgroundColor: theme.surface }, lift(theme), pressed && styles.pressed]}>
        <View style={styles.tileArt}><RoomArt name={item.title} kind={item.meta?.[0]} /></View>
        <View style={styles.tileWords}>
          <Text style={[styles.rowTitle, { color: theme.text }]}>{item.title}</Text>
          {count ? <Text style={[styles.small, { color: theme.muted }]}>{count}</Text> : null}
          {due ? <Text style={[styles.small, styles.bold, { color: due.tone === 'DEFAULT' ? theme.muted : toneColor(theme, due.tone) }]}>{due.text.replace(', ', '\n')}</Text> : null}
        </View>
      </Tap>
      {opens ? (
        <Sheet sheet={sheet} label={inside?.name ?? displayTitle(item.title)} page={inside?.id} top={inside ? (
          <Pressable accessibilityRole="button" accessibilityLabel={'Back to ' + item.title} onPress={() => setInside(null)} style={[styles.inline, styles.back]}>
            <Icon name="back" size={18} color={theme.brand} /><Text style={[styles.small, styles.bold, { color: theme.brand }]}>{item.title}</Text>
          </Pressable>
        ) : null}>
          {inside ? (
            <>
              <ItemSheetBody item={{ id: inside.id, title: inside.name, entityType: 'INVENTORY_ITEM', meta: [] }} sheet={sheet} {...props} />
            </>
          ) : <ItemSheetBody item={item} sheet={sheet} {...props} afterButtons={isRoom && openWalk && item.actions?.length ? (
            <>
              <Btn theme={theme} wide label="Scan labels in this room" hint="Photograph several appliance labels, then check them together" disabled={props.busy} onPress={() => sheet.close(() => openWalk(item.id))} />
              <ScanSuggestions key={home + ':' + item.id} propertyId={home} roomId={item.id} />
            </>
          ) : null}>
          {isRoom && status?.tasks.length ? <RoomTasks status={status} busy={props.busy} onOpen={() => sheet.close(() => props.onAsk({ message: OPEN_MAINTENANCE, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } }))} /> : null}
          {isRoom ? <RoomContents key={home + ':' + item.id} propertyId={home} roomId={item.id} onOpen={setInside} /> : null}
          </ItemSheetBody>}
        </Sheet>
      ) : null}
    </>
  );
}

const OPEN_MAINTENANCE = 'Show all open maintenance tasks';

/** What is due that belongs to no room, so the rooms never look like the whole picture. Its place is held while that is read, and given up when there is none. */
function WholeHomeTile(props: BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const { status, pending } = useWholeHome();
  const due = roomStatusWords(status ?? undefined);
  if (pending) return <View style={[styles.wholeHome, { backgroundColor: theme.surface }, lift(theme)]}><Skeleton label="Checking tasks for the whole home"><Bone width="42%" height={20} /><Bone width="60%" /></Skeleton></View>;
  if (!status || !due) return null;
  return (
    <>
      <Tap accessibilityRole="button" accessibilityLabel={`Whole home, tasks not in any room, ${due.text}`} accessibilityHint="Shows these tasks" onPress={sheet.open}
        style={({ pressed }) => [styles.wholeHome, styles.wholeHomeRow, { backgroundColor: theme.surface }, lift(theme), pressed && styles.pressed]}>
        <View style={styles.sheetArt}><RoomArt name="Whole home" height={64} width={82} /></View>
        <View style={styles.shrink}>
          <Text style={[styles.rowTitle, { color: theme.text }]}>Whole home</Text>
          <Text style={[styles.small, { color: theme.muted }]}>Tasks not in any room</Text>
          <Text style={[styles.small, styles.bold, { color: due.tone === 'DEFAULT' ? theme.muted : toneColor(theme, due.tone) }]}>{due.text}</Text>
        </View>
      </Tap>
      <Sheet sheet={sheet} label="Whole home">
        <View style={styles.sheetHead}>
          <View style={styles.sheetArt}><RoomArt name="Whole home" height={60} width={76} /></View>
          <Text accessibilityRole="header" style={[styles.sheetTitle, { color: theme.text }]}>Whole home</Text>
        </View>
        {status.tasks.length ? null : <Text style={[styles.body, { color: theme.text }]}>{status.later} {status.later === 1 ? 'task is' : 'tasks are'} due later. Nothing is due in the next 30 days.</Text>}
        <RoomTasks status={status} title={status.tasks.length ? 'Not in any room' : ''} busy={props.busy} onOpen={() => sheet.close(() => props.onAsk({ message: OPEN_MAINTENANCE, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } }))} />
      </Sheet>
    </>
  );
}

function RoomGrid({ stacked, lead, children }: { stacked: boolean; lead?: ReactNode; children: ReactNode }) {
  const home = useUploadHome();
  const tiles = <View style={styles.roomSet}>{home ? lead : null}<View style={[styles.tiles, stacked && styles.tilesStacked]}>{children}</View></View>;
  return home ? <RoomStatuses propertyId={home}>{tiles}</RoomStatuses> : tiles;
}

export function GroupedListBlock({ block, said, summaryActions, ...props }: { block: Block<'GROUPED_LIST'>; said?: string[]; summaryActions?: string[] } & BlockProps) {
  const home = useUploadHome();
  if (block.id === FOCUSED_ACTION_ID) return <FocusedActionBlock block={block} said={said} {...props} />;
  if (isInsurerQuestions(block)) return <InsurerQuestions block={block} {...props} />;
  if (block.id === GUIDANCE_JOURNEY_LIST_ID) return <JourneyListBlock block={block} {...props} />;
  const only = block.id === 'inventory-results' && !block.actions.length && block.sections.length === 1 && block.sections[0].count === 1 ? block.sections[0].items[0] : undefined;
  if (only && home) return <OneItem item={only} said={said} {...props} />;
  if (block.presentation?.pattern === 'BUDGET_BREAKDOWN') return <BudgetBlock block={block} {...props} />;
  return <GenericGroupedList block={block} said={said} summaryActions={summaryActions} {...props} />;
}

/** What to do about one home action, why, and what is known, in one card: its server list repeats the action's name in every section. */
function FocusedActionBlock({ block, said = [], ...props }: { block: Block<'GROUPED_LIST'>; said?: string[] } & BlockProps) {
  const theme = useTheme();
  const only = (id: string) => { const s = block.sections.find(x => x.id === id); return s?.items.length === 1 ? s.items[0] : undefined; };
  const step = only('next-step');
  const why = only('why-it-matters');
  const details = block.sections.find(s => s.id === 'known-details');
  // "Advisory" and "Open" describe the record, not the job.
  const state = step ? rowDetails(step).filter(d => d !== 'Open' && !/^Advisory\b/.test(d)) : [];
  const facts = homeFacts((details?.items ?? []).map(i => ({ label: i.title, value: i.description ?? '' })), said[0] ?? '').filter(f => !state.some(d => d.endsWith(f.value)));
  const reason = why && isNews(why.description, ...said, step?.description) ? why.description : null;
  const doing = step ? [step.title, step.description].filter((t): t is string => isNews(t, ...said)) : [];
  const rest = block.sections.filter(s => s !== details && !(step && s.id === 'next-step') && !(why && s.id === 'why-it-matters'));
  const heading = (text: string) => <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.brand }]}>{text}</Text>;
  return (
    <View style={styles.list}>
      {doing.length || reason || facts.length || state.length ? (
        <Card theme={theme}>
          {doing.length || state.length ? (
            <View style={styles.part}>
              {heading(block.title)}
              {doing.map((text, i) => <Text key={text} style={[styles.body, i === 0 && styles.bold, { color: theme.text }]}>{text}</Text>)}
              {state.length ? <Text style={[styles.small, { color: theme.muted }]}>{state.map(d => d[0].toUpperCase() + d.slice(1)).join(' · ')}</Text> : null}
            </View>
          ) : null}
          {reason ? <View style={styles.part}>{heading('Why this matters')}<Text style={[styles.body, { color: theme.text }]}>{reason}</Text></View> : null}
          {facts.length ? <View style={[styles.facts, styles.part]}>{facts.map(f => <Fact key={f.label + f.value} theme={theme} label={f.label} value={f.value} />)}</View> : null}
        </Card>
      ) : null}
      {rest.map(section => (
        <View key={section.id} style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, styles.inset, { color: theme.muted }]}>{section.title}{section.count > 1 ? ` (${section.count})` : ''}</Text>
          <View style={[styles.rows, { backgroundColor: theme.surface }, lift(theme)]}>
            {section.items.map((item, i) => <ListRow key={item.id} item={item} first={i === 0} lone={section.items.length === 1} near={[section.title]} {...props} />)}
          </View>
        </View>
      ))}
      <Actions actions={block.actions} {...props} />
    </View>
  );
}

/** A strip of filters opens at its start, and moves only as far as it must for the one in use to be seen. */
function useActiveInView() {
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  const { width } = useWindowDimensions();
  const show = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const past = layout.x + layout.width + 16 - width;
    if (past > 0) strip.current?.scrollTo({ x: past + 24, animated: false });
  };
  return [strip, show] as const;
}

/** A strip whose chosen filter is brought to the middle, so it is never left cut off at the edge. */
export function useChosenInView() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const width = useRef(0);
  const places = useRef<Record<string, { x: number; width: number }>>({});
  return {
    ref,
    onLayout: (e: LayoutChangeEvent) => { width.current = e.nativeEvent.layout.width; },
    place: (id: string) => (e: LayoutChangeEvent) => { places.current[id] = e.nativeEvent.layout; },
    show: (id: string) => { const at = places.current[id]; if (at && width.current) ref.current?.scrollTo({ x: centred(at, width.current), animated: true }); },
  };
}

/** The filter in use, counting one just chosen; only one lights up in the group it belongs to. */
const chosen = (filter: { id: string; message: string; active: boolean }, all: Array<{ id: string; message: string }>, refining?: string) => {
  if (!refining) return filter.active;
  if (filter.message === refining) return true;
  // "category-hvac" and "status-all" are separate choices; plain ids ("overdue", "urgent") are all one.
  const group = (id: string) => { const kind = id.split('-')[0]; return kind === 'order' || kind === 'urgency' || all.some(f => f.id === kind + '-all') ? kind : ''; };
  const next = all.find(f => f.message === refining);
  return filter.active && !!next && next.id !== 'clear-all' && group(next.id) !== group(filter.id);
};

/** A filter answered from what is already on the screen. */
export function FilterChip({ label, count, on, press, place }: { label: string; count: number; on: boolean; press(): void; place?: (e: LayoutChangeEvent) => void }) {
  const theme = useTheme();
  return (
    <Pressable onLayout={place} accessibilityRole="button" accessibilityLabel={`${label}, ${count}`} accessibilityState={{ selected: on }} onPress={() => { haptics.choose(); press(); }}
      style={[styles.filter, styles.inline, { backgroundColor: on ? theme.brand : theme.subtle }]}>
      <Text style={[styles.filterText, { color: on ? theme.brandText : theme.text }]}>{label}</Text>
      <Text style={[styles.filterText, styles.count, { color: on ? theme.brandText : theme.muted }]}>{count}</Text>
    </Pressable>
  );
}

function RefineFailed() {
  const theme = useTheme();
  return <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={[styles.small, styles.inset, { color: theme.critical }]}>The list couldn’t be updated. Choose the filter again.</Text>;
}

/** A list with this many rows here can be searched. */
const FIND_FROM = 10;
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** "carrier_59mn7.pdf" is found as typed and as words. */
const fileText = (name: string) => `${name} ${name.replace(/[_.-]+/g, ' ')}`;

const formatIsoDate = (text: string) => {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y: string, m: string, d: string) => {
    const mo = months[Number(m) - 1];
    return mo ? `${mo} ${Number(d)}, ${y}` : `${y}-${m}-${d}`;
  });
};

/** A document list in the app's words, with its rows otherwise as they came. */
const documentBlock = (block: Block<'GROUPED_LIST'>): Block<'GROUPED_LIST'> => ({
  ...block, title: block.title === 'Documents by type' ? 'Your documents' : block.title, description: /^Documents recorded for this property/.test(block.description ?? '') ? undefined : block.description,
  filters: block.filters?.map(f => ({ ...f, label: documentFilterWords(f.label) })),
  sections: block.sections.map(s => ({ ...s, items: s.items.map(item => ({ ...item, title: /^Scan \d{4}-\d{2}-\d{2}\b/.test(item.title) ? formatIsoDate(item.title) : item.title, status: null, meta: [...new Set([...item.meta, item.status === 'NEEDS_REVIEW' ? 'needs review' : ''])].flatMap(m => (m && documentWords(m)) || []) })) })),
});

/** Searches everything in a list, not only the page of it that is here. */
function ListSearch({ title, applied, disabled, ask }: { title: string; applied: string; disabled: boolean; ask(text: string): void }) {
  const theme = useTheme();
  const [text, setText] = useState(applied);
  const term = text.trim().replace(/\s*·\s*/g, ' ').slice(0, 100);
  return (
    <View style={styles.find}>
      <TextInput accessibilityLabel={`Search all of ${title}`} value={text} onChangeText={setText} onSubmitEditing={() => { if (!disabled && term !== applied) ask(term); }} placeholder="Search every deadline by name" placeholderTextColor={theme.muted}
        autoCorrect={false} returnKeyType="search" maxLength={100} style={[styles.findInput, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
      {term !== applied && term ? <View style={styles.inset}><Btn theme={theme} label={`Search for “${term}”`} disabled={disabled} onPress={() => ask(term)} /></View> : null}
      {applied ? <View style={styles.inset}><Btn theme={theme} kind="quiet" label={`Clear search for “${applied}”`} disabled={disabled} onPress={() => ask('')} /></View> : null}
    </View>
  );
}

function GenericGroupedList({ block: given, said, summaryActions, ...props }: { block: Block<'GROUPED_LIST'>; said?: string[]; summaryActions?: string[] } & BlockProps) {
  const [strip, show] = useActiveInView();
  const groupStrip = useChosenInView();
  const theme = useTheme();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const fileList = DOCUMENT_LIST_BLOCK_IDS.has(given.id);
  const block = fileList ? documentBlock(given) : given;
  const documents = fileList && Boolean(props.propertyId);
  const { fontScale } = useWindowDimensions();
  const rooms = block.presentation?.pattern === 'ROOM_MAP';
  // The next page of one section repeats the others, which are in the answer above it.
  const later = block.sections.filter(s => (s.offset ?? 0) > 0);
  const lead = block.id === 'maintenance-groups' && !later.length ? block.sections.find(s => s.id === 'overdue')?.items[0] : undefined;
  // A single section named like its list needs no second heading.
  const single = block.sections.length === 1 ? block.sections[0] : null;
  const repeats = !!single && (!isNews(single.title, block.title) || new RegExp(`\\b${single.title.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(block.title));
  // The tiles show they can be pressed, and the answer above has just said so.
  const rawAbout = rooms ? block.description?.replace(/^Select a room[^.]*\.\s*/, '') : block.description;
  const dupChoose = !!rawAbout && /^choose one\b/i.test(rawAbout.trim()) && !!said?.some(s => /\bchoose one\b/i.test(s));
  const rawDateFilter = !!rawAbout && /^Date filter:.*in [A-Z][a-z]+\/[A-Za-z_ ]+\.?$/i.test(rawAbout.trim());
  const internalHint = !!rawAbout && /^Each choice asks a focused follow-up\b/i.test(rawAbout.trim());
  const cleanedAbout = rawAbout ? rawAbout.replace(/^Page 1 of 1(?:\s*·\s*|$)/i, '').trim() : '';
  const about = cleanedAbout && !dupChoose && !rawDateFilter && !internalHint ? brandCopy(cleanedAbout) : null;
  const split = splitChips(block.filters ?? []);
  const { order } = split;
  // Turning the page is done at the end of what was read, not among the filters.
  const pages = split.narrow.filter(f => /^page-\d+$/.test(f.id));
  const narrow = split.narrow.filter(f => !pages.includes(f));
  const search = listSearch(narrow);
  const { strip: rawChips, menus } = splitGroups(narrow);
  // Keep any "All" chip first so opening a list never auto-scrolls past earlier chips like "Overdue".
  const allChip = rawChips.find(f => /^all$/i.test(f.label));
  const chips = allChip ? [allChip, ...rawChips.filter(f => f !== allChip)] : rawChips;
  const off = !!props.busy || props.pendingUnsupported;
  const refine = (message: string) => {
    setPicked('all');
    (props.onRefine ?? props.onAsk)({ message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } });
  };
  // Overdue and Due soon only hide sections already here, so they answer at once; the other filters need the server.
  const instant = filtersHere(block);
  const [picked, setPicked] = useState<InstantFilter>('all');
  const view = instant ? picked : 'all';
  // A heading with nothing under it is left out, unless there is nothing at all.
  const filled = block.sections.filter(s => s.count > 0 || s.items.length || s.caption);
  // Every row of a coverage review is already here, so its groups can be read one at a time without asking again.
  const groups = block.id === 'coverage-groups' && !narrow.length && filled.length > 1 ? filled : [];
  const [group, setGroup] = useState<string | null>(null);
  const visible = later.length ? later : groups.some(s => s.id === group) ? groups.filter(s => s.id === group) : view === 'all' ? (filled.length ? filled : block.sections) : block.sections.filter(s => s.id === view);
  const held = visible.reduce((n, s) => n + s.items.length, 0);
  const actionsOnTop = block.id === 'buyer-closing-day-remaining' && block.actions.length > 0;
  const findable = !search && !rooms && !later.length && block.id !== 'buyer-closing-day-remaining' && held >= (fileList ? 1 : FIND_FROM);
  const [query, setQuery] = useState('');
  const term = query.replace(/["“”]/g, '').trim().slice(0, 80);
  const words = findable ? plain(term).split(/\s+/).filter(Boolean) : [];
  const finding = words.length > 0;
  // A document is also found by what it is ("receipt"), which its heading says.
  const kindOf = new Map(fileList ? block.sections.flatMap(s => s.items.map(item => [item.id, s.title] as const)) : []);
  const matches = (item: GroupedListItem) => { const text = plain([displayTitle(item.title), kindOf.get(item.id), item.description, ...item.meta, item.fileName && fileText(item.fileName)].filter(Boolean).join(' ')); return words.every(w => text.includes(w)); };
  // Found by the file's own name, which the row does not otherwise show: say so, or it looks like a wrong result.
  const found = (item: GroupedListItem) => {
    if (!finding || !item.fileName) return item;
    const seen = plain([displayTitle(item.title), item.description, ...item.meta].filter(Boolean).join(' '));
    return words.every(w => seen.includes(w)) ? item : { ...item, meta: [`File: ${item.fileName}`, ...item.meta] };
  };
  const total = finding ? visible.reduce((n, s) => n + s.items.filter(matches).length, 0) : 0;
  const unseen = visible.reduce((n, s) => n + Math.max(0, s.count - s.items.length), 0);
  // Narrowed to nothing: the way out is here, not only at the end of a strip that scrolls.
  const clear = !held && !finding ? narrow.find(f => /^clear (?:all )?filters?$/i.test(f.label) || /(?:^|-)clear-all$/.test(f.id)) : undefined;
  const firstUp = !finding && lead && view !== 'due-soon' && offered(lead).length ? lead : undefined;
  const cleanupHome = useUploadHome();
  const staleMaintenanceCount = block.id === 'maintenance-groups' && cleanupHome && (!props.propertyId || cleanupHome === props.propertyId)
    ? (block.sections.find(s => s.id === 'overdue')?.items ?? []).filter(i => (rowOverdueDays(i.timingLabel) ?? 0) >= 90).length
    : 0;
  return (
    <View style={styles.list}>
      {narrow.length ? (
        <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.filters}>
          {menus.map(menu => <FilterMenu key={menu[0].id} options={menu} on={o => chosen(o, block.filters ?? [], props.refining)} ask={refine} off={off} />)}
          {chips.filter(f => f !== clear).map(filter => {
            const here = instant && isInstant(filter.id) ? filter.id : null;
            const active = here && !props.refining ? here === view : chosen(filter, block.filters ?? [], props.refining);
            const still = active || (!here && off);
            const count = here ? instant![here] : filter.count ?? null;
            return (
              <Pressable key={filter.id} onLayout={filter.active ? show : undefined} accessibilityRole="button" accessibilityLabel={count === null ? filter.label : `${filter.label}, ${count}`} accessibilityState={{ selected: active, disabled: still }} disabled={still}
                onPress={() => { if (here) { haptics.choose(); setPicked(here); } else refine(filter.message); }}
                style={[styles.filter, styles.inline, { backgroundColor: active ? theme.brand : theme.subtle }]}>
                <Text style={[styles.filterText, { color: active ? theme.brandText : theme.text }]}>{filter.label}</Text>
                {count === null ? null : <Text style={[styles.filterText, styles.count, { color: active ? theme.brandText : theme.muted }]}>{count}</Text>}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {groups.length ? (
        <ScrollView ref={groupStrip.ref} onLayout={groupStrip.onLayout} horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.filters}>
          {[{ id: null, title: 'All', count: groups.reduce((n, s) => n + s.count, 0) }, ...groups].map(s => (
            <FilterChip key={s.id ?? 'all'} label={s.title} count={s.count} on={s.id === group} press={() => { setGroup(s.id); groupStrip.show(s.id ?? 'all'); }} place={groupStrip.place(s.id ?? 'all')} />
          ))}
        </ScrollView>
      ) : null}
      {props.refineFailed ? <RefineFailed /> : null}
      {/* Under the filters, so choosing one never moves them from under the finger. */}
      <View style={[styles.list, props.refining ? styles.updating : null]}>
      {firstUp ? <FirstUp item={firstUp} {...props} /> : null}
      {staleMaintenanceCount >= 2 && cleanupHome ? (
        <OverdueCleanupBanner propertyId={cleanupHome} staleCount={staleMaintenanceCount} disabled={off}
          onDone={() => props.onAsk({ message: 'Show my maintenance tasks', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'MAINTENANCE_STATUS' } })} />
      ) : null}
      <View style={styles.listHead}>
        <View style={styles.headRow}>
          <View style={styles.shrink}><Heading theme={theme}>{block.title}</Heading></View>
          {order.length ? <OrderControl order={order} ask={refine} off={off} /> : null}
        </View>
        {/* One section is the list: its name reads as the heading's own second line. */}
        {single && !repeats && !rooms && !/^(?:living home record|timeline actions)$/i.test(single.title.trim()) && !(block.description && isFacts(single.items)) ? <Text accessibilityRole="header" style={[styles.small, { color: theme.muted }]}>{single.title}{single.count > 1 ? ` (${single.count})` : ''}</Text> : null}
        {about ? <Intro text={about} /> : null}
        {view === 'all' ? null : (
          <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.muted }]}>
            {instant![view] ? (heldBy(block, view) < instant![view] ? `Showing the first ${heldBy(block, view)} of ${instant![view]}.` : `Showing ${instant![view]} of ${instant!.all}.`) : view === 'overdue' ? 'Nothing in this list is overdue.' : 'Nothing in this list is due in the next 30 days.'} Your next question still covers the full list.
          </Text>
        )}
      </View>
      {actionsOnTop ? <Actions actions={block.actions} {...props} /> : null}
      {search ? <ListSearch key={search.applied} title={block.title} applied={search.applied} disabled={off} ask={text => refine(search.base + (text ? ` · search ${text}` : ''))} /> : null}
      {findable ? (
        <View style={styles.find}>
          <TextInput accessibilityLabel={`Search ${block.title}`} value={query} onChangeText={setQuery} placeholder={fileList ? 'Search by name, type or file name' : 'Search this list'} placeholderTextColor={theme.muted} autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
            style={[styles.findInput, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
          {finding ? (
            <Text accessibilityLiveRegion="polite" style={[styles.small, styles.inset, { color: theme.muted }]}>
              {total ? `${total} found` : `Nothing here matches “${term}”`}{fileList && !total ? '. Names and types are searched, not the words inside a file' : ''}{unseen ? `. ${unseen} more ${unseen === 1 ? 'is' : 'are'} not in this list yet, so ${unseen === 1 ? 'it wasn’t' : 'they weren’t'} searched.` : '.'}
            </Text>
          ) : null}
          {finding && unseen && DOCUMENT_LIST_BLOCK_IDS.has(block.id) ? (
            <View style={styles.inset}><Btn theme={theme} label={`Search all ${held + unseen} for “${term}”`} disabled={off}
              onPress={() => props.onAsk({ message: `Show documents named “${term}”`, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'DOCUMENT_LOOKUP' } })} /></View>
          ) : null}
        </View>
      ) : null}
      {visible.map(section => {
        const rows = section.items.filter(item => item !== firstUp && (!finding || matches(item)));
        if (finding && !rows.length) return null;
        const collapsibleClosing = block.id === 'buyer-closing-day-remaining' && !single;
        const closingSectionAction = collapsibleClosing ? block.actions.find(a =>
          (/before/i.test(section.title) && a.id === 'buyer-setup-closing-before') ||
          (/at closing/i.test(section.title) && a.id === 'buyer-setup-closing-at') ||
          (/appointment/i.test(section.title) && a.id === 'buyer-setup-closing-appointment') ||
          (/title|escrow/i.test(section.title) && a.id === 'buyer-setup-title-contact')
        ) : undefined;
        const isInventoryGrid = !documents && rows.length >= 2 && rows.every(i => i.entityType === 'INVENTORY_ITEM' && !(offered(i).length === 1 && goesStraight(offered(i)[0])));
        const limit = section.initialVisibleCount ?? (rooms ? 12 : isInventoryGrid ? 6 : 5);
        const open = expanded[section.id] ?? false;
        const rawItems = finding ? rows.map(found) : collapsibleClosing ? (open ? rows : []) : open ? rows : rows.slice(0, limit);
        const items: GroupedListItem[] = closingSectionAction?.message && closingSectionAction.operationId
          ? rawItems.map(item => (item.actions?.length ? item : {
            ...item,
            actions: [{
              id: closingSectionAction.id,
              label: `Open ${closingSectionAction.label.toLowerCase()}`,
              message: closingSectionAction.message!,
              operationId: closingSectionAction.operationId!,
              interactionType: 'CONVERSATION_CONTINUE',
              style: 'PRIMARY',
            }],
          }))
          : rawItems;
        const missing = section.count - (section.offset ?? 0) - section.items.length;
        const shared = sharedDetails(section.items);
        return (
          <View key={section.id} style={styles.section}>
            {collapsibleClosing ? (
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setExpanded(e => ({ ...e, [section.id]: !open }))}
                style={[styles.closingToggle, { backgroundColor: theme.surface, borderColor: theme.border }, lift(theme)]}>
                <View style={styles.shrink}>
                  <Text style={[styles.body, styles.bold, { color: theme.text }]}>{section.title}</Text>
                  <Text style={[styles.small, { color: theme.muted }]}>{section.count} {section.count === 1 ? 'item' : 'items'} remaining</Text>
                </View>
                <Icon name={open ? 'up' : 'down'} size={18} color={theme.muted} />
              </Pressable>
            ) : single ? null : (
              <Text accessibilityRole="header" style={[styles.sectionTitle, styles.inset, { color: theme.muted }]}>
                {section.title}{finding ? ` (${rows.length})` : section.count > 1 ? ` (${section.count})` : ''}
              </Text>
            )}
            {section.caption && !(about && /\b(?:order|rank)\b/i.test(about) && /\bfirst\b/i.test(section.caption)) ? <Text style={[styles.small, styles.inset, { color: theme.muted }]}>{section.caption}</Text> : null}
            {rooms ? (
              // One column once the text is large enough that two would cut names short.
              <RoomGrid stacked={fontScale > 1.4} lead={/empty|fewest/i.test(block.title) ? null : <WholeHomeTile {...props} />}>{items.map(item => <RoomTile key={item.id} item={item} {...props} />)}</RoomGrid>
            ) : isFacts(rows) ? (
              <View style={[styles.rows, { backgroundColor: theme.surface }, lift(theme)]}>
                {items.map((item, i) => (
                  <View key={item.id} style={[styles.factLine, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
                    <Fact row theme={theme} label={item.title} value={item.description!} />
                    <Details item={item} />
                  </View>
                ))}
              </View>
            ) : items.length && !documents && items.length >= 2 && items.every(i => i.entityType === 'INVENTORY_ITEM' && !(offered(i).length === 1 && goesStraight(offered(i)[0]))) ? (
              <View style={[styles.tiles, fontScale > 1.4 && styles.tilesStacked]}>
                {items.map(item => <InventoryTile key={item.id} item={item} near={[section.title, block.title]} {...props} />)}
              </View>
            ) : items.length && items.every(i => i.entityType === 'INSURANCE_POLICY' || i.entityType === 'WARRANTY') ? (
              <View style={styles.walletStack}>
                {items.map((item, i) => (
                  <ListRow key={item.id} item={item} first={i === 0} lone={rows.length === 1 && block.sections.length === 1} near={[section.title, block.title]} shared={shared} summaryActions={summaryActions} {...props}
                    document={documents} />
                ))}
              </View>
            ) : items.length ? (
              <View style={[styles.rows, { backgroundColor: theme.surface }, lift(theme)]}>
                {items.map((item, i) => (
                  <ListRow key={item.id} item={item} first={i === 0} lone={rows.length === 1 && block.sections.length === 1} near={[section.title, block.title]} shared={shared} summaryActions={summaryActions} {...props}
                    document={documents} />
                ))}
              </View>
            ) : null}
            {!collapsibleClosing && rows.length > limit && !finding ? (
              <Pressable accessibilityRole="button" onPress={() => setExpanded(e => ({ ...e, [section.id]: !open }))} style={[styles.more, styles.inset]}>
                <Text style={[styles.actionText, { color: theme.brand }]}>{open ? 'Show fewer' : `Show ${rows.length - limit} more`}</Text>
              </Pressable>
            ) : null}
            {(section.offset ?? 0) > 0 ? <Text style={[styles.small, styles.inset, { color: theme.muted }]}>{section.offset! + 1} to {section.offset! + section.items.length} of {section.count}</Text> : null}
            {missing > 0 && !finding && items.length === rows.length ? (hasNext(block, section) ? (
              <View style={styles.inset}><Btn theme={theme} label={`Show the next ${Math.min(missing, section.items.length)}`} hint={section.title} disabled={off}
                onPress={() => props.onAsk({ message: 'Show next results', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: NEXT_FROM[block.id], entityType: 'ASK_COLLECTION_SECTION', entityId: section.id, actionId: 'NEXT_PAGE' } })} /></View>
            ) : <Text style={[styles.small, styles.inset, { color: theme.muted }]}>{missing} more not shown here</Text>) : null}
          </View>
        );
      })}
      {pages.length ? <View style={styles.rowActions}>{pages.map(p => <Btn key={p.id} theme={theme} label={p.label === 'Previous' ? 'Previous page' : 'Next page'} disabled={off} onPress={() => refine(p.message)} />)}</View> : null}
      {clear ? <Btn theme={theme} wide label="Clear filters" disabled={off} onPress={() => refine(clear.message)} /> : null}
      {actionsOnTop ? null : <Actions actions={block.actions} {...props} />}
      </View>
    </View>
  );
}

type EvidenceItem = Block<'EVIDENCE'>['items'][number];
const EVIDENCE_SHOWN = 4;

/** When it was recorded: a day as written, a moment as the person's own day. */
const observedDay = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? formatRecordedDate(value)
  : new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }));

/** The same source listed once per action reads as one row with a count, dated by its latest. */
function evidenceRows(items: EvidenceItem[]) {
  const rows = new Map<string, { text: string; from: string[]; observedAt: string | null; count: number }>();
  for (const item of items) {
    const text = item.claim?.text ?? item.label;
    const from = [item.claim ? item.label : null, item.source].filter((part): part is string => Boolean(part));
    const key = JSON.stringify([text, from]);
    const row = rows.get(key);
    const observedAt = item.observedAt ?? null;
    if (!row) rows.set(key, { text, from, observedAt, count: 1 });
    else {
      row.count += 1;
      if (observedAt && (!row.observedAt || Date.parse(observedAt) > Date.parse(row.observedAt))) row.observedAt = observedAt;
    }
  }
  return [...rows.values()];
}

export function EvidenceBlock({ block }: { block: Block<'EVIDENCE'> } & BlockProps) {
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const rows = evidenceRows(block.items);
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {(all ? rows : rows.slice(0, EVIDENCE_SHOWN)).map(row => (
        <View key={row.text + row.from.join()} style={styles.evidence}>
          <Text style={[styles.body, { color: theme.text }]}>{row.text}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>
            {[...row.from, row.count > 1 ? `${row.count} records` : null, row.observedAt ? 'as of ' + observedDay(row.observedAt) : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
      ))}
      {rows.length > EVIDENCE_SHOWN ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => setAll(v => !v)} style={styles.more}>
          <Text style={[styles.actionText, { color: theme.brand }]}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

export function EmptyStateBlock({ block, ...props }: { block: Block<'EMPTY_STATE'> } & BlockProps) {
  const theme = useTheme();
  const body = props.buying && /^no documents yet$/i.test(block.title)
    ? 'Add purchase contracts, disclosures, loan estimates, or inspection reports. Cozy won’t read a file until you choose to.'
    : block.body.replace(/^Ask found\b/, 'Cozy found');
  return (
    <Card theme={theme}>
      <IconTile name={iconFor(block.title, 'home')} size={54} />
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.muted }]}>{body}</Text>
      <OpenConsidered said={block.body} />
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

function RetryCard({ busy, onRetry }: BlockProps & { onRetry?: () => void }) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>This answer needs a refresh</Heading>
      <Text style={[styles.body, { color: theme.muted }]}>We can’t show the saved version. Ask it again to see it with your home’s current details.</Text>
      {onRetry ? <Btn theme={theme} wide kind="primary" label="Try again" disabled={busy} onPress={onRetry} /> : null}
    </Card>
  );
}

export function ErrorStateBlock({ block, ...props }: { block: Block<'ERROR_STATE'> } & BlockProps & { onRetry?: () => void }) {
  const theme = useTheme();
  return (
    <Card theme={theme} accent={theme.critical}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
      {block.retryable && props.onRetry ? (
        <Pressable accessibilityRole="button" onPress={props.onRetry} style={[styles.action, { backgroundColor: theme.tint }]}>
          <Text style={[styles.actionText, { color: theme.onTint }]}>Try again</Text>
        </Pressable>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

/** An ordinary note about the answer sits quietly under it; only a caution, or something to act on, is a card. */
function Note({ title, body }: { title: string; body: string }) {
  const theme = useTheme();
  return (
    <View style={styles.note}>
      <Icon name="info" size={18} color={theme.muted} />
      <View style={styles.rowWords}>
        <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.muted }]}>{title}</Text>
        <Text style={[styles.small, { color: theme.muted }]}>{body}</Text>
      </View>
    </View>
  );
}

/**
 * Immediate danger. It is read under stress, so each instruction stands alone, in the producer's words and order, and the
 * one thing to press calls for help and is on screen without scrolling. A phone is itself a risk near gas, so the button says to be outside first.
 */
function EmergencyCard({ block, ...props }: { block: Block<'BOUNDARY'> } & BlockProps) {
  const theme = useTheme();
  const steps = listed(block.body)?.points ?? sentences(block.body).map(text => ({ mark: null, text }));
  const calls = /\b911\b/.test(block.body + block.suggestions.join(' '));
  const outside = /\boutside\b/i.test(block.body);
  return (
    <View accessibilityRole="alert" style={[styles.emergency, { backgroundColor: theme.surface, borderColor: theme.critical }]}>
      <View style={[styles.emergencyHead, { backgroundColor: theme.critical }]}>
        <Icon name="alert" size={26} color={theme.surface} />
        <Text accessibilityRole="header" style={[styles.leadTitle, styles.grow, { color: theme.surface }]}>{block.title}</Text>
      </View>
      <View style={styles.emergencyBody}>
        {calls ? (
          <Tap accessibilityRole="button" accessibilityHint={CALL_911_HINT} onPress={call911}
            style={({ pressed }) => [styles.action, { backgroundColor: theme.critical, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={[styles.actionText, { color: theme.surface }]}>{outside ? 'Once outside, call 911' : 'Call 911'}</Text>
          </Tap>
        ) : null}
        <Points points={steps.map((s, i) => ({ mark: String(i + 1), text: s.text }))} theme={theme} color={theme.critical} />
        {[...block.suggestions, block.detail].filter((t): t is string => !!t).map(t => <Text key={t} style={[styles.small, { color: theme.muted }]}>{t}</Text>)}
        <Actions actions={block.actions} {...props} />
      </View>
    </View>
  );
}

export function BoundaryBlock({ block, ...props }: { block: Block<'BOUNDARY'> } & BlockProps) {
  const theme = useTheme();
  const [showDetail, setShowDetail] = useState(false);
  if (block.severity === 'INFO' && !block.detail && !block.suggestions.length && !block.actions?.length) return <Note title={block.title} body={block.body} />;
  if (block.severity === 'EMERGENCY') return <EmergencyCard block={block} {...props} />;
  const danger = /\bcall 911\b/i.test(block.body);
  if (danger) {
    return (
      <View accessibilityRole="alert" style={[styles.emergency, { backgroundColor: theme.surface, borderColor: theme.critical }]}>
        <View style={[styles.emergencyHead, { backgroundColor: theme.critical }]}>
          <Icon name="alert" size={26} color={theme.surface} />
          <Text accessibilityRole="header" style={[styles.leadTitle, styles.grow, { color: theme.surface }]}>{block.title}</Text>
        </View>
        <View style={styles.emergencyBody}>
          <Tap accessibilityRole="button" accessibilityHint={CALL_911_HINT} onPress={call911} style={({ pressed }) => [styles.action, { backgroundColor: theme.critical, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={[styles.actionText, { color: theme.surface }]}>Call 911</Text>
          </Tap>
          <Prose text={block.body} color={theme.text} theme={theme} />
          {[...block.suggestions, block.detail].filter((t): t is string => !!t).map(t => <Text key={t} style={[styles.small, { color: theme.muted }]}>{t}</Text>)}
          <Actions actions={block.actions} {...props} />
        </View>
      </View>
    );
  }
  const accent = toneColor(theme, block.severity);
  // Advice ("Ask about…") is read; only something to ask is a button.
  const advice = block.suggestions.filter(s => /^ask\b/i.test(s));
  const asks = block.suggestions.filter(s => !advice.includes(s));
  return (
    <Card theme={theme} accent={accent}>
      <Heading theme={theme}>{block.title}</Heading>
      <Prose text={block.body} color={theme.text} theme={theme} />
      {advice.map(s => <Text key={s} style={[styles.small, { color: theme.muted }]}>{s}</Text>)}
      {block.detail ? (
        block.detail.length > 110 ? (
          <View style={styles.gapSmall}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showDetail }} onPress={() => setShowDetail(v => !v)} style={styles.inline}>
              <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{showDetail ? 'Hide details' : 'More details'}</Text>
              <Icon name={showDetail ? 'up' : 'down'} size={14} color={theme.brand} />
            </Pressable>
            {showDetail ? <Text style={[styles.small, { color: theme.muted }]}>{block.detail}</Text> : null}
          </View>
        ) : <Text style={[styles.small, { color: theme.muted }]}>{block.detail}</Text>
      ) : null}
      {asks.length ? (
        <View style={styles.actions}>
          {asks.map(s => (
            <ActionButton key={s} label={s} busy={props.busy} onAsk={props.onAsk}
              support={{ kind: 'ask', request: { message: s, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } } }} />
          ))}
        </View>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

/** Up to six figures, stacked two to a row so long values stay readable at large text sizes. */
export function MetricRowBlock({ block }: { block: Block<'METRIC_ROW'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      <View style={styles.metrics}>
        {block.metrics.map((metric, i) => (
          <View key={metric.label} accessible accessibilityLabel={[metric.label, metric.value, metric.detail].filter(Boolean).join(', ')}
            style={[styles.metric, i === 0 && block.metrics.length % 2 === 1 && styles.metricWide, { backgroundColor: theme.subtle }]}>
            <Text style={[styles.small, { color: theme.muted }]}>{metric.label}</Text>
            <Text style={[styles.metricValue, i === 0 && block.metrics.length % 2 === 1 && styles.metricLead, { color: toneColor(theme, metric.tone) }]}>{metric.value}</Text>
            {metric.detail ? <Text style={[styles.small, { color: theme.muted }]}>{metric.detail}</Text> : null}
          </View>
        ))}
      </View>
    </Card>
  );
}

export function AssumptionsBlock({ block }: { block: Block<'ASSUMPTIONS'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      <Points points={block.items.map(point)} theme={theme} small />
    </Card>
  );
}

export function LimitationBlock({ block, ...props }: { block: Block<'LIMITATION'> } & BlockProps) {
  const theme = useTheme();
  if (block.severity !== 'CAUTION') return <Note title={block.title} body={block.body} />;
  const needsYearBuilt = /\byear built\b/i.test(`${block.title} ${block.body}`);
  return (
    <Card theme={theme} accent={theme.caution}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
      {needsYearBuilt ? (
        <Btn theme={theme} wide label="Add year built" disabled={!!props.busy || props.pendingUnsupported}
          onPress={() => props.onAsk({ message: 'Add the year my home was built', launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } })} />
      ) : null}
    </Card>
  );
}

/** What Ask can do here. "Explore" runs the capability's own inline launch, as on the web; full-page links stay on the web. */
export function CapabilityListBlock({ block, ...props }: { block: Block<'CAPABILITY_LIST'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      {block.capabilities.map(capability => {
        const notReady = capability.readiness !== 'READY' && capability.readiness !== 'AVAILABLE';
        const note = notReady ? [capability.readinessLabel, capability.readinessReasons[0]].filter(Boolean).join(' · ') : null;
        // Only a ready capability launches. One that is not ready shows why (the note above) instead of a button,
        // so it is never mislabelled as needing an app update.
        const launch = notReady ? null : capability.inlineLaunch;
        const support: ActionSupport = launch && !props.pendingUnsupported
          ? { kind: 'ask', request: { message: launch.message, launchContext: {
            surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: launch.operationId, capabilityId: capability.id,
          } } }
          : { kind: 'unsupported', reason: launch ? 'PENDING' : 'LINK' };
        return (
          <View key={capability.id} style={[styles.row, { borderColor: theme.border }]}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>{capability.label}{capability.releaseStage === 'BETA' ? ' (beta)' : ''}</Text>
            <Text style={[styles.small, { color: theme.text }]}>{capability.description}</Text>
            {note ? <Text style={[styles.small, { color: theme.muted }]}>{note}</Text> : null}
            {launch || (capability.href && !notReady) ? (
              <ActionButton label={launch ? 'Explore in Ask' : capability.label} support={support} busy={props.busy} onAsk={props.onAsk} />
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

/** Which documents back which events. The records open on the web; here they are named, never linked. */
export function RelatedRecordsBlock({ block }: { block: Block<'RELATED_RECORDS'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.relationships.map((relationship, i) => (
        <View key={i} accessible style={[styles.row, { borderColor: theme.border }]}>
          <Text style={[styles.rowTitle, { color: theme.text }]}>{relationship.source.label}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>Evidence for {relationship.target.label}</Text>
        </View>
      ))}
    </Card>
  );
}

const ARTIFACT_STATUS: Record<string, string> = {
  PENDING: 'Pending', IN_PROGRESS: 'In progress', COMPLETED: 'Done', CANCELLED: 'Cancelled', NEEDS_REVIEW: 'Needs review',
};

/** What this answer created or reused (a task, a quote comparison). Named here; opening them stays on the web. */
export function OutputArtifactsBlock({ block }: { block: Block<'OUTPUT_ARTIFACTS'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme} accent={theme.positive}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.items.map(item => {
        const status = 'status' in item && typeof item.status === 'string' ? ARTIFACT_STATUS[item.status] ?? null : null;
        const relationship = item.relationship === 'REUSED' ? 'Already existed' : 'Created';
        return (
          <View key={item.artifactType + item.artifactId} accessible style={[styles.row, { borderColor: theme.border }]}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>{item.label}</Text>
            <Text style={[styles.small, { color: theme.muted }]}>{[relationship, status].filter(Boolean).join(' · ')}</Text>
          </View>
        );
      })}
    </Card>
  );
}

/** Shown whenever the server sent something this build cannot render or complete. */
export function UpdateNotice({ blockTypes, pendingKinds }: { blockTypes: string[]; pendingKinds: string[] }) {
  const theme = useTheme();
  if (!blockTypes.length && !pendingKinds.length) return null;
  const parts = [
    blockTypes.length ? `${blockTypes.length === 1 ? 'Part' : 'Parts'} of this answer` : null,
    pendingKinds.length ? 'a step that needs your input' : null,
  ].filter(Boolean).join(' and ');
  return (
    <View accessibilityRole="alert" style={[styles.card, { backgroundColor: theme.subtle }]}>
      <Text style={[styles.body, { color: theme.text }]}>
        {parts} can’t be shown in this version of the app. Update the app to see everything.
      </Text>
    </View>
  );
}

export function BlockView({ block, panel, counted, later, said, summaryActions, retryable, ...props }: { block: SupportedBlock; onRetry?: () => void; /** The question can be asked again (`correctionCapabilities.retryResponse`). */ retryable?: boolean; panel?: boolean; counted?: boolean; later?: boolean; said?: string[]; summaryActions?: string[] } & BlockProps) {
  switch (block.type) {
    // A saved answer this version can't draw. Whether asking again would replace it is the server's to say.
    case 'SUMMARY': return block.id === 'ask-schema-fallback' && retryable ? <RetryCard {...props} />
      : <SummaryBlock block={block} panel={panel} counted={counted} later={later} {...props} />;
    case 'GROUPED_LIST': return <GroupedListBlock block={block} said={said} summaryActions={summaryActions} {...props} />;
    case 'EVIDENCE': return <EvidenceBlock block={block} {...props} />;
    case 'EMPTY_STATE': return <EmptyStateBlock block={block} {...props} />;
    case 'ERROR_STATE': return <ErrorStateBlock block={block} {...props} />;
    case 'BOUNDARY': return <BoundaryBlock block={block} {...props} />;
    case 'METRIC_ROW': return <MetricRowBlock block={block} {...props} />;
    case 'ASSUMPTIONS': return <AssumptionsBlock block={block} {...props} />;
    case 'LIMITATION': return <LimitationBlock block={block} {...props} />;
    case 'CAPABILITY_LIST': return <CapabilityListBlock block={block} {...props} />;
    case 'RELATED_RECORDS': return <RelatedRecordsBlock block={block} {...props} />;
    case 'OUTPUT_ARTIFACTS': return <OutputArtifactsBlock block={block} {...props} />;
    case 'TABLE': return <TableBlock block={block} {...props} />;
    case 'TIMELINE': return <TimelineBlock block={block} {...props} />;
    case 'TASK_GUIDE': return <TaskGuideBlock block={block} {...props} />;
    case 'WORKFLOW_PROGRESS': return <WorkflowProgressBlock block={block} {...props} />;
    case 'PROGRESS': return <ProgressBlock block={block} {...props} />;
    case 'PRIORITY_LIST': return <PriorityListBlock block={block} introduced={counted} {...props} />;
    case 'ENVIRONMENT_REPORT': return <EnvironmentReportBlock block={block} {...props} />;
    case 'COMPARISON': return isIllustration(block) ? <Illustration title={block.title}><ComparisonBlock block={block} {...props} /></Illustration> : <ComparisonBlock block={block} {...props} />;
    case 'SCENARIO_COMPARISON': return <ScenarioComparisonBlock block={block} {...props} />;
    case 'LIFESPAN': return <LifespanBlock block={block} {...props} />;
    case 'TREND_CHART': return <TrendChartBlock block={block} {...props} />;
    case 'INSIGHT_BOARD': return <InsightBoardBlock block={block} {...props} />;
    case 'PROACTIVE_INSIGHT': return <ProactiveInsightBlock block={block} {...props} />;
    case 'MONITOR': return <MonitorBlock block={block} {...props} />;
    // Thread groups consecutive changes into one list; a lone one is a list of one.
    case 'CHANGE_SUMMARY': return <ChangeSummaryList blocks={[block]} introduced={!!said} {...props} />;
    case 'DECISION_PROGRESS': return <DecisionProgressBlock block={block} {...props} />;
    case 'DECISION_TRACE': return <DecisionTraceBlock block={block} {...props} />;
    case 'OUTCOME_SUMMARY': return <OutcomeSummaryBlock block={block} {...props} />;
    case 'PREFERENCE_REFERENCE': return <PreferenceReferenceBlock block={block} {...props} />;
    case 'RECOMMENDATION_CHANGE': return <RecommendationChangeBlock block={block} {...props} />;
    case 'WHY_NOW': return <WhyNowBlock block={block} {...props} />;
  }
}

// ---- Wave 2B ----

type AnyItemAction = Parameters<typeof itemActionSupport>[0];

/** Row buttons for any record-shaped item (timeline entries, next steps, environment rows), as on the web. */
export function ItemActions({ actions, item, ...props }: { actions?: AnyItemAction[]; item: { id: string; entityType?: string | null } } & BlockProps) {
  const shown = (actions ?? []).filter(a => a.interactionType !== 'CONFIRM' && a.interactionType !== 'EDIT_PROPOSAL');
  if (!shown.length) return null;
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  return (
    <View style={styles.rowActions}>
      {shown.map(action => (
        <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)}
          compact quiet busy={props.busy} onAsk={props.onAsk} />
      ))}
    </View>
  );
}

/** `row`: the label at the left and its value at the right, for figures read against each other. */
export function Fact({ label, value, theme, row }: { label: string; value: string; theme: Theme; row?: boolean }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={row ? styles.factRow : styles.fact}>
      <Text style={[styles.small, { color: theme.muted }]}>{label}</Text>
      <Text style={[styles.body, row && styles.factValue, { color: theme.text }]}>{value}</Text>
    </View>
  );
}

const TABLE_SHOWN = 6;

/** Something closed until it is wanted, by name. */
function FoldedRow({ title, onOpen }: { title: string; onOpen(): void }) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: false }} onPress={onOpen} style={styles.folded}>
        <Text style={[styles.rowTitle, styles.tableName, { color: theme.text }]}>{title}</Text>
        <Text style={[styles.actionText, { color: theme.brand }]}>Show</Text>
      </Pressable>
    </Card>
  );
}

function Illustration({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return open ? <>{children}</> : <FoldedRow title={title} onOpen={() => setOpen(true)} />;
}

/**
 * A table without sideways scrolling: one row each, the first column as its title. Amounts sit at the right with a bar
 * where they compare, a sorting column is a badge, and short facts share a line.
 */
export function TableBlock({ block, ...props }: { block: Block<'TABLE'> } & BlockProps) {
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const [by, setBy] = useState<'month' | 'year'>('month');
  const [open, setOpen] = useState(!FOLDED.has(block.id));
  if (!block.rows.length && !block.actions?.length) return null;
  const [lead, ...rest] = block.columns;
  const { money, share, badge, sentence, periods } = tableShape(block, by);
  const amount = block.columns.find(c => c.key === money);
  const kind = block.columns.find(c => c.key === badge);
  // The period not chosen is one press away, so it isn't also written under every row.
  const facts = rest.filter(c => c !== amount && c !== kind && !(periods && (c.key === periods.month || c.key === periods.year)));
  // A name and what is recorded for it: a heading like "Recorded value" says nothing, and would be said on every row.
  const plain = block.columns.length === 2 && facts.length === 1 && !sentence && /^(?:recorded )?(?:value|details?|answer)$/i.test(facts[0].label) ? facts[0] : null;
  const isCandidateCompare = block.id === 'candidate-homes-compare' && rest.length > 1;
  const isTwoHomeCompare = (block.id === 'candidate-homes-compare' || block.id === 'candidate-homes-cost') && rest.length === 2;
  const isBlankCell = (val: string | undefined) => !val || /^(?:not entered|not recorded|none|unknown|n\/a|—|-)$/i.test(val.trim());
  const availableRows = isCandidateCompare ? block.rows.filter(r => rest.some(c => !isBlankCell(r.values[c.key]))) : block.rows;
  const missingRows = isCandidateCompare && availableRows.length ? block.rows.filter(r => rest.every(c => isBlankCell(r.values[c.key]))) : [];
  const primaryRows = availableRows.length ? availableRows : block.rows;
  const rows = all ? primaryRows : primaryRows.slice(0, TABLE_SHOWN);
  const hidden = (block.totalCount ?? block.rows.length) - block.rows.length;
  const isRefiTable = block.id === 'refinance-analysis-table' && facts.length === 2;
  const isCostTable = block.id === 'ownership-cost-categories' && !!amount;
  const costSlices = isCostTable ? (() => {
    const parseAmt = (v: string | undefined) => {
      if (!v) return 0;
      const cleaned = v.replace(/[^0-9.]/g, '');
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : 0;
    };
    const palette = [theme.brand, theme.info, theme.tints[3].fg, theme.caution, theme.positive];
    const items = block.rows.map(r => ({ id: r.id, label: readable(r.values[lead.key] ?? ''), amount: parseAmt(r.values[amount.key]) })).filter(x => x.amount > 0);
    const total = items.reduce((s, x) => s + x.amount, 0);
    if (!total) return null;
    return { total, items: items.sort((a, b) => b.amount - a.amount).map((x, idx) => ({ ...x, color: palette[idx % palette.length], pct: (x.amount / total) * 100 })) };
  })() : null;
  const refiStats = isRefiTable ? [
    { label: 'Your rate', value: block.rows.find(r => r.id === 'current-rate')?.values[facts[0].key] },
    { label: 'Market', value: block.rows.find(r => r.id === 'market-rate')?.values[facts[0].key] },
    { label: 'Target', value: block.rows.find(r => r.id === 'trigger-rate')?.values[facts[0].key]?.replace(/\s+or lower$/i, '') },
  ].filter((s): s is { label: string; value: string } => Boolean(s.value)) : [];
  if (!open) {
    return (
      <FoldedRow title={block.title} onOpen={() => setOpen(true)} />
    );
  }
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      {costSlices ? (
        <View style={styles.costHero}>
          <View style={styles.costHeroTop}>
            <Text style={[styles.small, { color: theme.muted }]}>{by === 'month' ? 'Estimated monthly total' : 'Estimated annual total'}</Text>
            <Text style={[styles.costHeroTotal, NUMS, { color: theme.text }]}>${Math.round(costSlices.total).toLocaleString('en-US')}{by === 'month' ? '/mo' : '/yr'}</Text>
          </View>
          <View style={[styles.stackedBar, { backgroundColor: theme.subtle }]}>
            {costSlices.items.map(slice => (
              <View key={slice.id} style={[styles.stackedSlice, { flex: Math.max(slice.pct, 2), backgroundColor: slice.color }]} />
            ))}
          </View>
          <View style={styles.legendRow}>
            {costSlices.items.slice(0, 4).map(slice => (
              <View key={slice.id} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: slice.color }]} />
                <Text style={[styles.tiny, NUMS, { color: theme.muted }]}>{slice.label} ({Math.round(slice.pct)}%)</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {refiStats.length >= 2 ? (
        <View style={styles.refiStrip}>
          {refiStats.map(stat => (
            <View key={stat.label} accessible accessibilityLabel={`${stat.label}: ${stat.value}`} style={[styles.refiStat, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
              <Text style={[styles.tiny, { color: theme.muted }]}>{stat.label}</Text>
              <Text style={[styles.refiStatValue, { color: theme.text }]}>{stat.label === 'Target' ? `≤ ${stat.value}` : stat.value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {periods ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Show amounts by" style={styles.chips}>
          {(['month', 'year'] as const).map(p => (
            <Pressable key={p} accessibilityRole="radio" accessibilityState={{ selected: by === p }} onPress={() => { haptics.choose(); setBy(p); }}
              style={[styles.period, { borderColor: by === p ? theme.brand : theme.control, backgroundColor: by === p ? theme.tint : theme.surface }]}>
              <Text style={[styles.actionText, { color: by === p ? theme.onTint : theme.text }]}>{p === 'month' ? 'Monthly' : 'Yearly'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View>
        {isTwoHomeCompare ? (
          <View style={styles.compareMatrix}>
            <View style={[styles.compareHeader, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
              {rest.map((col, idx) => (
                <View key={col.key} style={[styles.compareCol, idx === 1 && { borderLeftWidth: StyleSheet.hairlineWidth, borderColor: theme.border, paddingLeft: 10 }]}>
                  <Text numberOfLines={2} style={[styles.compareHomeName, { color: theme.text }]}>{col.label}</Text>
                </View>
              ))}
            </View>
            {rows.map((row, i) => (
              <View key={row.id} style={[styles.compareRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
                <Text style={[styles.tiny, styles.bold, { color: theme.muted }]}>{row.values[lead.key] ? readable(row.values[lead.key]) : '—'}</Text>
                <View style={styles.compareCells}>
                  {rest.map(col => {
                    const raw = row.values[col.key] ?? '';
                    const blank = isBlankCell(raw) || /^not entered\b/i.test(raw.trim());
                    const isLowest = /\(lowest\)/i.test(raw);
                    const cleanVal = isBlankCell(raw) ? 'Not entered' : readable(raw.replace(/\s*\(lowest\)/i, '').trim());
                    return (
                      <View key={col.key} accessible accessibilityLabel={`${col.label}, ${readable(row.values[lead.key] ?? '')}: ${readable(raw || 'Not entered')}`}
                        style={[styles.compareCell, { backgroundColor: isLowest ? theme.tint : theme.subtle, borderColor: isLowest ? theme.positive : 'transparent' }]}>
                        <Text style={[styles.compareCellValue, NUMS, { color: blank ? theme.muted : isLowest ? theme.positive : theme.text }]}>{cleanVal}</Text>
                        {isLowest ? (
                          <View style={[styles.lowestPill, { backgroundColor: theme.positive }]}>
                            <Text style={[styles.lowestPillText, { color: theme.brandText }]}>Lowest</Text>
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>
        ) : plain ? rows.map((row, i) => (
          <View key={row.id} style={[styles.factLine, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
            <Fact row theme={theme} label={readable(row.values[lead.key] ?? '—')} value={readable(row.values[plain.key] ?? 'Not recorded')} />
          </View>
        )) : isRefiTable ? rows.map((row, i) => (
          <View key={row.id} style={[styles.tableRow, i ? { borderColor: theme.border } : styles.firstRow]}>
            <View style={styles.tableHead}>
              <Text style={[styles.rowTitle, styles.tableName, { color: theme.text }]}>{row.values[lead.key] ? readable(row.values[lead.key]) : '—'}</Text>
              {row.values[facts[0].key] ? <Text style={[styles.refiRowValue, { color: theme.text }]}>{readable(row.values[facts[0].key])}</Text> : null}
            </View>
            {row.values[facts[1].key] ? <Text style={[styles.small, { color: theme.muted }]}>{readable(row.values[facts[1].key])}</Text> : null}
          </View>
        )) : rows.map((row, i) => {
          const value = amount && row.values[amount.key];
          const sort = kind && row.values[kind.key];
          const shown = facts.filter(c => row.values[c.key]);
          const records = recordsBehind(block.id, row.id);
          return (
            <View key={row.id} style={[styles.tableRow, i ? { borderColor: theme.border } : styles.firstRow]}>
              <View style={styles.tableHead}>
                <Text style={[styles.rowTitle, styles.tableName, { color: theme.text }]}>{row.values[lead.key] ? readable(row.values[lead.key]) : '—'}</Text>
                {amount && value ? (
                  <View accessible accessibilityLabel={`${amount.label}: ${value}`} style={styles.amount}>
                    <Text style={[styles.amountText, NUMS, { color: theme.text }]}>{value}</Text>
                    {/^amount$/i.test(amount.label) ? null : <Text style={[styles.tiny, { color: theme.muted }]}>{amount.label}</Text>}
                  </View>
                ) : null}
                {kind && sort ? <Text accessibilityLabel={`${kind.label}: ${sort}`} style={[styles.chip, { color: theme.onTint, backgroundColor: theme.tint }]}>{sort}</Text> : null}
              </View>
              {share[row.id] ? (
                <View style={[styles.bar, { backgroundColor: theme.subtle }]}>
                  <View style={[styles.fill, { width: `${Math.max(2, Math.round(share[row.id] * 100))}%`, backgroundColor: theme.brand }]} />
                </View>
              ) : null}
              {sentence && row.values[sentence] ? <Text style={[styles.small, { color: theme.muted }]}>{row.values[sentence]}</Text> : null}
              {!sentence && shown.length ? <View style={styles.facts}>{shown.map(c => <Fact key={c.key} theme={theme} label={c.label} value={readable(row.values[c.key])} />)}</View> : null}
              {records ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`See what is recorded for ${row.values[lead.key]}`} accessibilityState={{ disabled: !!props.busy }} disabled={!!props.busy} onPress={() => props.onAsk({ message: records })} style={styles.records}>
                  <Text style={[styles.actionText, { color: theme.brand }]}>See records</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
      {primaryRows.length > TABLE_SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(v => !v)} style={styles.more}>
          <Text style={[styles.actionText, { color: theme.brand }]}>{all ? 'Show fewer' : `Show ${primaryRows.length - TABLE_SHOWN} more`}</Text>
        </Pressable>
      ) : null}
      {missingRows.length ? (
        <>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showMissing }} onPress={() => setShowMissing(v => !v)} style={styles.more}>
            <Text style={[styles.small, styles.bold, { color: theme.muted }]}>
              {showMissing ? 'Hide missing details' : `${missingRows.length} ${missingRows.length === 1 ? 'detail needs' : 'details need'} more information`}
            </Text>
          </Pressable>
          {showMissing ? missingRows.map(row => (
            <View key={row.id} style={[styles.factLine, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
              <Fact row theme={theme} label={readable(row.values[lead.key] ?? '—')} value="Not entered" />
            </View>
          )) : null}
        </>
      ) : null}
      {hidden > 0 ? <Text style={[styles.small, { color: theme.muted }]}>Showing {block.rows.length} of {block.totalCount}.</Text> : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

const PRECISION: Record<string, Intl.DateTimeFormatOptions> = { DAY: { year: 'numeric', month: 'short', day: 'numeric' }, MONTH: { year: 'numeric', month: 'short' }, YEAR: { year: 'numeric' } };

/** A recorded date at the precision it was recorded with; a date that does not parse is shown as sent. */
export function formatRecordedDate(date: string, precision?: string | null): string {
  const time = Date.parse(date);
  if (!Number.isFinite(time)) return date;
  return new Intl.DateTimeFormat('en-US', { ...(PRECISION[precision ?? 'DAY'] ?? PRECISION.DAY), timeZone: 'UTC' }).format(time);
}

const CONFIRMED = 'Confirmed by you';
/** Somebody has already said it is right, or a document has. */
const isSettled = (status?: string | null) => /^(?:homeowner confirmed|evidence verified|confirmed by you)$/i.test(status ?? '');

/** One event. With its record here, pressing it opens what is known about it and what can be done; without, its actions are under it. */
function TimelineRow({ item, onOpen, ...props }: { item: TimelineItem; /** Reads again what is recorded. */ onOpen?(): void } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const home = useUploadHome();
  const [confirm, setConfirm] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const status = confirm === 'done' ? CONFIRMED : item.status;
  const details = [item.date ? formatRecordedDate(item.date, item.datePrecision) : null, item.category?.label, status].filter(Boolean);
  const spoken = [item.label, ...details, item.description].filter(Boolean).join(', ');
  const detail = item.detail;
  const words = (
    <>
      {details.length ? <Text style={[styles.small, { color: theme.muted }]}>{details.join(' · ')}</Text> : null}
      <Text style={[styles.rowTitle, { color: theme.text }]}>{item.label}</Text>
      {item.description ? <Text numberOfLines={detail ? 2 : undefined} style={[styles.small, { color: theme.text }]}>{item.description}</Text> : null}
      {item.meta?.length ? <Text style={[styles.small, { color: theme.muted }]}>{item.meta.join(' · ')}</Text> : null}
    </>
  );
  const asks = !!detail?.canReviewVerification && !!home && !isSettled(item.status);
  const send = async () => {
    setConfirm('busy');
    try { await api.ask.confirmEvent(home!, item.id); haptics.done(); setConfirm('done'); onOpen?.(); } catch { setConfirm('failed'); }
  };
  const shown = (item.actions ?? []).filter(a => a.interactionType !== 'CONFIRM' && a.interactionType !== 'EDIT_PROPOSAL');
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  return (
    <View style={[styles.timelineItem, { borderColor: theme.border }]}>
      <View style={[styles.timelineDot, { backgroundColor: theme.brand, borderColor: theme.surface }]} />
      {detail ? (
        <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint="Shows what is recorded" onPress={() => { onOpen?.(); sheet.open(); }} style={({ pressed }) => [styles.eventRow, pressed && styles.pressed]}>
          <View style={styles.grow}>{words}</View>
          <Icon name="next" size={18} color={theme.muted} />
        </Pressable>
      ) : <View accessible accessibilityLabel={spoken}>{words}</View>}
      {detail ? (
        <Sheet sheet={sheet} label={item.label}>
          <Text accessibilityRole="header" style={[styles.sheetTitle, styles.sheetAlone, { color: theme.text }]}>{item.label}</Text>
          {item.description ? <Prose text={item.description} color={theme.text} theme={theme} /> : null}
          <View>
            {detail.facts.map((fact, i) => (
              <View key={fact.label} style={[styles.factLine, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
                <Fact row theme={theme} label={fact.label} value={fact.label === 'Verification' && confirm === 'done' ? CONFIRMED : fact.value} />
              </View>
            ))}
          </View>
          {detail.evidence.length ? (
            <View style={styles.tight}>
              <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.muted }]}>Evidence</Text>
              {detail.evidence.map((e, i) => <Text key={i} style={[styles.small, { color: theme.text }]}>{[e.label, e.meta].filter(Boolean).join(' · ')}</Text>)}
            </View>
          ) : null}
          {asks && confirm !== 'done' ? <Text style={[styles.small, { color: theme.muted }]}>Nobody has confirmed this event yet. If it’s right, say so. If something is wrong, edit it.</Text> : null}
          {confirm === 'failed' ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>That wasn’t saved. Try again, or edit the event instead.</Text> : null}
          {confirm === 'done' ? <Text accessibilityLiveRegion="polite" style={[styles.small, styles.bold, { color: theme.positive }]}>Confirmed. Thank you.</Text> : null}
          <View style={styles.sheetActions}>
            {asks && confirm !== 'done' ? <Btn theme={theme} wide kind="primary" label={confirm === 'busy' ? 'Saving…' : 'Yes, this is right'} disabled={confirm === 'busy' || !!props.busy} onPress={() => void send()} /> : null}
            {shown.map(action => (
              <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, { id: item.id, entityType: item.entityType }, context)}
                busy={props.busy} onAsk={props.onAsk} before={run => sheet.close(run)} />
            ))}
            {detail.canAttachEvidence && home ? (
              <EventFile propertyId={home} theme={theme} disabled={!!props.busy || props.pendingUnsupported}
                onUploaded={documentId => sheet.close(() => props.onAsk({ message: EVENT_FILE_MESSAGE, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, operationId: 'CAPTURE_EVIDENCE_CONFIRM', entityType: 'HOME_EVENT', entityId: item.id, documentId } }))} />
            ) : null}
          </View>
        </Sheet>
      ) : <ItemActions actions={item.actions} item={{ id: item.id, entityType: item.entityType }} {...props} />}
    </View>
  );
}

export function TimelineBlock({ block, ...props }: { block: Block<'TIMELINE'> } & BlockProps) {
  const home = useUploadHome();
  return block.id === 'home-timeline-events' && home ? <HomeTimelineNow block={block} home={home} {...props} /> : <TimelineCard block={block} {...props} />;
}

/** The home's own history is read again when it is shown or opened: an answer kept from before says what is recorded now. If that fails it stays as it was. */
function HomeTimelineNow({ block, home, ...props }: { block: Block<'TIMELINE'>; home: string } & BlockProps) {
  const years = yearsOf(block.items);
  const span = years.length ? { from: years[years.length - 1], to: years[0] } : null;
  const { data, refetch } = useQuery({ queryKey: ['home-timeline', home, span?.from, span?.to], queryFn: ({ signal }) => api.ask.timelineNow(home, span, signal), staleTime: 0, retry: false });
  return <TimelineCard block={{ ...block, items: asOfNow(block.items, data) }} onOpen={() => void refetch()} {...props} />;
}

function TimelineCard({ block, onOpen, ...props }: { block: Block<'TIMELINE'>; onOpen?(): void } & BlockProps) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [year, setYear] = useState('');
  const [all, setAll] = useState(false);
  const findable = !!block.controls?.search && block.items.length >= TIMELINE_FIND_FROM;
  const kinds = findable && block.controls?.typeFilter ? kindsOf(block.items) : [];
  const years = findable && block.controls?.dateFilter ? yearsOf(block.items) : [];
  const narrowing = findable && !!(query.trim() || kind || year);
  const found = narrowing ? narrowedEvents(block.items, { query, kind, year }) : block.items;
  const items = all ? found : found.slice(0, TIMELINE_SHOWN);
  const choose = (set: (value: string) => void) => (value: string) => { haptics.choose(); setAll(false); set(value); };
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      {findable ? (
        <View style={styles.find}>
          <TextInput accessibilityLabel={`Search ${block.title}`} value={query} onChangeText={text => { setAll(false); setQuery(text); }} placeholder="Search events" placeholderTextColor={theme.muted} autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
            style={[styles.findInput, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
          {kinds.length > 1 || years.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.timelineFilters}>
              {years.length > 1 ? <FilterMenu options={[{ id: 'year-all', label: 'All years', message: '', active: !year }, ...years.map(y => ({ id: `year-${y}`, label: y, message: y, active: y === year }))]} on={o => o.message === year} ask={choose(setYear)} off={false} /> : null}
              {kinds.length > 1 ? ['', ...kinds].map(k => (
                <Pressable key={k || 'all'} accessibilityRole="button" accessibilityLabel={k || 'All kinds'} accessibilityState={{ selected: k === kind }} onPress={() => choose(setKind)(k)}
                  style={[styles.filter, styles.inline, { backgroundColor: k === kind ? theme.brand : theme.subtle }]}>
                  <Text style={[styles.filterText, { color: k === kind ? theme.brandText : theme.text }]}>{k || 'All'}</Text>
                </Pressable>
              )) : null}
            </ScrollView>
          ) : null}
          {narrowing ? (
            <View style={styles.timelineFound}>
              <Text accessibilityLiveRegion="polite" style={[styles.small, styles.grow, { color: theme.muted }]}>{found.length ? `Showing ${found.length} of ${block.items.length} events.` : 'No event here matches.'}</Text>
              <Btn theme={theme} kind="quiet" label="Clear filters" onPress={() => { setQuery(''); setKind(''); setYear(''); setAll(false); }} />
            </View>
          ) : null}
        </View>
      ) : null}
      {items.map(item => <TimelineRow key={item.id} item={item} onOpen={onOpen} {...props} />)}
      {found.length > TIMELINE_SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(v => !v)} style={styles.more}>
          <Text style={[styles.actionText, { color: theme.brand }]}>{all ? 'Show fewer' : `Show ${found.length - TIMELINE_SHOWN} more`}</Text>
        </Pressable>
      ) : null}
      {!block.items.length ? <Text style={[styles.small, { color: theme.muted }]}>Nothing recorded yet.</Text> : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

const STEP_MARK: Record<string, string> = { DONE: '✓', SKIPPED: '–', CURRENT: '●', UPCOMING: '○' };
const STEP_STATE: Record<string, string> = { DONE: 'done', SKIPPED: 'skipped', CURRENT: 'current step', UPCOMING: 'upcoming' };

/** One task, habit or guide step (web TaskGuideBlock). Every string is the producer's; a note may hold one of the actions. */
export function TaskGuideBlock({ block, ...props }: { block: Block<'TASK_GUIDE'> } & BlockProps) {
  if (block.id === GUIDANCE_JOURNEY_WORKSPACE_ID) return <GuidanceJourneyWorkspace block={block} {...props} />;
  return <TaskGuideCard block={block} {...props} />;
}

const RAIL_STATE: Record<string, string> = { DONE: 'Done', SKIPPED: 'Skipped', CURRENT: 'Current step', UPCOMING: 'Not started' };

/**
 * A guided journey (web GuidanceJourneyWorkspace): where it stands, the one step to do now, the ordered steps and what
 * has been recorded. Everything shown is the producer's own; skip and dismiss are its QUIET actions, kept behind "More".
 */
export function GuidanceJourneyWorkspace({ block, ...props }: { block: Block<'TASK_GUIDE'> } & BlockProps) {
  const theme = useTheme();
  const [more, setMore] = useState(false);
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const primary = block.actions.find(a => a.style === 'PRIMARY');
  const quiet = block.actions.filter(a => a.style === 'QUIET');
  // "Add a missing detail" actions (at most two, SECONDARY) sit with the current step; the web layout leaves them out.
  const secondary = block.actions.filter(a => a.style === 'SECONDARY');
  const outline = block.outline ?? [];
  const percent = journeyPercent(block.progress);
  // The step to do now sits in the middle of the strip, with what came before and after it on either side.
  const rail = useRef<ComponentRef<typeof ScrollView>>(null);
  const place = useRef<{ strip?: number; step?: { x: number; width: number } }>({});
  const centre = () => { const { strip, step } = place.current; if (strip && step) rail.current?.scrollTo({ x: centred(step, strip), animated: false }); };
  return (
    <Card theme={theme}>
      <View style={styles.journeyHead}>
        <View style={styles.fillRow}>
          {block.eyebrow.length ? <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{journeyWords(block.eyebrow.join(' · '))}</Text> : null}
          <Heading theme={theme}>{block.title}</Heading>
        </View>
        {quiet.length ? (
          <Pressable accessibilityRole="button" accessibilityLabel="More options for this guide" accessibilityState={{ expanded: more }}
            onPress={() => setMore(m => !m)} style={[styles.moreButton, { backgroundColor: theme.tint }]}>
            <Text style={[styles.small, styles.bold, { color: theme.onTint }]}>More</Text>
            <Icon name={more ? 'up' : 'down'} size={16} color={theme.onTint} />
          </Pressable>
        ) : null}
      </View>
      {block.chips.length ? (
        <View style={styles.chips}>
          {block.chips.map(chip => <Text key={chip.label} style={[styles.chip, { backgroundColor: theme.subtle, color: theme.text }]}>{readable(chip.label)}</Text>)}
        </View>
      ) : null}
      {more && quiet.length ? (
        <View style={styles.actions}>
          {quiet.map(action => (
            <ActionButton key={action.id} label={journeyWords(action.label)} support={actionSupport(action, context)} busy={props.busy}
              onAsk={request => { setMore(false); props.onAsk(request); }} />
          ))}
        </View>
      ) : null}
      <Text style={[styles.body, { color: theme.text }]}>{block.summary}</Text>
      {block.progress ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel={`Guide progress, ${block.progress.label}`}
          accessibilityValue={{ min: 0, max: 100, now: percent }} style={styles.gapSmall}>
          <View style={[styles.track, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
            <View style={[styles.fill, { width: `${percent}%`, backgroundColor: theme.brand }]} />
          </View>
          <Text style={[styles.small, styles.bold, { color: theme.text }]}>{block.progress.label}</Text>
        </View>
      ) : null}
      {outline.length ? (
        // One horizontal strip, so the steps never push the current step below the fold (the web's phone layout).
        <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Steps in this guide" contentContainerStyle={styles.rail}
          onLayout={e => { place.current.strip = e.nativeEvent.layout.width; centre(); }}>
          {outline.map((step, index) => (
            <View key={step.stepId} onLayout={step.state === 'CURRENT' ? e => { place.current.step = e.nativeEvent.layout; centre(); } : undefined} accessible accessibilityLabel={`Step ${index + 1}, ${step.title}, ${RAIL_STATE[step.state]}${step.optional ? ', optional' : ''}`}
              style={[styles.railStep, { borderColor: step.state === 'CURRENT' ? theme.brand : theme.border, backgroundColor: step.state === 'CURRENT' ? theme.surface : theme.subtle }]}>
              <Text style={[styles.small, { color: theme.text, fontWeight: step.state === 'CURRENT' ? '700' : '400' }]}>{STEP_MARK[step.state]} {index + 1}. {step.title}</Text>
              <Text style={[styles.small, { color: theme.muted }]}>{RAIL_STATE[step.state]}{step.optional ? ' · Optional' : ''}</Text>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {block.main ? (
        <View style={[styles.callout, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.brand }]}>{block.main.title}</Text>
          <Text style={[styles.body, { color: theme.text }]}>{block.main.body}</Text>
          {block.main.facts.map(f => <Fact key={f.label} theme={theme} label={f.label} value={f.value} />)}
          {primary ? <ActionButton label={primary.label} primary support={actionSupport(primary, context)} busy={props.busy} onAsk={props.onAsk} /> : null}
          {secondary.map(action => <ActionButton key={action.id} label={action.label} support={actionSupport(action, context)} busy={props.busy} onAsk={props.onAsk} />)}
        </View>
      ) : (
        <View style={[styles.callout, { borderColor: theme.positive, backgroundColor: theme.subtle }]}>
          <Text style={[styles.small, { color: theme.text }]}>{block.summary}</Text>
        </View>
      )}
      {block.history.length ? (
        <View style={styles.section} accessibilityLabel="What has been recorded">
          <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.muted }]}>What has been recorded</Text>
          {block.history.map((h, i) => <Text key={`${h.label}-${i}`} style={[styles.small, { color: theme.text }]}>{h.label} · {h.value}</Text>)}
        </View>
      ) : null}
    </Card>
  );
}

/** The journey list's "Open journey", read in place and shown in the list card with a way back (web GuidanceJourneyList). */
function JourneyListBlock({ block, ...props }: { block: Block<'GROUPED_LIST'> } & BlockProps) {
  const theme = useTheme();
  const readInPlace = useReadInPlace();
  const [opening, setOpening] = useState<string | null>(null);
  const [opened, setOpened] = useState<OpenedJourney | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const request = useRef(0);
  if (!readInPlace) return <GenericGroupedList block={block} {...props} />;

  const onAsk: BlockProps['onAsk'] = req => {
    if (!opensJourney(req)) return props.onAsk(req);
    const mine = ++request.current;
    setNotice(null); setOpened(null); setOpening(req.launchContext!.entityId!);
    void readInPlace(req).then(answer => {
      if (mine !== request.current) return;
      const read = readJourney(answer);
      if ('opened' in read) setOpened(read.opened);
      else { setOpening(null); setNotice(read.unavailable); }
    });
  };
  const back = () => { request.current += 1; setOpening(null); setOpened(null); };

  if (opening) {
    return (
      <View style={styles.stack}>
        <Pressable accessibilityRole="button" accessibilityLabel="My guides" onPress={back} style={[styles.moreButton, { backgroundColor: theme.tint, alignSelf: 'flex-start' }]}>
          <Icon name="back" size={16} color={theme.onTint} />
          <Text style={[styles.small, styles.bold, { color: theme.onTint }]}>My guides</Text>
        </Pressable>
        {!opened ? <View style={styles.inline}><ActivityIndicator color={theme.brand} /><Text style={[styles.small, { color: theme.muted }]}>Opening this guide…</Text></View> : (
          <>
            {/* Its own actions name the read that opened it as their source. */}
            <GuidanceJourneyWorkspace block={opened.workspace} {...props} executionId={opened.answer.executionId}
              pendingUnsupported={opened.answer.unsupported.pendingKinds.length > 0} />
            {opened.boundary ? <Text style={[styles.small, { color: theme.muted }]}>{opened.boundary}</Text> : null}
          </>
        )}
      </View>
    );
  }
  return (
    <View style={styles.stack}>
      {notice ? <Text accessibilityRole="alert" style={[styles.small, styles.notice, { color: theme.text, borderColor: theme.caution }]}>{notice}</Text> : null}
      <GenericGroupedList block={block} {...props} onAsk={onAsk} />
    </View>
  );
}

function TaskGuideCard({ block, ...props }: { block: Block<'TASK_GUIDE'> } & BlockProps) {
  const theme = useTheme();
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const byId = new Map(block.actions.map(a => [a.id, a]));
  const inNotes = new Set(block.notes.map(n => n.actionId).filter((id): id is string => !!id && byId.has(id)));
  return (
    <Card theme={theme}>
      {block.eyebrow.length ? <Text style={[styles.small, { color: theme.muted }]}>{block.eyebrow.join(' · ')}</Text> : null}
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.summary}</Text>
      {block.chips.length ? (
        <View style={styles.chips}>
          {block.chips.map(chip => (
            <Text key={chip.label} style={[styles.chip, { backgroundColor: theme.subtle, color: chip.kind === 'PRIORITY_HIGH' ? theme.critical : theme.text }]}>{chip.label}</Text>
          ))}
        </View>
      ) : null}
      {block.progress ? <Text style={[styles.small, { color: theme.muted }]}>{block.progress.label}</Text> : null}
      {block.outline?.length ? (
        <View style={styles.section}>
          {block.outline.map(step => (
            <Text key={step.stepId} accessibilityLabel={`${step.title}, ${STEP_STATE[step.state]}${step.optional ? ', optional' : ''}`}
              style={[styles.small, { color: step.state === 'UPCOMING' ? theme.muted : theme.text, fontWeight: step.state === 'CURRENT' ? '700' : '400' }]}>
              {STEP_MARK[step.state]} {step.title}{step.optional ? ' (optional)' : ''}
            </Text>
          ))}
        </View>
      ) : null}
      {block.tip ? (
        <View style={[styles.callout, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
          <Text style={[styles.bold, styles.small, { color: theme.text }]}>{block.tip.title}</Text>
          <Text style={[styles.small, { color: theme.text }]}>{block.tip.body}</Text>
        </View>
      ) : null}
      {block.main ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{block.main.title}</Text>
          <Text style={[styles.body, { color: theme.text }]}>{block.main.body}</Text>
          {block.main.facts.map(f => <Fact key={f.label} theme={theme} label={f.label} value={f.value} />)}
        </View>
      ) : null}
      {block.history.length ? (
        <View style={styles.section}>{block.history.map(h => <Fact key={h.label} theme={theme} label={h.label} value={h.value} />)}</View>
      ) : null}
      {block.notes.map(note => {
        const action = note.actionId ? byId.get(note.actionId) : undefined;
        return (
          <View key={note.id} style={[styles.row, { borderColor: theme.border }]}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>{note.title}</Text>
            <Text style={[styles.small, { color: theme.text }]}>{note.body}</Text>
            {action ? <ActionButton label={action.label} support={actionSupport(action, context)} busy={props.busy} onAsk={props.onAsk} /> : null}
          </View>
        );
      })}
      <Actions actions={block.actions.filter(a => !inNotes.has(a.id))} {...props} />
    </Card>
  );
}

const WORKFLOW_STATUS: Record<string, string> = { PENDING: 'In progress', COMPLETED: 'Done', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };

export function WorkflowProgressBlock({ block, ...props }: { block: Block<'WORKFLOW_PROGRESS'> } & BlockProps) {
  const theme = useTheme();
  const activeHome = useUploadHome();
  const done = block.status === 'COMPLETED';
  const tone = done ? theme.positive : block.status === 'PENDING' ? theme.brand : theme.muted;
  return (
    <Card theme={theme} accent={done ? undefined : tone}>
      <View style={done ? styles.doneHead : styles.gapSmall}>
        {done ? <DoneMark /> : null}
        <View style={done ? styles.fillRow : styles.gapSmall}>
          <Text style={[styles.small, styles.bold, { color: tone }]}>{WORKFLOW_STATUS[block.status] ?? block.status}</Text>
          <Heading theme={theme}>{block.title}</Heading>
        </View>
      </View>
      <Text style={[styles.body, { color: theme.text }]}>{block.description}</Text>
      {block.details.map(d => <Fact key={d.label} theme={theme} label={d.label} value={d.value} />)}
      <Actions actions={block.actions} {...props} />
      {done && block.id.startsWith('maintenance-completed-') && activeHome && props.propertyId === activeHome && !props.pendingUnsupported ? (
        <Btn theme={theme} label="View home history" disabled={props.busy} onPress={() => props.onAsk({
          message: 'Show my home timeline', launchContext: { surface: 'MOBILE_ASK', operationId: 'HOME_TIMELINE_EVENTS', sourceExecutionId: props.executionId },
        })} />
      ) : null}
    </Card>
  );
}

/** Readiness as a bar. `percent` is the domain's own figure and `basis` says what it counts; nothing is recomputed. */
export function ProgressBlock({ block, ...props }: { block: Block<'PROGRESS'> } & BlockProps) {
  const theme = useTheme();
  const percent = Math.max(0, Math.min(100, Math.round(block.percent)));
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Intro text={block.description} /> : null}
      <View accessible accessibilityRole="progressbar" accessibilityLabel={`${percent}%, ${block.basis}`}
        accessibilityValue={{ min: 0, max: 100, now: percent }} style={styles.gapSmall}>
        <Text style={[styles.metricValue, { color: theme.text }]}>{percent}%</Text>
        <View style={[styles.track, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
          <View style={[styles.fill, { width: `${percent}%`, backgroundColor: theme.brand }]} />
        </View>
        <Text style={[styles.small, { color: theme.muted }]}>{block.basis}</Text>
      </View>
      {block.metrics.length ? (
        <View style={styles.metrics}>
          {block.metrics.map(m => (
            <View key={m.label} accessible accessibilityLabel={`${m.label}: ${m.value}`} style={[styles.metric, { backgroundColor: theme.subtle }]}>
              <Text style={[styles.small, { color: theme.muted }]}>{m.label}</Text>
              <Text style={[styles.metricValue, { color: toneColor(theme, m.tone) }]}>{m.value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {block.nextSteps.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>Next steps</Text>
          {block.nextSteps.map((step, i) => <ListRow key={step.id} item={step} first={i === 0} lone={block.nextSteps.length === 1} {...props} />)}
        </View>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

const PRIORITY_LABEL: Record<string, string> = { DO_NOW: 'Do now', PLAN_SOON: 'Plan soon', WATCH: 'Watch', OPTIONAL: 'Optional', NO_ACTION: 'No action needed' };
const BUCKET_LABEL: Record<string, string> = { NOW: 'Now', SOON: 'Soon', PLAN: 'Plan', CONSIDER: 'Consider' };

type PriorityItem = Block<'PRIORITY_LIST'>['items'][number];
interface PriorityProps extends BlockProps { item: PriorityItem; home: string; ask(message: string, launch: Partial<NonNullable<AskRequest['launchContext']>>): ActionSupport }

/** Acknowledge / remind later on one home action. A failure is shown and nothing is sent again on its own. */
function useHomeActionCommands(propertyId: string, item: PriorityItem) {
  const windowEnd = item.presentation?.timing.windowEnd ?? null;
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<CommandOutcome | null>(null);
  // Checked synchronously: a second tap can land before the disabled state renders.
  const inFlight = useRef(false);
  const settled = outcome !== null && outcome.kind !== 'failed';
  const send = async (command: HomeActionCommand, at?: string) => {
    inFlight.current = true;
    if (alive.current) { setHeld(null); setSaving(true); setOutcome(null); }
    const result = await runHomeActionCommand(api.homeActions, propertyId, item.homeActionId, command, windowEnd, at);
    inFlight.current = false;
    if (!alive.current) return;
    setSaving(false);
    setOutcome(result);
    if ('message' in result) haptics.failed(); else if (!at) haptics.tap();
    if (!('message' in result) && at) setRemindedAt(at);
  };
  /** A reminder waits a few seconds before it is sent: taking the action off the list has no way back on the server. */
  const [held, setHeld] = useState<string | null>(null);
  const [remindedAt, setRemindedAt] = useState<string | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; send(): void } | null>(null);
  const alive = useRef(true);
  const flush = () => { const p = pending.current; if (!p) return; clearTimeout(p.timer); pending.current = null; p.send(); };
  const undo = () => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null; setHeld(null); };
  useEffect(() => {
    alive.current = true;
    // Leaving the app or the answer keeps the reminder that was asked for.
    const leaving = AppState.addEventListener('change', next => { if (next === 'background') flush(); });
    return () => { alive.current = false; leaving.remove(); flush(); };
  }, []);
  const run = async (command: HomeActionCommand, when?: string) => {
    if (inFlight.current || pending.current || settled) return;
    if (command === 'ACKNOWLEDGE') return send(command);
    const at = when ?? reminderAt(windowEnd);
    const mine = { timer: setTimeout(flush, HOLD_MS), send: () => void send(command, at) };
    pending.current = mine;
    setOutcome(null);
    setHeld(at);
    haptics.tap();
    void AccessibilityInfo.isScreenReaderEnabled().then(on => {
      if (on && pending.current === mine) { clearTimeout(mine.timer); mine.timer = setTimeout(flush, HOLD_SPOKEN_MS); }
    }).catch(() => undefined);
  };
  return {
    controls: (item.presentation?.controls ?? []).filter(c => offersCommand(c.command, windowEnd)), run, disabled: saving || settled || held !== null, failed: outcome?.kind === 'failed',
    windowEnd,
    /** Being sent, or about to be: its review would be cut short by it. */
    waiting: saving || held !== null,
    undo: held ? undo : null,
    /** Set aside, or gone: opening its review would only say it is no longer active. */
    away: outcome?.kind === 'reminder' || outcome?.kind === 'gone',
    said: held ? `We’ll remind you ${reminderWords(held)}.` : !outcome ? null : 'message' in outcome ? outcome.message
      : outcome.kind === 'acknowledged' ? 'Acknowledged.' : remindedAt ? `Reminder set for ${reminderWords(remindedAt)}.` : 'Reminder set.',
  };
}
type Commands = ReturnType<typeof useHomeActionCommands>;

function CommandResult({ commands }: { commands: Commands }) {
  const theme = useTheme();
  if (!commands.said) return null;
  const words = <Text accessibilityLiveRegion="polite" style={[styles.small, { flexShrink: 1, color: commands.failed ? theme.critical : theme.text }]}>{commands.said}</Text>;
  if (!commands.undo) return words;
  return (
    <View style={styles.reminder}>
      {words}
      <Pressable accessibilityRole="button" accessibilityLabel="Undo reminder" onPress={commands.undo} style={({ pressed }) => [styles.undo, { opacity: pressed ? 0.6 : 1 }]}>
        <Text style={[styles.compactText, { color: theme.brand }]}>Undo</Text>
      </Pressable>
    </View>
  );
}

/** Whether its task was marked done from this answer. */
const useDone = (executionId: string, item: PriorityItem) => { const mark = useQuickMark(executionId, item.doneTaskId ?? ''); return !!item.doneTaskId && mark === 'done'; };

/** What can be done with one home action: its review first, then the quick answers. */
function PrioritySteps({ item, ask, commands, raised, before, ...props }: PriorityProps & { commands: Commands; raised?: boolean; before?(run: () => void): void }) {
  const theme = useTheme();
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const disabled = commands.disabled || !!props.busy;
  const reviewBusy = props.busy || commands.waiting;
  const [choosing, setChoosing] = useState<HomeActionCommand | null>(null);
  const times = choosing ? reminderChoices(commands.windowEnd) : null;
  const remind = (at: string) => { const command = choosing; setChoosing(null); if (command) void commands.run(command, at); };
  const step = (label: string, press: () => void, expanded?: boolean, wide = false) => (
    <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }} disabled={disabled} onPress={press}
      style={({ pressed }) => [styles.action, !wide && styles.compact, { backgroundColor: raised ? theme.surface : theme.tint, opacity: disabled ? 0.55 : pressed ? 0.8 : 1 }]}>
      <Text style={[wide ? styles.actionText : styles.compactText, { color: theme.onTint }]}>{label}</Text>
    </Pressable>
  );
  const dealt = useDone(props.executionId, item);
  // The person already did it: nothing else is left to ask about.
  if (dealt) return <Text accessibilityLiveRegion="polite" style={[styles.small, styles.bold, { color: theme.positive }]}>Done</Text>;
  const done = item.doneTaskId && !commands.away
    ? ask(COMPLETE_TASK_MESSAGE, { operationId: 'MAINTENANCE_TASK_COMPLETE', entityType: 'MAINTENANCE_TASK', entityId: item.doneTaskId }) : null;
  return (
    <View style={styles.actions}>
      {done ? <ActionButton primary label="Mark done" support={done} busy={reviewBusy || disabled} onAsk={props.onAsk} before={before} /> : null}
      {commands.away ? null : item.inlineLaunch ? (
        <ActionButton primary={!done} compact={false} raised={raised} label={/^why\b/i.test(item.inlineLaunch.label) ? 'See what to do' : item.inlineLaunch.label} busy={reviewBusy} onAsk={props.onAsk} before={before}
          support={ask(item.inlineLaunch.message, { entityType: 'HOME_ACTION', entityId: item.homeActionId, operationId: item.inlineLaunch.operationId, actionId: item.homeActionId })} />
      ) : item.cta ? (
        <ActionButton primary label={item.cta.label} support={actionSupport(item.cta, context)} busy={reviewBusy} onAsk={props.onAsk} before={before} />
      ) : null}
      {commands.controls.length && !commands.away && !commands.undo ? (
        <View style={commands.controls.length === 1 ? styles.actions : styles.wrap}>
          {commands.controls.map(control => {
            const reminder = control.command !== 'ACKNOWLEDGE';
            // The server's words name one day; here the day is chosen next.
            return step(reminder ? 'Remind me later' : control.label, () => (reminder ? setChoosing(c => (c ? null : control.command)) : void commands.run(control.command)), reminder ? choosing !== null : undefined, commands.controls.length === 1);
          })}
        </View>
      ) : null}
      {times && !commands.away && !commands.waiting && !disabled ? (
        <View accessibilityLabel="When to remind you" style={styles.times}>
          <Text style={[styles.small, { color: theme.text }]}>When should we remind you?</Text>
          <View style={styles.wrap}>{times.quick.map(t => step(t.label, () => remind(t.at)))}</View>
          {times.days ? <DateField label="Reminder date" value="" min={times.days.min} max={times.days.max} onChange={day => { if (day) remind(morningOf(day)); }} /> : null}
        </View>
      ) : null}
      <CommandResult commands={commands} />
    </View>
  );
}

const reasonOf = (item: PriorityItem) => item.presentation?.summary ?? item.whyThisAppeared;
const badgeOf = (item: PriorityItem) => (item.rawPriority ? BUCKET_LABEL[item.rawPriority] : PRIORITY_LABEL[item.consumerPriority]);
const dueOf = (item: PriorityItem) => (item.deadlineAt ? `${dueWord(item.deadlineAt)} ${formatRecordedDate(item.deadlineAt)}` : null);

/** The top-ranked action, open: its reason and what to do are already here. */
function PriorityLead({ home, ...props }: PriorityProps) {
  const { item } = props;
  const theme = useTheme();
  const commands = useHomeActionCommands(home, item);
  const icon = iconFor(item.title, 'home');
  const tint = iconTint(theme, icon);
  const [badge, reason, due] = [badgeOf(item), reasonOf(item), dueOf(item)];
  return (
    <View style={[styles.panel, { backgroundColor: tint.bg }]}>
      <View style={[styles.panelArt, { backgroundColor: theme.surface }]}><Icon name={icon} size={76} color={tint.fg} strokeWidth={1.3} /></View>
      <View accessible accessibilityLabel={['First', badge, item.title, reason, due].filter(Boolean).join(', ')} style={styles.leadWords}>
        <View style={styles.inline}>
          {item.consumerPriority === 'DO_NOW' ? <View style={[styles.dot, { backgroundColor: theme.critical }]} /> : null}
          <Text style={[styles.small, styles.bold, { color: item.consumerPriority === 'DO_NOW' ? theme.critical : tint.fg }]}>{badge}</Text>
        </View>
        <Text style={[styles.leadTitle, styles.besideArt, { color: theme.text }]}>{item.title}</Text>
        {reason ? <Text style={[styles.body, { color: theme.text }]}>{reason}</Text> : null}
        {due ? <Text style={[styles.small, styles.bold, { color: theme.text }]}>{due}</Text> : null}
      </View>
      <PrioritySteps {...props} home={home} commands={commands} raised />
    </View>
  );
}

function PriorityRow({ home, first, badged, ...props }: PriorityProps & { first: boolean; badged: boolean }) {
  const { item } = props;
  const theme = useTheme();
  const sheet = useSheet();
  const dealt = useDone(props.executionId, item);
  // Held here, not in the sheet: closing it must not forget that this was already answered.
  const commands = useHomeActionCommands(home, item);
  const icon = iconFor(item.title, 'home');
  const [badge, reason, due] = [badgeOf(item), reasonOf(item), dueOf(item)];
  const why = item.presentation?.whyItMatters;
  const facts = homeFacts(item.presentation?.keyFacts ?? [], item.title);
  const small = [badged ? badge : null, due].filter(Boolean).join(' · ');
  return (
    <View style={[styles.row, first ? styles.firstRow : { borderColor: theme.border }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={[badge, item.title, reason, due].filter(Boolean).join(', ')} accessibilityHint="Shows what you can do" onPress={sheet.open}
        style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
        <IconTile name={icon} />
        <View style={styles.rowWords}>
          <Text style={[styles.rowTitle, { color: dealt ? theme.muted : theme.text }, dealt && styles.struck]}>{item.title}</Text>
          {reason ? <Text numberOfLines={2} style={[styles.small, { color: theme.muted }]}>{reason}</Text> : null}
          {dealt ? <Text style={[styles.small, styles.bold, { color: theme.positive }]}>Done</Text> : small ? <Text style={[styles.small, styles.bold, { color: item.consumerPriority === 'DO_NOW' ? theme.critical : theme.muted }]}>{small}</Text> : null}
        </View>
        <Icon name="next" size={18} color={theme.muted} />
      </Pressable>
      {sheet.visible ? null : <CommandResult commands={commands} />}
      <Sheet sheet={sheet} label={item.title}>
        <View style={styles.sheetHead}>
          <IconTile name={icon} size={54} />
          <View style={styles.rowWords}>
            <Text accessibilityRole="header" style={[styles.leadTitle, { color: theme.text }]}>{item.title}</Text>
            <Text style={[styles.small, { color: theme.muted }]}>{[badge, due].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
        {reason ? <Text style={[styles.body, { color: theme.text }]}>{reason}</Text> : null}
        {why && why !== reason ? <Text style={[styles.body, { color: theme.muted }]}>{why}</Text> : null}
        {facts.length ? <View style={styles.facts}>{facts.map(f => <Fact key={f.label} theme={theme} label={f.label} value={f.value} />)}</View> : null}
        <PrioritySteps {...props} home={home} commands={commands} before={run => sheet.close(run)} />
      </Sheet>
    </View>
  );
}

const PRIORITY_SHOWN = 6;
/** From here on, finding one by its name is quicker than scrolling. */
const PRIORITY_SEARCH_AT = 12;

/**
 * The ranked Home Actions feed (web PriorityListBlock): the first one open, the rest as rows with their details in a
 * sheet. A "review" launch and the timing filters are new Ask messages with the same context the web sends;
 * acknowledge and remind-later run on the Home Actions route.
 */
export function PriorityListBlock({ block, introduced, ...props }: { block: Block<'PRIORITY_LIST'>; introduced?: boolean } & BlockProps) {
  const [strip, show] = useActiveInView();
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const ask = (message: string, launch: Partial<NonNullable<AskRequest['launchContext']>>): ActionSupport => props.pendingUnsupported
    ? { kind: 'unsupported', reason: 'PENDING' }
    : { kind: 'ask', request: { message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, ...launch } } };
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? block.items.filter(item => { const text = `${item.title} ${reasonOf(item) ?? ''}`.toLowerCase(); return words.every(w => text.includes(w)); }) : block.items;
  const lead = words.length ? undefined : found[0];
  const others = words.length ? found : found.slice(1);
  const rows = all || words.length ? others : others.slice(0, PRIORITY_SHOWN);
  // A list of one kind needs no label saying so on every row.
  const badged = new Set(block.items.map(badgeOf)).size > 1;
  return (
    <View style={styles.list}>
      {introduced ? null : <View style={styles.listHead}><Heading theme={theme}>{block.title}</Heading></View>}
      {block.filters?.length ? (
        <ScrollView ref={strip} horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.filters}>
          {block.filters.map(filter => {
            const support = ask(filter.message, { entityType: 'HOME_ACTION_FILTER', entityId: '', operationId: 'HOME_ACTIONS' });
            const active = props.refining ? filter.message === props.refining : filter.active;
            const enabled = support.kind === 'ask' && !props.busy && !active;
            return (
              <Pressable key={filter.id} onLayout={filter.active ? show : undefined} accessibilityRole="button" accessibilityState={{ selected: active, disabled: !enabled }}
                accessibilityLabel={`${filter.label}, ${filter.count}`} disabled={!enabled}
                onPress={() => support.kind === 'ask' && (props.onRefine ?? props.onAsk)(support.request)}
                style={[styles.filter, styles.inline, { backgroundColor: active ? theme.brand : theme.subtle }]}>
                <Text style={[styles.filterText, { color: active ? theme.brandText : theme.text }]}>{filter.label}</Text>
                <Text style={[styles.filterText, styles.count, { color: active ? theme.brandText : theme.muted }]}>{filter.count}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {props.refineFailed ? <RefineFailed /> : null}
      <View style={[styles.list, props.refining ? styles.updating : null]}>
      {block.items.length >= PRIORITY_SEARCH_AT ? (
        <TextInput accessibilityLabel={`Search ${block.title}`} value={query} onChangeText={setQuery} placeholder="Search actions" placeholderTextColor={theme.muted} autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
          style={[styles.findInput, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
      ) : null}
      {words.length ? (found.length ? null : <Text accessibilityLiveRegion="polite" style={[styles.body, styles.inset, { color: theme.muted }]}>No action matches “{query.trim()}”.</Text>)
        : lead ? <PriorityLead key={lead.homeActionId} item={lead} home={block.propertyId} ask={ask} {...props} />
        : <Text style={[styles.body, styles.inset, { color: theme.muted }]}>Nothing needs attention right now.</Text>}
      {rows.length ? (
        <View style={[styles.rows, { backgroundColor: theme.surface }, lift(theme)]}>
          {rows.map((item, i) => <PriorityRow key={item.homeActionId} item={item} first={i === 0} badged={badged} home={block.propertyId} ask={ask} {...props} />)}
        </View>
      ) : null}
      {!words.length && others.length > PRIORITY_SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(v => !v)} style={[styles.more, styles.inset]}>
          <Text style={[styles.actionText, { color: theme.brand }]}>{all ? 'Show fewer' : `Show ${others.length - PRIORITY_SHOWN} more`}</Text>
        </Pressable>
      ) : null}
      {block.truncated ? <Text style={[styles.small, styles.inset, { color: theme.muted }]}>Showing the top {block.items.length}.</Text> : null}
      </View>
    </View>
  );
}

/** The US air quality index in the EPA's words. */
const airWords = (aqi: number) => aqi <= 50 ? 'Good' : aqi <= 100 ? 'Moderate' : aqi <= 150 ? 'Unhealthy for sensitive groups' : aqi <= 200 ? 'Unhealthy' : aqi <= 300 ? 'Very unhealthy' : 'Hazardous';
const DROUGHT_WORDS: Record<string, string> = { None: 'No drought', D0: 'Abnormally dry', D1: 'Moderate drought', D2: 'Severe drought', D3: 'Extreme drought', D4: 'Exceptional drought' };

const SEVERITY: Record<string, string> = { action: 'Act now', watch: 'Watch', info: 'For your information' };

/**
 * The home's environment report (web EnvironmentReportBlock), condensed for a phone: the summary, current conditions,
 * what it means for the home, preparation checklists and open questions, each with its row actions. The charts,
 * history and hazard maps of the web report are not drawn here.
 */
export function EnvironmentReportBlock({ block, ...props }: { block: Block<'ENVIRONMENT_REPORT'> } & BlockProps) {
  const theme = useTheme();
  const current = block.sections?.weather?.status === 'ok' ? block.sections.weather.data?.current : undefined;
  const air = block.sections?.airQuality?.status === 'ok' ? block.sections.airQuality.data?.current : undefined;
  const dry = block.sections?.drought?.status === 'ok' ? block.sections.drought.data?.current : undefined;
  const readings = [
    air ? { label: 'Air quality', value: `${airWords(air.aqi)} · AQI ${Math.round(air.aqi)}`, bad: air.aqi > 100 } : null,
    dry ? { label: 'Drought in your county', value: DROUGHT_WORDS[dry.dominantCategory] ?? dry.dominantCategory, bad: /^D[2-4]$/.test(dry.dominantCategory) } : null,
  ].filter(r => r !== null);
  const unavailable = Object.entries(block.sections ?? {})
    .filter(([, section]) => (section as { status?: string } | undefined)?.status === 'unavailable').length;
  const insights = block.insights ?? [];
  const preparations = block.preparations ?? [];
  const questions = block.questions ?? [];
  const hasDetails = insights.length > 0 || preparations.length > 0 || questions.length > 0 || !block.conditionSourcesComplete || unavailable > 0;
  const summaryNote = current && readings.length
    ? block.summary.replace(/\s*(?:Current weather is|Air quality is|Drought monitor status is)[^.]*\./gi, '').trim()
    : block.summary;
  return (
    <View style={styles.report}>
      <View style={[styles.panel, { backgroundColor: theme.tints[0].bg }]}>
        <View>
          <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{block.title}</Text>
          <Text style={[styles.small, { color: theme.tints[0].fg }]}>{[block.property.address, block.property.city, block.property.state].filter(Boolean).join(', ')}</Text>
        </View>
        {current ? (
          <View accessible style={styles.now}
            accessibilityLabel={`Now ${Math.round(current.temperatureF)} degrees, feels like ${Math.round(current.apparentTemperatureF)}. Humidity ${Math.round(current.humidityPercent)} percent, wind ${Math.round(current.windSpeedMph)} miles per hour`}>
            <Text style={[styles.temperature, { color: theme.text }]}>{Math.round(current.temperatureF)}°F</Text>
            <View style={styles.nowDetails}>
              <Text style={[styles.small, { color: theme.text }]}>Feels like {Math.round(current.apparentTemperatureF)}°F</Text>
              <Text style={[styles.small, { color: theme.text }]}>Humidity {Math.round(current.humidityPercent)}% · Wind {Math.round(current.windSpeedMph)} mph</Text>
            </View>
          </View>
        ) : null}
        {readings.map(r => (
          <View key={r.label} accessible style={styles.reading}>
            <Text style={[styles.small, styles.grow, { color: theme.text }]}>{r.label}</Text>
            <Text style={[styles.small, styles.bold, styles.shrink, { color: r.bad ? theme.caution : theme.text }]}>{r.value}</Text>
          </View>
        ))}
        {/* With the figures above and each insight below, the paragraph would only say them again. */}
        {current && insights.length ? null : summaryNote ? <Text style={[styles.body, { color: theme.text }]}>{summaryNote}</Text> : null}
        {!hasDetails ? <Text style={[styles.small, { color: theme.muted }]}>Updated {formatRecordedDate(block.generatedAt)}.</Text> : null}
      </View>
      {hasDetails ? (
      <Card theme={theme}>
      {insights.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>What it means for your home</Text>
          {insights.map(insight => (
            <View key={insight.id} style={[styles.row, { borderColor: theme.border }]}>
              <Text style={[styles.small, styles.bold, { color: insight.severity === 'action' ? theme.critical : insight.severity === 'watch' ? theme.caution : theme.muted }]}>
                {insight.isOfficialAlert ? 'Official alert · ' : ''}{SEVERITY[insight.severity] ?? insight.severity} · {insight.timeframe}
              </Text>
              <Text style={[styles.rowTitle, { color: theme.text }]}>{insight.title}</Text>
              <Text style={[styles.small, { color: theme.text }]}>{insight.homeImplication || insight.summary}</Text>
              {insight.recommendedActions.length ? <Points points={insight.recommendedActions.map(point)} theme={theme} small /> : null}
              <Text style={[styles.small, { color: theme.muted }]}>Source: {insight.source}</Text>
              <ItemActions actions={insight.actions} item={{ id: insight.entityId ?? insight.id, entityType: insight.entityType }} {...props} />
            </View>
          ))}
        </View>
      ) : null}
      {preparations.map(prep => (
        <View key={prep.id} style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{prep.title}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>{prep.progress.resolved} of {prep.progress.total} done · {prep.timeframe}</Text>
          {prep.items.map(item => (
            <View key={item.id} style={[styles.row, { borderColor: theme.border }]}>
              <Text accessibilityLabel={`${item.label}, ${item.status === 'CREATED' ? 'to do' : item.status === 'COMPLETED' ? 'done' : 'cancelled'}`}
                style={[styles.body, { color: item.status === 'CREATED' ? theme.text : theme.muted }]}>
                {item.status === 'COMPLETED' ? '✓ ' : item.status === 'CANCELED' ? '– ' : '○ '}{item.label}
              </Text>
              <ItemActions actions={item.actions} item={{ id: item.entityId, entityType: item.entityType }} {...props} />
            </View>
          ))}
        </View>
      ))}
      {questions.length ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>A few questions</Text>
          {questions.map(q => (
            <View key={q.id} style={[styles.row, { borderColor: theme.border }]}>
              <Text style={[styles.body, { color: theme.text }]}>{q.prompt}</Text>
              <Text style={[styles.small, { color: theme.muted }]}>{q.reason}</Text>
              <ItemActions actions={q.actions} item={{ id: q.entityId ?? q.id, entityType: q.entityType }} {...props} />
            </View>
          ))}
        </View>
      ) : null}
      {!block.conditionSourcesComplete || unavailable > 0
        ? <Text style={[styles.small, { color: theme.muted }]}>Some condition sources were unavailable, so this report may be incomplete.</Text> : null}
      <Text style={[styles.small, { color: theme.muted }]}>Updated {formatRecordedDate(block.generatedAt)}.</Text>
      </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { gap: 8, paddingHorizontal: 4 },
  headline: { ...HEADING, fontSize: 25, lineHeight: 32 },
  headlineMedium: { fontSize: 21, lineHeight: 28 },
  headlineSmall: { fontSize: 18, lineHeight: 25 },
  panelHead: { minHeight: 84, justifyContent: 'center', gap: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  order: { minHeight: TOUCH, gap: 4, flexShrink: 0 },
  choice: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10 },
  points: { gap: 10 },
  pointRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  bullet: { width: 6, height: 6, borderRadius: 3, marginTop: 9, marginLeft: 2 },
  bulletSmall: { marginTop: 7 },
  stepBadge: { minWidth: 26, minHeight: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, marginTop: -1 },
  stepNumber: { fontSize: 14, fontWeight: '700' },
  emergency: { borderRadius: 28, borderWidth: 2, overflow: 'hidden' },
  emergencyHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18 },
  emergencyBody: { padding: 18, gap: 16 },
  doneHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH },
  factLine: { paddingVertical: 12, gap: 2 },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowMore: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  rowTall: { alignItems: 'flex-start' },
  rowEnd: { alignSelf: 'center' },
  sheetTitleLong: { fontSize: 18, lineHeight: 25 },
  sheetAlone: { flex: 0 },
  quiet: { paddingHorizontal: 0, marginRight: 14, alignItems: 'flex-start' },
  note: { flexDirection: 'row', gap: 8, paddingHorizontal: 6 },
  list: { gap: 14 },
  listHead: { gap: 3, paddingHorizontal: 4 },
  inset: { paddingHorizontal: 6 },
  bleed: { marginHorizontal: -16, flexGrow: 0 },
  filters: { gap: 8, paddingHorizontal: 16 },
  timelineFilters: { gap: 8 },
  timelineFound: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  updating: { opacity: 0.45 },
  find: { gap: 6 },
  findInput: { minHeight: 48, borderWidth: 1, borderRadius: 24, paddingHorizontal: 18, fontSize: 16 },
  rows: { borderRadius: 26, paddingHorizontal: 16, paddingVertical: 2 },
  roomTasks: { gap: 12, marginBottom: 6 },
  roomSet: { gap: 12 },
  wholeHome: { borderRadius: 28, padding: 14, minHeight: 92, justifyContent: 'center' },
  wholeHomeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 14 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tilesStacked: { flexDirection: 'column', flexWrap: 'nowrap' },
  tile: { flexGrow: 1, flexBasis: '45%', maxWidth: '49%', borderRadius: 28 },
  tileWide: { maxWidth: '100%', flexBasis: 'auto' },
  tileArt: { borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  tileWords: { paddingHorizontal: 15, paddingTop: 11, paddingBottom: 14, gap: 1 },
  hero: { borderRadius: 30, padding: 20, gap: 16, overflow: 'hidden' },
  heroArt: { position: 'absolute', right: -14, top: -10, width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  heroWords: { gap: 4, paddingRight: 110 },
  heroTitle: { ...HEADING, fontSize: 23, lineHeight: 30 },
  heroButton: { alignSelf: 'flex-start', minHeight: 46, borderRadius: 23, paddingHorizontal: 22, justifyContent: 'center' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sheetTitle: { ...HEADING, flex: 1, fontSize: 21, lineHeight: 28 },
  sheetActions: { gap: 8 },
  removal: { gap: 8, marginTop: 8, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  tight: { gap: 2 },
  back: { alignSelf: 'flex-start', minHeight: 44 },
  sheetArt: { width: 84, borderRadius: 18, overflow: 'hidden' },
  journeyHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  fillRow: { flex: 1, gap: 2 },
  moreButton: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: TOUCH / 2, paddingHorizontal: 14 },
  rail: { gap: 8, paddingVertical: 2 },
  railStep: { minWidth: 160, maxWidth: 220, borderWidth: 1, borderRadius: 18, padding: 12, gap: 2 },
  notice: { borderWidth: 1, borderRadius: 18, padding: 12 },
  stack: { gap: 10 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderRadius: 26, padding: 18, gap: 10 },
  heading: { ...HEADING, fontSize: 18, lineHeight: 25 },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  struck: { textDecorationLine: 'line-through' },
  bold: { fontWeight: '700' },
  flat: { gap: 8 },
  panel: { borderRadius: 30, padding: 20, gap: 12, overflow: 'hidden' },
  panelArt: { position: 'absolute', right: -16, top: -16, width: 96, height: 96, borderRadius: 48, opacity: 0.55, alignItems: 'center', justifyContent: 'center', paddingRight: 6, paddingTop: 8 },
  besideArt: { paddingRight: 64 },
  leadWords: { gap: 6 },
  leadTitle: { ...HEADING, fontSize: 20, lineHeight: 27 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  shrink: { flexShrink: 1 },
  grow: { flex: 1 },
  marked: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  headMark: { paddingTop: 4 },
  point: { borderLeftWidth: 3, paddingLeft: 12, gap: 1 },
  part: { gap: 4, paddingVertical: 6 },
  factRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 14 },
  factValue: { fontWeight: '600', flexShrink: 1, textAlign: 'right', maxWidth: '100%' },
  report: { gap: 14 },
  reading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 16, rowGap: 2 },
  now: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', columnGap: 16, rowGap: 6 },
  temperature: { ...HEADING, fontSize: 56, lineHeight: 72, letterSpacing: -1.5 },
  nowDetails: { paddingBottom: 14 },
  count: { fontVariant: ['tabular-nums'] },
  times: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  compact: { alignSelf: 'flex-start', minHeight: TOUCH, borderRadius: TOUCH / 2, paddingHorizontal: 16, paddingVertical: 8 },
  reminder: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  undo: { minHeight: 44, minWidth: 60, alignItems: 'center', justifyContent: 'center' },
  compactText: { fontSize: 15, fontWeight: '600' },
  folded: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  period: { minHeight: TOUCH, paddingHorizontal: 18, borderRadius: TOUCH / 2, borderWidth: 1, justifyContent: 'center' },
  records: { minHeight: TOUCH, alignSelf: 'flex-start', justifyContent: 'center' },
  tableRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 13, gap: 8 },
  tableHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 6 },
  refiStrip: { flexDirection: 'row', gap: 8 },
  refiStat: { flex: 1, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 10, gap: 2 },
  refiStatValue: { ...HEADING, ...NUMS, fontSize: 17, lineHeight: 22 },
  kpiHeroValue: { ...HEADING, ...NUMS, fontSize: 24, lineHeight: 29, letterSpacing: -0.3 },
  microLabel: { fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.6 },
  healthCategoryRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 2 },
  healthCategoryText: { fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.7 },
  statusBoardKpiWrap: { gap: 8 },
  refiRowValue: { ...HEADING, ...NUMS, fontSize: 15, lineHeight: 21 },
  dateTile: { width: 44, height: 44, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 3 },
  dateTileHead: { width: '100%', paddingVertical: 2, alignItems: 'center' },
  dateTileMonth: { fontSize: 9, fontWeight: '700', letterSpacing: 0.6 },
  dateTileDay: { ...HEADING, fontSize: 17, lineHeight: 21 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  walletPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  walletPillText: { fontSize: 11, fontWeight: '700' },
  walletStack: { gap: 10 },
  walletPass: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  walletPassHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 9, gap: 8 },
  walletPassHeadLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  walletPassKind: { fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  walletPassBody: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 13, gap: 12 },
  checkRingHit: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  checkRing: { width: 24, height: 24, borderRadius: 12, borderWidth: 2 },
  checkRingDone: { width: 24, height: 24, borderRadius: 12, marginHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  homeTile: { flexGrow: 1, flexBasis: '45%', minHeight: 118, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, padding: 14, justifyContent: 'space-between', gap: 12 },
  homeTileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  homeTileStatus: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 4 },
  homeTileDot: { width: 7, height: 7, borderRadius: 4 },
  homeTileBadgeText: { fontSize: 10, fontWeight: '700' },
  homeTileWords: { gap: 2 },
  costHero: { gap: 10, paddingVertical: 4 },
  costHeroTop: { gap: 2 },
  costHeroTotal: { ...HEADING, fontSize: 28, lineHeight: 34, letterSpacing: -0.4 },
  stackedBar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', gap: 2 },
  stackedSlice: { height: '100%' },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  compareMatrix: { gap: 4 },
  compareHeader: { flexDirection: 'row', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, gap: 10 },
  compareCol: { flex: 1 },
  compareHomeName: { ...HEADING, fontSize: 14, lineHeight: 19 },
  compareRow: { paddingVertical: 10, gap: 6 },
  compareCells: { flexDirection: 'row', gap: 8 },
  compareCell: { flex: 1, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 8, gap: 4, justifyContent: 'center' },
  compareCellValue: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  lowestPill: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  lowestPillText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.2 },
  tableName: { flexShrink: 1, flexGrow: 1, flexBasis: 130 },
  amount: { alignItems: 'flex-end' },
  amountText: { ...HEADING, fontSize: 19, lineHeight: 26 },
  tiny: { fontSize: 12, lineHeight: 16 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 22, rowGap: 8 },
  metricWide: { flexBasis: '100%' },
  metricLead: { fontSize: 30, lineHeight: 40 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5, fontSize: 13, fontWeight: '600', overflow: 'hidden' },
  actions: { gap: 8, marginTop: 4 },
  actionStripBleed: { marginHorizontal: -4, flexGrow: 0 },
  actionStrip: { gap: 8, paddingHorizontal: 4, alignItems: 'center' },
  action: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 16, fontWeight: '600' },
  section: { gap: 8, marginTop: 2 },
  sectionTitle: { fontSize: 15, fontWeight: '600' },
  closingToggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 14, gap: 12 },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 11, gap: 8 },
  firstRow: { borderTopWidth: 0 },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH },
  rowWords: { flex: 1, gap: 2 },
  pressed: { opacity: 0.6 },
  rowTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  loneAction: { marginTop: 4 },
  underWords: { paddingLeft: 54 },
  more: { minHeight: TOUCH, justifyContent: 'center' },
  evidence: { gap: 2 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metric: { flexGrow: 1, flexBasis: '45%', borderRadius: 20, padding: 14, gap: 2 },
  metricValue: { ...HEADING, fontSize: 21, lineHeight: 29 },
  fact: { gap: 1 },
  timelineItem: { borderLeftWidth: 2, marginLeft: 7, paddingLeft: 18, paddingBottom: 14, gap: 8 },
  timelineDot: { position: 'absolute', left: -9, top: 1, width: 16, height: 16, borderRadius: 8, borderWidth: 3 },
  callout: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 6 },
  gapSmall: { gap: 6 },
  rowTrack: { height: 6, borderRadius: 999, overflow: 'hidden', marginVertical: 4 },
  track: { height: 10, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 999 },
  filter: { minHeight: TOUCH, borderRadius: TOUCH / 2, paddingHorizontal: 16, justifyContent: 'center' },
  filterText: { fontSize: 15, fontWeight: '600' },
});
