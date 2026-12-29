import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TOUCH, toneColor, useTheme, type Theme } from '../../ui/theme';
import {
  actionSupport, itemActionSupport, type ActionSupport, type AskAction, type AskRequest, type GroupedListItem,
  type SupportedBlock, type UnsupportedReason,
} from '../decode';

type Block<T extends SupportedBlock['type']> = Extract<SupportedBlock, { type: T }>;

export interface BlockProps {
  /** Sends a new Ask message (a follow-up, a workflow button, a row action) with its declared context. */
  onAsk(request: AskRequest): void;
  /** The execution these blocks belong to: every action launched from them names it as its source. */
  executionId: string;
  /** True when the answer carries a pending interaction this build cannot complete. */
  pendingUnsupported: boolean;
  /** True while another action on this answer is in flight. */
  busy?: boolean;
}

const UNSUPPORTED_ACTION: Record<UnsupportedReason, string> = {
  LINK: 'Available on the website',
  WORKFLOW: 'Needs an app update',
  PENDING: 'Needs an app update',
  INTAKE: 'Coming soon to the app',
};

function ActionButton({ label, support, primary, busy, onAsk }: { label: string; support: ActionSupport; primary?: boolean; busy?: boolean; onAsk: BlockProps['onAsk'] }) {
  const theme = useTheme();
  const enabled = support.kind === 'ask' && !busy;
  const filled = primary && support.kind === 'ask';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={support.kind === 'ask' ? undefined : UNSUPPORTED_ACTION[support.reason]}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      onPress={() => support.kind === 'ask' && onAsk(support.request)}
      style={[styles.action, { borderColor: theme.control, backgroundColor: filled ? theme.brand : theme.surface, opacity: enabled ? 1 : 0.55 }]}
    >
      <Text style={[styles.actionText, { color: filled ? theme.brandText : theme.text }]}>{label}</Text>
      {support.kind === 'unsupported' ? <Text style={[styles.small, { color: theme.muted }]}>{UNSUPPORTED_ACTION[support.reason]}</Text> : null}
    </Pressable>
  );
}

function Actions({ actions, ...props }: { actions?: AskAction[] } & BlockProps) {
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

function Card({ theme, accent, children, label }: { theme: Theme; accent?: string; children: React.ReactNode; label?: string }) {
  return (
    <View accessible={false} accessibilityLabel={label} style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border, borderLeftColor: accent ?? theme.border }]}>
      {children}
    </View>
  );
}

function Heading({ children, theme }: { children: string; theme: Theme }) {
  return <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{children}</Text>;
}

