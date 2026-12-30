import { useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { DocumentDetailCard } from '../../documents/DocumentViews';
import { DOCUMENT_LIST_BLOCK_IDS, documentRef } from '../../documents/documents';
import { useOpenIntake } from '../../intake/IntakeContext';
import {
  GUIDANCE_JOURNEY_LIST_ID, GUIDANCE_JOURNEY_WORKSPACE_ID, journeyPercent, opensJourney, readJourney, useReadInPlace, type OpenedJourney,
} from '../journeys';
import { api } from '../../services';
import { haptics } from '../../ui/haptics';
import { RoomContents } from '../RoomContents';
import { useUploadHome } from '../UploadHome';
import { offersCommand, runHomeActionCommand, type CommandOutcome, type HomeActionCommand } from '../homeActionCommand';
import { Icon, IconTile, iconFor, type IconName } from '../../ui/Icon';
import { RoomArt } from '../../ui/RoomArt';
import { Sheet, useSheet } from '../../ui/Sheet';
import { HEADING, lift, TOUCH, toneColor, useTheme, type Theme } from '../../ui/theme';
import { ComparisonBlock, InsightBoardBlock, LifespanBlock, ScenarioComparisonBlock, TrendChartBlock } from './Wave2C';
import {
  ChangeSummaryList, DecisionProgressBlock, DecisionTraceBlock, MonitorBlock, OutcomeSummaryBlock, PreferenceReferenceBlock, ProactiveInsightBlock,
  RecommendationChangeBlock, WhyNowBlock,
} from './Wave2D';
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
  /** The answer's home: document rows read their current record from it. */
  propertyId?: string;
}

const UNSUPPORTED_ACTION: Record<UnsupportedReason, string> = {
  LINK: 'Available on the website',
  WORKFLOW: 'Needs an app update',
  PENDING: 'Needs an app update',
  INTAKE: 'Not available here',
};

/** Actions that take something away are named in the warning color. */
const REMOVES = /^(delete|remove|cancel|dismiss|discard)\b/i;

export function ActionButton({ label, support, primary, busy, onAsk, before }: {
  label: string; support: ActionSupport; primary?: boolean; busy?: boolean; onAsk: BlockProps['onAsk'];
  /** Runs first and carries on with the action when it is ready (a sheet closes before a file screen opens). */
  before?(run: () => void): void;
}) {
  const theme = useTheme();
  const openIntake = useOpenIntake();
  // Without a mounted intake sheet (never on the Ask screen) a file action says so instead of doing nothing.
  const resolved: ActionSupport = support.kind === 'intake' && !openIntake ? { kind: 'unsupported', reason: 'INTAKE' } : support;
  const enabled = resolved.kind !== 'unsupported' && !busy;
  const filled = primary && enabled;
  return (
    <Pressable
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
      style={({ pressed }) => [styles.action, { backgroundColor: filled ? theme.brand : theme.tint, opacity: !enabled ? 0.55 : pressed ? 0.8 : 1 }]}
    >
      <Text style={[styles.actionText, { color: filled ? theme.brandText : REMOVES.test(label) ? theme.critical : theme.onTint }]}>{label}</Text>
      {resolved.kind === 'unsupported' ? <Text style={[styles.small, { color: theme.muted }]}>{UNSUPPORTED_ACTION[resolved.reason]}</Text> : null}
    </Pressable>
  );
}

export function Actions({ actions, ...props }: { actions?: AskAction[] } & BlockProps) {
  if (!actions?.length) return null;
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  return (
    <View style={styles.actions}>
      {actions.map(action => (
        <ActionButton key={action.id} label={action.label} support={actionSupport(action, context)}
          primary={action.style === 'PRIMARY'} busy={props.busy} onAsk={props.onAsk} />
      ))}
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
  return (
    <View accessible={false} accessibilityLabel={label} style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      {mark ? <Icon name={mark} color={accent} size={26} /> : null}
      {children}
    </View>
  );
}

export function Heading({ children, theme }: { children: string; theme: Theme }) {
  return <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{children}</Text>;
}

/** The answer itself: a headline and plain text on the page, not another card. */
export function SummaryBlock({ block, ...props }: { block: Block<'SUMMARY'> } & BlockProps) {
  const theme = useTheme();
  const tone = toneColor(theme, block.tone);
  const mark = markFor(theme, tone);
  return (
    <View style={styles.summary}>
      {mark ? <Icon name={mark} color={tone} size={26} /> : null}
      <Text accessibilityRole="header" style={[styles.headline, { color: theme.text }]}>{block.headline ?? block.title}</Text>
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
      {block.chips?.length ? (
        <View style={styles.chips}>
          {block.chips.map(chip => (
            <Text key={chip.label} style={[styles.chip, { color: toneColor(theme, chip.tone), backgroundColor: theme.surface }]}>{chip.label}</Text>
          ))}
        </View>
      ) : null}
      {block.supportLine ? <Text style={[styles.small, { color: theme.muted }]}>{block.supportLine}</Text> : null}
      {block.bullets?.map((bullet, i) => (
        <Text key={i} style={[styles.body, { color: theme.text }]}>
          {'• '}{bullet.label ? <Text style={styles.bold}>{bullet.label}: </Text> : null}{bullet.body}
        </Text>
      ))}
      <Actions actions={block.actions} {...props} />
    </View>
  );
}

/** The short timing and cost labels some lists carry repeat facts in `meta` in other words: say each one once. */
function rowDetails(item: GroupedListItem): string[] {
  const short = (fact: string) => fact
    .replace(/^Completed (?=[A-Z])/, 'Done ').replace(/^Cancelled · updated /, 'Cancelled ')
    .replace(/^Estimated cost /, 'Est. ').replace(/^Actual cost /, 'Spent ').replace(/^Due date not recorded$/, 'No due date');
  const labels = [item.timingLabel, item.amountLabel].filter((v): v is string => Boolean(v));
  // Record states arrive as codes ("OVERDUE", "IN_PROGRESS"); anything else is already worded.
  const status = item.status && /^[A-Z]+(_[A-Z]+)*$/.test(item.status)
    ? item.status[0] + item.status.slice(1).toLowerCase().replace(/_/g, ' ') : item.status;
  // "Overdue" beside "Was due Aug 26" says it twice.
  const said = status === 'Overdue' && item.timingLabel?.startsWith('Was due');
  return [...new Set([said ? null : status, ...labels, ...item.meta.filter(fact => !labels.includes(short(fact)) && fact.toLowerCase() !== item.title.toLowerCase())].filter((v): v is string => Boolean(v)))];
}

const KIND_ICON: Record<string, IconName> = {
  MAINTENANCE_TASK: 'wrench', INVENTORY_ITEM: 'box', INVENTORY_ROOM: 'sofa', PROPERTY_RECORD: 'document', HOME_REPORT_EXPORT: 'document', WARRANTY: 'shield',
  INSURANCE_POLICY: 'shield', GUIDANCE_JOURNEY: 'calendar', HOME_EVENT: 'calendar',
};
const itemIcon = (item: GroupedListItem) => iconFor(item.title, KIND_ICON[item.entityType ?? ''] ?? 'home');

/** Confirm/edit/dismiss row controls are not offered as buttons here: the confirmation card owns those steps. */
const offered = (item: GroupedListItem) => (item.actions ?? []).filter(a => a.interactionType !== 'CONFIRM' && a.interactionType !== 'EDIT_PROPOSAL');

/** Everything about one row and what can be done with it. */
function ItemSheet({ item, sheet, children, ...props }: { item: GroupedListItem; sheet: ReturnType<typeof useSheet>; children?: ReactNode } & BlockProps) {
  const theme = useTheme();
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const actions = offered(item);
  const ordered = [...actions.filter(a => a.style === 'PRIMARY'), ...actions.filter(a => a.style !== 'PRIMARY')];
  return (
    <Sheet sheet={sheet} label={item.title}>
      <View style={styles.sheetHead}>
        <IconTile name={itemIcon(item)} size={54} />
        <Text accessibilityRole="header" style={[styles.sheetTitle, { color: theme.text }]}>{item.title}</Text>
      </View>
      {item.description ? <Text style={[styles.body, { color: theme.text }]}>{item.description}</Text> : null}
      <Details item={item} />
      {children}
      {item.warnings?.map(w => <Text key={w} style={[styles.small, { color: theme.caution }]}>{w}</Text>)}
      <View style={styles.sheetActions}>
        {ordered.map(action => (
          <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)} primary={action.style === 'PRIMARY'}
            busy={props.busy} onAsk={props.onAsk} before={run => sheet.close(run)} />
        ))}
      </View>
    </Sheet>
  );
}

/** A row's facts, with the timing in its tone's color. */
function Details({ item, lines }: { item: GroupedListItem; lines?: number }) {
  const theme = useTheme();
  const details = rowDetails(item);
  if (!details.length) return null;
  const toned = item.timingLabel && item.tone && item.tone !== 'DEFAULT' ? item.timingLabel : null;
  return (
    <Text numberOfLines={lines} style={[styles.small, { color: theme.muted }]}>
      {details.map((detail, i) => (
        <Text key={detail} style={detail === toned ? [styles.bold, { color: toneColor(theme, item.tone) }] : null}>{i ? ' · ' : ''}{detail}</Text>
      ))}
    </Text>
  );
}