export function SummaryBlock({ block, ...props }: { block: Block<'SUMMARY'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme} accent={toneColor(theme, block.tone)}>
      <Heading theme={theme}>{block.headline ?? block.title}</Heading>
      {block.chips?.length ? (
        <View style={styles.chips}>
          {block.chips.map(chip => (
            <Text key={chip.label} style={[styles.chip, { color: toneColor(theme, chip.tone), borderColor: theme.border }]}>{chip.label}</Text>
          ))}
        </View>
      ) : null}
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
      {block.supportLine ? <Text style={[styles.small, { color: theme.muted }]}>{block.supportLine}</Text> : null}
      {block.bullets?.map((bullet, i) => (
        <Text key={i} style={[styles.body, { color: theme.text }]}>
          {'• '}{bullet.label ? <Text style={styles.bold}>{bullet.label}: </Text> : null}{bullet.body}
        </Text>
      ))}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

function ListRow({ item, ...props }: { item: GroupedListItem } & BlockProps) {
  const theme = useTheme();
  const details = [item.status, item.timingLabel, item.amountLabel, ...item.meta].filter(Boolean);
  const context = { executionId: props.executionId, hasUnsupportedPending: props.pendingUnsupported };
  // Confirm/edit/dismiss row controls are not offered as buttons here: the confirmation card owns those steps.
  const actions = (item.actions ?? []).filter(a => a.interactionType !== 'CONFIRM' && a.interactionType !== 'EDIT_PROPOSAL');
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <View accessible accessibilityLabel={[item.title, item.description, ...details].filter(Boolean).join(', ')}>
        <Text style={[styles.rowTitle, { color: toneColor(theme, item.tone) }]}>{item.title}</Text>
        {item.description ? <Text style={[styles.small, { color: theme.text }]}>{item.description}</Text> : null}
        {details.length ? <Text style={[styles.small, { color: theme.muted }]}>{details.join(' · ')}</Text> : null}
        {item.warnings?.map(w => <Text key={w} style={[styles.small, { color: theme.caution }]}>{w}</Text>)}
      </View>
      {actions.length ? (
        <View style={styles.rowActions}>
          {actions.map(action => (
            <ActionButton key={action.id} label={action.label} support={itemActionSupport(action, item, context)}
              primary={action.style === 'PRIMARY'} busy={props.busy} onAsk={props.onAsk} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function GroupedListBlock({ block, ...props }: { block: Block<'GROUPED_LIST'> } & BlockProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.description ? <Text style={[styles.small, { color: theme.muted }]}>{block.description}</Text> : null}
      {block.sections.map(section => {
        const limit = section.initialVisibleCount ?? 5;
        const open = expanded[section.id] ?? false;
        const items = open ? section.items : section.items.slice(0, limit);
        return (
          <View key={section.id} style={styles.section}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
              {section.title} ({section.count})
            </Text>
            {section.caption ? <Text style={[styles.small, { color: theme.muted }]}>{section.caption}</Text> : null}
            {items.map(item => <ListRow key={item.id} item={item} {...props} />)}
            {section.items.length > limit ? (
              <Pressable accessibilityRole="button" onPress={() => setExpanded(e => ({ ...e, [section.id]: !open }))} style={styles.more}>
                <Text style={[styles.actionText, { color: theme.brand }]}>
                  {open ? 'Show fewer' : `Show all ${section.items.length}`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

export function EvidenceBlock({ block }: { block: Block<'EVIDENCE'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {block.items.map((item, i) => (
        <View key={i} style={styles.evidence}>
          <Text style={[styles.body, { color: theme.text }]}>{item.claim?.text ?? item.label}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>
            {[item.claim ? item.label : null, item.source, item.observedAt ? 'as of ' + item.observedAt.slice(0, 10) : null].filter(Boolean).join(' · ')}
          </Text>
        </View>
      ))}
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
        <Pressable accessibilityRole="button" onPress={props.onRetry} style={[styles.action, { borderColor: theme.control }]}>
          <Text style={[styles.actionText, { color: theme.text }]}>Try again</Text>
        </Pressable>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

export function BoundaryBlock({ block, ...props }: { block: Block<'BOUNDARY'> } & BlockProps) {
  const theme = useTheme();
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
            style={[styles.metric, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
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
  return (
    <Card theme={theme} accent={block.severity === 'CAUTION' ? theme.caution : theme.info}>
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
    <View accessibilityRole="alert" style={[styles.card, { backgroundColor: theme.subtle, borderColor: theme.border, borderLeftColor: theme.info }]}>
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
  }
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderLeftWidth: 4, borderRadius: 12, padding: 14, gap: 8 },
  heading: { fontSize: 18, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 19 },
  bold: { fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, fontSize: 13, fontWeight: '600' },
  actions: { gap: 8, marginTop: 4 },
  action: { minHeight: TOUCH, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center' },
  actionText: { fontSize: 16, fontWeight: '600' },
  section: { gap: 6, marginTop: 4 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 4 },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowActions: { gap: 6, marginTop: 2 },
  more: { minHeight: TOUCH, justifyContent: 'center' },
  evidence: { gap: 2 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexGrow: 1, flexBasis: '45%', borderWidth: 1, borderRadius: 10, padding: 10, gap: 2 },
  metricValue: { fontSize: 20, fontWeight: '700' },
});