function ListRow({ item, document, first, ...props }: { item: GroupedListItem; first?: boolean; document?: { open: boolean; onToggle(): void; onClose(): void } } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const doc = document ? documentRef(item) : null;
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const actions = offered(item);
  // Several things to do with a row live in its sheet; one stays on the row.
  const opens = actions.length > 1 && !doc;
  const words = (
    <View style={styles.rowWords}>
      <Text style={[styles.rowTitle, doc ? styles.link : null, { color: doc ? theme.brand : theme.text }]}>{item.title}</Text>
      {item.description ? <Text numberOfLines={opens ? 2 : undefined} style={[styles.small, { color: theme.text }]}>{item.description}</Text> : null}
      <Details item={item} lines={opens ? 2 : undefined} />
      {item.warnings?.map(w => <Text key={w} style={[styles.small, { color: theme.caution }]}>{w}</Text>)}
    </View>
  );
  const spoken = [item.title, item.description, ...rowDetails(item), ...(item.warnings ?? [])].filter(Boolean).join(', ');
  return (
    <View style={[styles.row, first ? styles.firstRow : { borderColor: theme.border }]}>
      {opens ? (
        <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint="Shows what you can do" onPress={sheet.open}
          style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
          <IconTile name={itemIcon(item)} />{words}<Icon name="next" size={18} color={theme.muted} />
        </Pressable>
      ) : doc && document ? (
        <Pressable accessibilityRole="button" accessibilityLabel={item.title} accessibilityHint="Shows the current record and its file"
          accessibilityState={{ expanded: document.open }} onPress={document.onToggle} style={styles.rowMain}>
          <IconTile name={itemIcon(item)} />{words}
        </Pressable>
      ) : <View accessible accessibilityLabel={spoken} style={styles.rowMain}><IconTile name={itemIcon(item)} />{words}</View>}
      {opens ? <ItemSheet item={item} sheet={sheet} {...props} /> : actions.length ? (
        <View style={[styles.rowActions, styles.underWords]}>
          {actions.map(action => (
            <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)}
              primary={action.style === 'PRIMARY'} busy={props.busy} onAsk={props.onAsk} />
          ))}
        </View>
      ) : null}
      {doc && document?.open && props.propertyId ? <DocumentDetailCard propertyId={props.propertyId} doc={doc} onClose={document.onClose} /> : null}
    </View>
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
      <Pressable accessibilityRole="button" accessibilityLabel={'Open ' + item.title} accessibilityHint="Shows what you can do" onPress={sheet.open}
        style={({ pressed }) => [styles.heroButton, { backgroundColor: theme.heroText, opacity: pressed ? 0.8 : 1 }]}>
        <Text style={[styles.actionText, { color: theme.hero }]}>Open task</Text>
      </Pressable>
      <ItemSheet item={item} sheet={sheet} {...props} />
    </View>
  );
}

function RoomTile({ item, ...props }: { item: GroupedListItem } & BlockProps) {
  const theme = useTheme();
  const sheet = useSheet();
  const count = item.countLabel ?? item.meta[item.meta.length - 1];
  const { fontScale } = useWindowDimensions();
  const home = useUploadHome();
  const isRoom = item.entityType === 'INVENTORY_ROOM' && !!home;
  const opens = isRoom || offered(item).length > 0;
  return (
    <>
      <Pressable accessibilityRole={opens ? 'button' : undefined} accessibilityLabel={[item.title, count].filter(Boolean).join(', ')} accessibilityHint={isRoom ? 'Shows what’s inside' : opens ? 'Shows what you can do' : undefined}
        disabled={!opens} onPress={sheet.open} style={({ pressed }) => [styles.tile, fontScale > 1.4 && styles.tileWide, { backgroundColor: theme.surface }, lift(theme), pressed && styles.pressed]}>
        <View style={styles.tileArt}><RoomArt name={item.title} /></View>
        <View style={styles.tileWords}>
          <Text style={[styles.rowTitle, { color: theme.text }]}>{item.title}</Text>
          {count ? <Text style={[styles.small, { color: theme.muted }]}>{count}</Text> : null}
        </View>
      </Pressable>
      {opens ? (
        <ItemSheet item={item} sheet={sheet} {...props}>
          {isRoom && !/^(no|0) items/i.test(item.countLabel ?? '') ? <RoomContents propertyId={home} roomId={item.id} /> : null}
        </ItemSheet>
      ) : null}
    </>
  );
}

export function GroupedListBlock({ block, ...props }: { block: Block<'GROUPED_LIST'> } & BlockProps) {
  if (block.id === GUIDANCE_JOURNEY_LIST_ID) return <JourneyListBlock block={block} {...props} />;
  return <GenericGroupedList block={block} {...props} />;
}

function GenericGroupedList({ block, ...props }: { block: Block<'GROUPED_LIST'> } & BlockProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  // Document lists (web DocumentResultList): one row's current record is open at a time, inline under it.
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  const documents = DOCUMENT_LIST_BLOCK_IDS.has(block.id) && Boolean(props.propertyId);
  const { fontScale } = useWindowDimensions();
  const rooms = block.presentation?.pattern === 'ROOM_MAP';
  const lead = block.id === 'maintenance-groups' ? block.sections.find(s => s.id === 'overdue')?.items[0] : undefined;
  // A single section named like its list needs no second heading.
  const repeats = block.sections.length === 1 && block.sections[0].title === block.title;
  const firstUp = lead && offered(lead).length ? lead : undefined;
  return (
    <View style={styles.list}>
      {firstUp ? <FirstUp item={firstUp} {...props} /> : null}
      {block.filters?.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.filters}>
          {block.filters.map(filter => {
            const off = filter.active || !!props.busy || props.pendingUnsupported;
            return (
              <Pressable key={filter.id} accessibilityRole="button" accessibilityLabel={filter.label} accessibilityState={{ selected: filter.active, disabled: off }} disabled={off}
                onPress={() => props.onAsk({ message: filter.message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } })}
                style={[styles.filter, { backgroundColor: filter.active ? theme.brand : theme.subtle }]}>
                <Text style={[styles.filterText, { color: filter.active ? theme.brandText : theme.text }]}>{filter.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      <View style={styles.listHead}>
        <Heading theme={theme}>{block.title}</Heading>
        {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
      </View>
      {block.sections.map(section => {
        const rows = section.items.filter(item => item !== firstUp);
        const limit = section.initialVisibleCount ?? (rooms ? 12 : 5);
        const open = expanded[section.id] ?? false;
        const items = open ? rows : rows.slice(0, limit);
        const missing = section.count - (section.offset ?? 0) - section.items.length;
        return (
          <View key={section.id} style={styles.section}>
            {repeats ? null : (
              <Text accessibilityRole="header" style={[styles.sectionTitle, styles.inset, { color: theme.muted }]}>
                {section.title} ({section.count})
              </Text>
            )}
            {section.caption ? <Text style={[styles.small, styles.inset, { color: theme.muted }]}>{section.caption}</Text> : null}
            {rooms ? (
              // One column once the text is large enough that two would cut names short.
              <View style={[styles.tiles, fontScale > 1.4 && styles.tilesStacked]}>{items.map(item => <RoomTile key={item.id} item={item} {...props} />)}</View>
            ) : items.length ? (
              <View style={[styles.rows, { backgroundColor: theme.surface }, lift(theme)]}>
                {items.map((item, i) => (
                  <ListRow key={item.id} item={item} first={i === 0} {...props}
                    document={documents ? { open: openDoc === item.id, onToggle: () => setOpenDoc(c => (c === item.id ? null : item.id)), onClose: () => setOpenDoc(null) } : undefined} />
                ))}
              </View>
            ) : null}
            {rows.length > limit ? (
              <Pressable accessibilityRole="button" onPress={() => setExpanded(e => ({ ...e, [section.id]: !open }))} style={[styles.more, styles.inset]}>
                <Text style={[styles.actionText, { color: theme.brand }]}>{open ? 'Show fewer' : `Show ${rows.length - limit} more`}</Text>
              </Pressable>
            ) : null}
            {missing > 0 && items.length === rows.length ? <Text style={[styles.small, styles.inset, { color: theme.muted }]}>{missing} more not shown here</Text> : null}
          </View>
        );
      })}
      <Actions actions={block.actions} {...props} />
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
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.muted }]}>{block.body}</Text>
      <Actions actions={block.actions} {...props} />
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

export function BoundaryBlock({ block, ...props }: { block: Block<'BOUNDARY'> } & BlockProps) {
  const theme = useTheme();
  if (block.severity === 'INFO' && !block.detail && !block.suggestions.length && !block.actions?.length) return <Note title={block.title} body={block.body} />;
  const accent = toneColor(theme, block.severity);
  return (
    <Card theme={theme} accent={accent}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
      {block.detail ? <Text style={[styles.small, { color: theme.muted }]}>{block.detail}</Text> : null}
      {block.suggestions.length ? (
        <View style={styles.actions}>
          {block.suggestions.map(s => (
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
      {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
      <View style={styles.metrics}>
        {block.metrics.map(metric => (
          <View key={metric.label} accessible accessibilityLabel={[metric.label, metric.value, metric.detail].filter(Boolean).join(', ')}
            style={[styles.metric, { backgroundColor: theme.subtle }]}>
            <Text style={[styles.small, { color: theme.muted }]}>{metric.label}</Text>
            <Text style={[styles.metricValue, { color: toneColor(theme, metric.tone) }]}>{metric.value}</Text>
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
      {block.items.map((item, i) => <Text key={i} style={[styles.small, { color: theme.text }]}>{'• '}{item}</Text>)}
    </Card>
  );
}

export function LimitationBlock({ block }: { block: Block<'LIMITATION'> } & BlockProps) {
  const theme = useTheme();
  if (block.severity !== 'CAUTION') return <Note title={block.title} body={block.body} />;
  return (
    <Card theme={theme} accent={theme.caution}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
    </Card>
  );
}

/** What Ask can do here. "Explore" runs the capability's own inline launch, as on the web; full-page links stay on the web. */
export function CapabilityListBlock({ block, ...props }: { block: Block<'CAPABILITY_LIST'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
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

export function BlockView({ block, ...props }: { block: SupportedBlock; onRetry?: () => void } & BlockProps) {
  switch (block.type) {
    case 'SUMMARY': return <SummaryBlock block={block} {...props} />;
    case 'GROUPED_LIST': return <GroupedListBlock block={block} {...props} />;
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
    case 'PRIORITY_LIST': return <PriorityListBlock block={block} {...props} />;
    case 'ENVIRONMENT_REPORT': return <EnvironmentReportBlock block={block} {...props} />;
    case 'COMPARISON': return <ComparisonBlock block={block} {...props} />;
    case 'SCENARIO_COMPARISON': return <ScenarioComparisonBlock block={block} {...props} />;
    case 'LIFESPAN': return <LifespanBlock block={block} {...props} />;
    case 'TREND_CHART': return <TrendChartBlock block={block} {...props} />;
    case 'INSIGHT_BOARD': return <InsightBoardBlock block={block} {...props} />;
    case 'PROACTIVE_INSIGHT': return <ProactiveInsightBlock block={block} {...props} />;
    case 'MONITOR': return <MonitorBlock block={block} {...props} />;
    // Thread groups consecutive changes into one list; a lone one is a list of one.
    case 'CHANGE_SUMMARY': return <ChangeSummaryList blocks={[block]} {...props} />;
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
          primary={action.style === 'PRIMARY'} busy={props.busy} onAsk={props.onAsk} />
      ))}
    </View>
  );
}

export function Fact({ label, value, theme }: { label: string; value: string; theme: Theme }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.fact}>
      <Text style={[styles.small, { color: theme.muted }]}>{label}</Text>
      <Text style={[styles.body, { color: theme.text }]}>{value}</Text>
    </View>
  );
}

/** A table as stacked cards: one per row, the first column as its title (no sideways scrolling on a phone). */
export function TableBlock({ block, ...props }: { block: Block<'TABLE'> } & BlockProps) {
  const theme = useTheme();
  const [lead, ...rest] = block.columns;
  const hidden = (block.totalCount ?? block.rows.length) - block.rows.length;
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
      {block.rows.map(row => (
        <View key={row.id} style={[styles.row, { borderColor: theme.border }]}>
          <Text style={[styles.rowTitle, { color: theme.text }]}>{row.values[lead.key] || '—'}</Text>
          {rest.map(column => row.values[column.key]
            ? <Fact key={column.key} theme={theme} label={column.label} value={row.values[column.key]} /> : null)}
        </View>
      ))}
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

export function TimelineBlock({ block, ...props }: { block: Block<'TIMELINE'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
      {block.items.map(item => {
        const details = [item.date ? formatRecordedDate(item.date, item.datePrecision) : null, item.category?.label, item.status].filter(Boolean);
        return (
          <View key={item.id} style={[styles.timelineItem, { borderColor: theme.border }]}>
            <View accessible accessibilityLabel={[item.label, ...details, item.description].filter(Boolean).join(', ')}>
              {details.length ? <Text style={[styles.small, { color: theme.muted }]}>{details.join(' · ')}</Text> : null}
              <Text style={[styles.rowTitle, { color: theme.text }]}>{item.label}</Text>
              {item.description ? <Text style={[styles.small, { color: theme.text }]}>{item.description}</Text> : null}
              {item.meta?.length ? <Text style={[styles.small, { color: theme.muted }]}>{item.meta.join(' · ')}</Text> : null}
            </View>
            <ItemActions actions={item.actions} item={{ id: item.id, entityType: item.entityType }} {...props} />
          </View>
        );
      })}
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
  return (
    <Card theme={theme}>
      <View style={styles.journeyHead}>
        <View style={styles.fillRow}>
          {block.eyebrow.length ? <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{block.eyebrow.join(' · ')}</Text> : null}
          <Heading theme={theme}>{block.title}</Heading>
        </View>
        {quiet.length ? (
          <Pressable accessibilityRole="button" accessibilityLabel="More journey options" accessibilityState={{ expanded: more }}
            onPress={() => setMore(m => !m)} style={[styles.moreButton, { backgroundColor: theme.tint }]}>
            <Text style={[styles.small, styles.bold, { color: theme.onTint }]}>More</Text>
            <Icon name={more ? 'up' : 'down'} size={16} color={theme.onTint} />
          </Pressable>
        ) : null}
      </View>
      {block.chips.length ? (
        <View style={styles.chips}>
          {block.chips.map(chip => <Text key={chip.label} style={[styles.chip, { backgroundColor: theme.subtle, color: theme.text }]}>{chip.label}</Text>)}
        </View>
      ) : null}
      {more && quiet.length ? (
        <View style={styles.actions}>
          {quiet.map(action => (
            <ActionButton key={action.id} label={action.label} support={actionSupport(action, context)} busy={props.busy}
              onAsk={request => { setMore(false); props.onAsk(request); }} />
          ))}
        </View>
      ) : null}
      <Text style={[styles.body, { color: theme.text }]}>{block.summary}</Text>
      {block.progress ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel={`Journey progress, ${block.progress.label}`}
          accessibilityValue={{ min: 0, max: 100, now: percent }} style={styles.gapSmall}>
          <View style={[styles.track, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
            <View style={[styles.fill, { width: `${percent}%`, backgroundColor: theme.brand }]} />
          </View>
          <Text style={[styles.small, styles.bold, { color: theme.text }]}>{block.progress.label}</Text>
        </View>
      ) : null}
      {outline.length ? (
        // One horizontal strip, so the steps never push the current step below the fold (the web's phone layout).
        <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel="Steps in this journey" contentContainerStyle={styles.rail}>
          {outline.map((step, index) => (
            <View key={step.stepId} accessible accessibilityLabel={`Step ${index + 1}, ${step.title}, ${RAIL_STATE[step.state]}${step.optional ? ', optional' : ''}`}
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
        <Pressable accessibilityRole="button" accessibilityLabel="All journeys" onPress={back} style={[styles.moreButton, { backgroundColor: theme.tint, alignSelf: 'flex-start' }]}>
          <Icon name="back" size={16} color={theme.onTint} />
          <Text style={[styles.small, styles.bold, { color: theme.onTint }]}>All journeys</Text>
        </Pressable>
        {!opened ? <View style={styles.inline}><ActivityIndicator color={theme.brand} /><Text style={[styles.small, { color: theme.muted }]}>Opening this journey…</Text></View> : (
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
  const tone = block.status === 'COMPLETED' ? theme.positive : block.status === 'PENDING' ? theme.brand : theme.muted;
  return (
    <Card theme={theme} accent={tone}>
      <Text style={[styles.small, styles.bold, { color: tone }]}>{WORKFLOW_STATUS[block.status] ?? block.status}</Text>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.description}</Text>
      {block.details.map(d => <Fact key={d.label} theme={theme} label={d.label} value={d.value} />)}
      <Actions actions={block.actions} {...props} />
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
      {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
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
          {block.nextSteps.map(step => <ListRow key={step.id} item={step} {...props} />)}
        </View>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

const PRIORITY_LABEL: Record<string, string> = { DO_NOW: 'Do now', PLAN_SOON: 'Plan soon', WATCH: 'Watch', OPTIONAL: 'Optional', NO_ACTION: 'No action needed' };
const BUCKET_LABEL: Record<string, string> = { NOW: 'Now', SOON: 'Soon', PLAN: 'Plan', CONSIDER: 'Consider' };

/** Acknowledge / remind later on one home action. A failure is shown and nothing is sent again on its own. */
function HomeActionControls({ propertyId, actionId, controls, windowEnd, busy }: {
  propertyId: string; actionId: string; controls: Array<{ command: HomeActionCommand; label: string }>; windowEnd: string | null; busy?: boolean;
}) {
  const theme = useTheme();
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<CommandOutcome | null>(null);
  // Checked synchronously: a second tap can land before the disabled state renders.
  const inFlight = useRef(false);
  const settled = outcome !== null && outcome.kind !== 'failed';
  const run = async (command: HomeActionCommand) => {
    if (inFlight.current || settled) return;
    inFlight.current = true;
    setSaving(true);
    setOutcome(null);
    const result = await runHomeActionCommand(api.homeActions, propertyId, actionId, command, windowEnd);
    inFlight.current = false;
    setSaving(false);
    setOutcome(result);
    if ('message' in result) haptics.failed(); else haptics.tap();
  };
  const disabled = saving || settled || !!busy;
  return (
    <View style={styles.rowActions}>
      {controls.filter(c => offersCommand(c.command, windowEnd)).map(control => (
        <Pressable key={control.command} accessibilityRole="button" accessibilityLabel={control.label} accessibilityState={{ disabled }}
          disabled={disabled} onPress={() => void run(control.command)}
          style={[styles.action, { backgroundColor: theme.tint, opacity: disabled ? 0.55 : 1 }]}>
          <Text style={[styles.actionText, { color: theme.onTint }]}>{control.label}</Text>
        </Pressable>
      ))}
      {outcome ? (
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: outcome.kind === 'failed' ? theme.critical : theme.text }]}>
          {'message' in outcome ? outcome.message : outcome.kind === 'acknowledged' ? 'Acknowledged.' : 'Reminder updated.'}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The ranked Home Actions feed (web PriorityListBlock). A row's "review" launch and the timing filters are new Ask
 * messages with the same context the web sends; acknowledge and remind-later run on the Home Actions route.
 */
export function PriorityListBlock({ block, ...props }: { block: Block<'PRIORITY_LIST'> } & BlockProps) {
  const theme = useTheme();
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  const ask = (message: string, launch: Partial<NonNullable<AskRequest['launchContext']>>): ActionSupport => props.pendingUnsupported
    ? { kind: 'unsupported', reason: 'PENDING' }
    : { kind: 'ask', request: { message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId, ...launch } } };
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.filters?.length ? (
        <View style={styles.chips}>
          {block.filters.map(filter => {
            const support = ask(filter.message, { entityType: 'HOME_ACTION_FILTER', entityId: '', operationId: 'HOME_ACTIONS' });
            const enabled = support.kind === 'ask' && !props.busy && !filter.active;
            return (
              <Pressable key={filter.id} accessibilityRole="button" accessibilityState={{ selected: filter.active, disabled: !enabled }}
                accessibilityLabel={`${filter.label}, ${filter.count}`} disabled={!enabled}
                onPress={() => support.kind === 'ask' && props.onAsk(support.request)}
                style={[styles.filter, { backgroundColor: filter.active ? theme.brand : theme.subtle }]}>
                <Text style={[styles.small, styles.bold, { color: filter.active ? theme.brandText : theme.text }]}>{filter.label} · {filter.count}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {block.items.map(item => {
        const reason = item.presentation?.summary ?? item.whyThisAppeared;
        const badge = item.rawPriority ? BUCKET_LABEL[item.rawPriority] : PRIORITY_LABEL[item.consumerPriority];
        const due = item.deadlineAt ? `Due ${formatRecordedDate(item.deadlineAt)}` : null;
        return (
          <View key={item.homeActionId} style={[styles.row, { borderColor: theme.border }]}>
            <View accessible accessibilityLabel={[badge, item.title, reason, due].filter(Boolean).join(', ')}>
              <Text style={[styles.small, styles.bold, { color: item.consumerPriority === 'DO_NOW' ? theme.critical : theme.muted }]}>{badge}</Text>
              <Text style={[styles.rowTitle, { color: theme.text }]}>{item.title}</Text>
              {reason ? <Text style={[styles.small, { color: theme.text }]}>{reason}</Text> : null}
              {due ? <Text style={[styles.small, { color: theme.muted }]}>{due}</Text> : null}
            </View>
            {item.inlineLaunch ? (
              <ActionButton label={item.inlineLaunch.label} busy={props.busy} onAsk={props.onAsk}
                support={ask(item.inlineLaunch.message, { entityType: 'HOME_ACTION', entityId: item.homeActionId, operationId: item.inlineLaunch.operationId, actionId: item.homeActionId })} />
            ) : item.cta ? (
              <ActionButton label={item.cta.label} support={actionSupport(item.cta, context)} busy={props.busy} onAsk={props.onAsk} />
            ) : null}
            {item.presentation?.controls.length ? (
              <HomeActionControls propertyId={block.propertyId} actionId={item.homeActionId} controls={item.presentation.controls}
                windowEnd={item.presentation.timing.windowEnd} busy={props.busy} />
            ) : null}
          </View>
        );
      })}
      {!block.items.length ? <Text style={[styles.small, { color: theme.muted }]}>Nothing needs attention right now.</Text> : null}
      {block.truncated ? <Text style={[styles.small, { color: theme.muted }]}>Showing the top {block.items.length}.</Text> : null}
    </Card>
  );
}

const SEVERITY: Record<string, string> = { action: 'Act now', watch: 'Watch', info: 'For your information' };

/**
 * The home's environment report (web EnvironmentReportBlock), condensed for a phone: the summary, current conditions,
 * what it means for the home, preparation checklists and open questions, each with its row actions. The charts,
 * history and hazard maps of the web report are not drawn here.
 */
export function EnvironmentReportBlock({ block, ...props }: { block: Block<'ENVIRONMENT_REPORT'> } & BlockProps) {
  const theme = useTheme();
  const current = block.sections?.weather?.status === 'ok' ? block.sections.weather.data?.current : undefined;
  const unavailable = Object.entries(block.sections ?? {})
    .filter(([, section]) => (section as { status?: string } | undefined)?.status === 'unavailable').length;
  const insights = block.insights ?? [];
  const preparations = block.preparations ?? [];
  const questions = block.questions ?? [];
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.small, { color: theme.muted }]}>{[block.property.address, block.property.city, block.property.state].filter(Boolean).join(', ')}</Text>
      <Text style={[styles.body, { color: theme.text }]}>{block.summary}</Text>
      {current ? (
        <View style={styles.metrics}>
          <View accessible accessibilityLabel={`Now ${Math.round(current.temperatureF)} degrees, feels like ${Math.round(current.apparentTemperatureF)}`} style={[styles.metric, { backgroundColor: theme.subtle }]}>
            <Text style={[styles.small, { color: theme.muted }]}>Now</Text>
            <Text style={[styles.metricValue, { color: theme.text }]}>{Math.round(current.temperatureF)}°F</Text>
            <Text style={[styles.small, { color: theme.muted }]}>Feels like {Math.round(current.apparentTemperatureF)}°F</Text>
          </View>
          <View accessible accessibilityLabel={`Humidity ${Math.round(current.humidityPercent)} percent, wind ${Math.round(current.windSpeedMph)} miles per hour`} style={[styles.metric, { backgroundColor: theme.subtle }]}>
            <Text style={[styles.small, { color: theme.muted }]}>Humidity · Wind</Text>
            <Text style={[styles.metricValue, { color: theme.text }]}>{Math.round(current.humidityPercent)}%</Text>
            <Text style={[styles.small, { color: theme.muted }]}>{Math.round(current.windSpeedMph)} mph</Text>
          </View>
        </View>
      ) : null}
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
              {insight.recommendedActions.map(step => <Text key={step} style={[styles.small, { color: theme.text }]}>• {step}</Text>)}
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
  );
}

const styles = StyleSheet.create({
  summary: { gap: 8, paddingHorizontal: 4 },
  headline: { ...HEADING, fontSize: 25, lineHeight: 32 },
  note: { flexDirection: 'row', gap: 8, paddingHorizontal: 6 },
  list: { gap: 14 },
  listHead: { gap: 3, paddingHorizontal: 4 },
  inset: { paddingHorizontal: 6 },
  bleed: { marginHorizontal: -16, flexGrow: 0 },
  filters: { gap: 8, paddingHorizontal: 16 },
  rows: { borderRadius: 26, paddingHorizontal: 16, paddingVertical: 2 },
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
  journeyHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  fillRow: { flex: 1, gap: 2 },
  moreButton: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: TOUCH / 2, paddingHorizontal: 14 },
  rail: { gap: 8, paddingVertical: 2 },
  railStep: { minWidth: 160, maxWidth: 220, borderWidth: 1, borderRadius: 18, padding: 12, gap: 2 },
  notice: { borderWidth: 1, borderRadius: 18, padding: 12 },
  stack: { gap: 10 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  link: { textDecorationLine: 'underline' },
  card: { borderRadius: 26, padding: 18, gap: 10 },
  heading: { ...HEADING, fontSize: 18, lineHeight: 25 },
  body: { fontSize: 16, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 19 },
  bold: { fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5, fontSize: 13, fontWeight: '600', overflow: 'hidden' },
  actions: { gap: 8, marginTop: 4 },
  action: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontSize: 16, fontWeight: '600' },
  section: { gap: 8, marginTop: 2 },
  sectionTitle: { fontSize: 15, fontWeight: '600' },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 11, gap: 8 },
  firstRow: { borderTopWidth: 0 },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH },
  rowWords: { flex: 1, gap: 2 },
  pressed: { opacity: 0.6 },
  rowTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  underWords: { paddingLeft: 54 },
  more: { minHeight: TOUCH, justifyContent: 'center' },
  evidence: { gap: 2 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metric: { flexGrow: 1, flexBasis: '45%', borderRadius: 20, padding: 14, gap: 2 },
  metricValue: { ...HEADING, fontSize: 21, lineHeight: 29 },
  fact: { gap: 1 },
  timelineItem: { borderLeftWidth: 2, paddingLeft: 14, paddingVertical: 6, gap: 6 },
  callout: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 6 },
  gapSmall: { gap: 6 },
  track: { height: 10, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 999 },
  filter: { minHeight: TOUCH, borderRadius: TOUCH / 2, paddingHorizontal: 16, justifyContent: 'center' },
  filterText: { fontSize: 15, fontWeight: '600' },
});
