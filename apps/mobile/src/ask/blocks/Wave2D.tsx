import { formatDay } from '../../documents/documents';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '../../services';
import { RefinanceAlerts } from '../../push/RefinanceAlerts';
import { useOnline } from '../../state/connection';
import { Icon } from '../../ui/Icon';
import { HEADING, TOUCH, toneColor, useTheme, type Theme } from '../../ui/theme';
import { currentMonitorStatus, setMonitorStatus } from '../monitor';
import { Actions, Card, Fact, FilterChip, Heading, type Block, type BlockProps, Points, useChosenInView } from './Blocks';
import {
  MONITOR_STATUS_LABEL, RECOMMENDATION_CHANGE_CATEGORY, VERIFICATION_LABEL, VERIFICATION_TONE, cadenceText, changeBadge, changeDateFull,
  changeDateHeading, changeFilters, changeListHeader, changeSays, changeSections, codeText, decisionContext, dispositionNote, lowerCode, observedText, type ChangeFilter, type MonitorAction, type MonitorStatus,
} from './wave2dRules';

// Wave 2D: proactive insights, monitors, changes, decisions and outcomes. Each card follows its web renderer; rules live in ./wave2dRules.

const toneOr = (theme: Theme, tone: string | undefined | null, fallback: string) => (tone && tone !== 'DEFAULT' ? toneColor(theme, tone) : fallback);

/** `filled`: needs attention now, so it is told from the rest by more than its color. */
function Pill({ label, color, filled }: { label: string; color: string; filled?: boolean }) {
  const theme = useTheme();
  return <Text style={[styles.pill, { borderColor: color, color: filled ? theme.surface : color, backgroundColor: filled ? color : 'transparent' }]}>{label.charAt(0).toUpperCase() + label.slice(1)}</Text>;
}

/** Something Cozy noticed on its own: where it came from, what it affects, why now. */
export function ProactiveInsightBlock({ block, ...props }: { block: Block<'PROACTIVE_INSIGHT'> } & BlockProps) {
  const theme = useTheme();
  const note = dispositionNote(block.availableDispositions);
  return (
    <Card theme={theme} accent={toneOr(theme, block.tone, theme.brand)}>
      <Text style={[styles.eyebrow, { color: theme.brand }]}>Cozy noticed this</Text>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{block.body}</Text>
      {block.source ? <Fact theme={theme} label="Source and freshness" value={observedText(block.source)} /> : null}
      {block.affectedSubject ? <Fact theme={theme} label={`Affected ${block.affectedSubject.kind === 'PROPERTY' ? 'home' : 'candidate'}`} value={block.affectedSubject.label} /> : null}
      {block.whyNow ? <Fact theme={theme} label="Why now" value={block.whyNow} /> : null}
      {note ? <Text style={[styles.small, { color: theme.muted }]}>{note}</Text> : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

/** A rate monitor: its status read fresh, with Pause/Resume and a confirmed Stop (web MonitorBlock). */
export function MonitorBlock({ block, ...props }: { block: Block<'MONITOR'> } & BlockProps) {
  const theme = useTheme();
  const [status, setStatus] = useState<MonitorStatus>(block.status);
  const [gone, setGone] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const blocked = !useOnline() || saving;
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  useEffect(() => {
    let active = true;
    void currentMonitorStatus(api.monitors, block.monitorId).then(fresh => {
      if (!active || fresh === null) return;
      if (fresh === 'GONE') setGone('This monitor is no longer available.');
      else setStatus(fresh);
    });
    return () => { active = false; };
  }, [block.monitorId]);
  const update = async (action: MonitorAction) => {
    if (running.current) return;
    running.current = true;
    setSaving(true); setError(null);
    const outcome = await setMonitorStatus(api.monitors, block.monitorId, action);
    running.current = false;
    setSaving(false);
    if (outcome.kind === 'done') { setStatus(outcome.status); setConfirmStop(false); }
    else if (outcome.kind === 'gone') setGone(outcome.message);
    else setError(outcome.message);
  };
  const edit = block.actions.filter(a => a.id === 'edit-monitor');
  const button = (label: string, onPress: () => void, color = theme.text) => (
    <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: blocked }} disabled={blocked} onPress={onPress}
      style={[styles.button, { backgroundColor: theme.tint, opacity: blocked ? 0.55 : 1 }]}>
      <Text style={[styles.buttonText, { color }]}>{label}</Text>
    </Pressable>
  );
  return (
    <Card theme={theme} accent={theme.positive}>
      <View style={styles.inline}>
        <Text accessibilityRole="header" style={[styles.heading, styles.grow, { color: theme.text }]}>{block.title}</Text>
        <Pill label={gone ? 'Unavailable' : MONITOR_STATUS_LABEL[status]} color={status === 'ACTIVE' && !gone ? theme.positive : theme.muted} />
      </View>
      <Text style={[styles.body, { color: theme.text }]}>{block.product} · {block.threshold}</Text>
      <Fact theme={theme} label="Delivery" value={`${block.channel} · ${cadenceText(block.cadence)}`} />
      <Fact theme={theme} label="Quiet hours" value={block.quietHours ?? 'None'} />
      <Text style={[styles.small, { color: theme.muted }]}>{block.sourceBoundary}</Text>
      {gone ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.text }]}>{gone}</Text> : (
        <>
          {error ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{error}</Text> : null}
          <Actions actions={edit} {...props} />
          <View style={styles.buttons}>
            {status === 'ACTIVE' ? button('Pause', () => void update('PAUSE')) : null}
            {status === 'PAUSED' ? button('Resume', () => void update('RESUME')) : null}
            {status !== 'STOPPED' && !confirmStop ? button('Stop', () => setConfirmStop(true), theme.critical) : null}
          </View>
          {confirmStop ? (
            <View style={[styles.callout, { borderColor: theme.critical }]}>
              <Text style={[styles.small, { color: theme.text }]}>Stop this monitor? It will no longer evaluate new rate snapshots.</Text>
              <View style={styles.buttons}>
                {button('Confirm stop', () => void update('STOP'), theme.critical)}
                {button('Keep active', () => setConfirmStop(false))}
              </View>
            </View>
          ) : null}
          {props.propertyId ? <RefinanceAlerts propertyId={props.propertyId} /> : null}
        </>
      )}
    </Card>
  );
}

type ChangeSummary = Block<'CHANGE_SUMMARY'>;

function ChangeRow({ block, under, ...props }: { block: ChangeSummary; /** The heading it is listed under. */ under: string } & BlockProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const badge = changeBadge(block);
  const said = changeSays(block, under);
  const color = toneOr(theme, badge.tone, theme.muted);
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(o => !o)} style={styles.rowButton}
        accessibilityLabel={`${block.title}, ${said.badge ? `${badge.label}, ` : ''}${block.dateLabel} ${changeDateHeading(block)}. ${block.summary}`}>
        <View style={styles.inline}>
          <Text style={[styles.rowTitle, styles.grow, { color: theme.text }]}>{block.title}</Text>
          {said.badge ? <Pill label={badge.label} color={color} filled={badge.tone === 'CRITICAL'} /> : null}
        </View>
        {said.summary ? <Text style={[styles.small, { color: theme.muted }]}>{block.summary}</Text> : null}
        <View style={styles.inline}>
          {said.date ? <Text style={[styles.small, { color: theme.muted }]}>{block.dateLabel} {changeDateHeading(block)}</Text> : null}
          <Icon name={open ? 'up' : 'down'} size={14} color={theme.muted} />
        </View>
      </Pressable>
      {open ? (
        <View style={[styles.callout, { borderColor: theme.border, backgroundColor: theme.subtle }]}>
          <Fact theme={theme} label="Why this matters" value={block.whyItMatters} />
          <Fact theme={theme} label="When" value={`${block.dateLabel} ${changeDateFull(block)}`} />
          <Fact theme={theme} label="Source" value={block.source} />
          {/* linkedAction is a desktop page; Ask on mobile never links to one. */}
          <Actions actions={block.reviewAction ? [block.reviewAction] : []} {...props} />
        </View>
      ) : null}
    </View>
  );
}

/** Consecutive change summaries as one list, each row opening in place (web ChangeSummaryList). */
export function ChangeSummaryList({ blocks, introduced, ...props }: { blocks: ChangeSummary[]; /** The answer above has said what this is and how many. */ introduced?: boolean } & BlockProps) {
  const theme = useTheme();
  const [filter, setFilter] = useState<ChangeFilter>('all');
  const filters = changeFilters(blocks);
  const strip = useChosenInView();
  const header = changeListHeader(blocks);
  return (
    <Card theme={theme} label="Recent home changes">
      {introduced ? null : <View><Heading theme={theme}>{header.title}</Heading><Text style={[styles.small, { color: theme.muted }]}>{header.subtitle}</Text></View>}
      {filters.length ? (
        <ScrollView ref={strip.ref} onLayout={strip.onLayout} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          {filters.map(f => <FilterChip key={f.id} label={f.label} count={f.count} on={f.id === filter} press={() => { setFilter(f.id); strip.show(f.id); }} place={strip.place(f.id)} />)}
        </ScrollView>
      ) : null}
      {changeSections(blocks, filter).map(section => (
        <View key={section.title} style={styles.changes}>
          <Text accessibilityRole="header" style={[styles.small, styles.bold, { color: theme.muted }]}>{section.title}</Text>
          {section.blocks.map(block => <ChangeRow key={block.id} block={block} under={section.title} {...props} />)}
        </View>
      ))}
      {header.olderHistory ? (
        <View style={[styles.callout, { borderColor: theme.border }]}>
          <Text style={[styles.small, styles.bold, { color: theme.text }]}>Looking for older history?</Text>
          <Text style={[styles.small, { color: theme.muted }]}>Home Timeline includes recorded repairs, improvements, purchases, inspections, and claims from earlier periods.</Text>
          <Actions actions={[header.olderHistory]} {...props} />
        </View>
      ) : null}
    </Card>
  );
}

/** A decision's lifecycle and context side by side; a stale or conflicted verdict is shown only under its warning. */
export function DecisionProgressBlock({ block, ...props }: { block: Block<'DECISION_PROGRESS'> } & BlockProps) {
  const theme = useTheme();
  const context = decisionContext(block);
  const [limits, setLimits] = useState(false);
  return (
    <Card theme={theme} accent={context.current ? theme.border : theme.caution}>
      <Heading theme={theme}>{block.title}</Heading>
      <View style={styles.inline}>
        <Pill label={codeText(block.lifecycleStatus)} color={theme.muted} />
        <Pill label={context.label} color={context.current ? theme.positive : theme.caution} />
      </View>
      {context.warning ? <Text style={[styles.small, { color: theme.caution }]}>{context.warning}</Text> : null}
      {block.verdict ? (
        <Text style={[styles.verdict, { color: theme.text }]}>
          {codeText(block.verdict)}
          {block.confidenceLabel ? <Text style={[styles.small, { color: theme.muted }]}>  {block.confidenceLabel.toLowerCase()} confidence</Text> : null}
        </Text>
      ) : null}
      {block.reasonCodes.length ? (
        <View style={styles.section}>
          <Text style={[styles.small, styles.bold, { color: theme.muted }]}>Why</Text>
          <Points theme={theme} small points={block.reasonCodes.map(code => ({ mark: null, text: lowerCode(code) }))} />
        </View>
      ) : null}
      {block.limitationCodes.length ? (
        <View style={styles.section}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: limits }} onPress={() => setLimits(l => !l)} style={[styles.more, styles.inline]}>
            <Text style={[styles.small, styles.bold, { color: theme.brand }]}>Limitations ({block.limitationCodes.length})</Text>
            <Icon name={limits ? 'up' : 'down'} size={14} color={theme.brand} />
          </Pressable>
          {limits ? <Points theme={theme} small points={block.limitationCodes.map(code => ({ mark: null, text: lowerCode(code) }))} /> : null}
        </View>
      ) : null}
      <Actions actions={block.actions} {...props} />
    </Card>
  );
}

/** How the decision was reached, collapsed until opened. */
export function DecisionTraceBlock({ block }: { block: Block<'DECISION_TRACE'> } & BlockProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Card theme={theme}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(o => !o)} style={[styles.more, styles.inline]}>
        <Text accessibilityRole="header" style={[styles.heading, styles.grow, { color: theme.text }]}>{block.title}</Text>
        <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{open ? 'Hide' : 'Show'}</Text>
      </Pressable>
      {open ? block.steps.map((step, index) => (
        <View key={`${step.label}-${index}`} style={styles.step}>
          <Text style={[styles.body, styles.bold, { color: theme.text }]}>{index + 1}. {step.label}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>{step.detail}</Text>
          {step.outcome ? <Text style={[styles.small, styles.bold, { color: theme.brand }]}>{step.outcome}</Text> : null}
        </View>
      )) : null}
    </Card>
  );
}

/** A preference this answer used, who can see it, and a way to ask without it. */
export function PreferenceReferenceBlock({ block, ...props }: { block: Block<'PREFERENCE_REFERENCE'> } & BlockProps) {
  const theme = useTheme();
  const question = block.withoutPreferenceQuestion;
  return (
    <Card theme={theme} accent={theme.info}>
      <View style={styles.inline}>
        <Text accessibilityRole="header" style={[styles.heading, styles.grow, { color: theme.text }]}>{block.title}</Text>
        <Pill label={lowerCode(block.visibility)} color={theme.info} />
      </View>
      <Text style={[styles.body, { color: theme.text }]}>{block.summary}</Text>
      {block.expiresAt ? <Text style={[styles.small, { color: theme.muted }]}>Expires {formatDay(block.expiresAt)} unless reconfirmed.</Text> : null}
      {question ? (
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!props.busy }} disabled={props.busy}
          onPress={() => props.onAsk({ message: question, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: props.executionId } })}
          style={[styles.button, { backgroundColor: theme.tint, opacity: props.busy ? 0.55 : 1 }]}>
          <Text style={[styles.buttonText, { color: theme.onTint }]}>Answer without this preference</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

export function WhyNowBlock({ block }: { block: Block<'WHY_NOW'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <View style={styles.inline}>
        <Text accessibilityRole="header" style={[styles.heading, styles.grow, { color: theme.text }]}>{block.title}</Text>
        {block.confidenceLabel ? <Pill label={`${block.confidenceLabel.toLowerCase()} confidence`} color={theme.muted} /> : null}
      </View>
      {block.timingNote ? <Text style={[styles.small, { color: theme.muted }]}>{block.timingNote}</Text> : null}
      {block.triggerCodes.length ? <Points theme={theme} small points={block.triggerCodes.map(code => ({ mark: null, text: lowerCode(code) }))} /> : null}
    </Card>
  );
}

export function RecommendationChangeBlock({ block }: { block: Block<'RECOMMENDATION_CHANGE'> } & BlockProps) {
  const theme = useTheme();
  const changed = block.previousVerdict !== block.currentVerdict;
  return (
    <Card theme={theme} accent={block.category === 'MATERIAL' ? theme.caution : theme.border}>
      <Heading theme={theme}>{block.title}</Heading>
      <Text style={[styles.body, { color: theme.text }]}>{RECOMMENDATION_CHANGE_CATEGORY[block.category]}</Text>
      {changed ? (
        <Text accessibilityLabel={`Was ${codeText(block.previousVerdict)}, now ${codeText(block.currentVerdict)}`} style={[styles.body, { color: theme.text }]}>
          <Text style={[styles.struck, { color: theme.muted }]}>{codeText(block.previousVerdict)}</Text> → <Text style={styles.bold}>{codeText(block.currentVerdict)}</Text>
        </Text>
      ) : null}
      {block.changedFactors.length ? (
        <View style={styles.inline}>{block.changedFactors.map(f => <Pill key={f} label={lowerCode(f)} color={theme.muted} />)}</View>
      ) : null}
    </Card>
  );
}

/** What actually happened after a decision, each entry with how well it is verified. */
export function OutcomeSummaryBlock({ block }: { block: Block<'OUTCOME_SUMMARY'> } & BlockProps) {
  const theme = useTheme();
  return (
    <Card theme={theme}>
      <Heading theme={theme}>{block.title}</Heading>
      {!block.entries.length ? <Text style={[styles.small, { color: theme.muted }]}>No outcome has been recorded for this decision yet.</Text> : null}
      {block.entries.map(entry => (
        <View key={`${entry.outcomeObservationId}-${entry.relationshipType}`} style={[styles.callout, { borderColor: theme.border, opacity: entry.verificationStatus === 'SUPERSEDED' ? 0.6 : 1 }]}>
          <View style={styles.inline}>
            <Pill label={VERIFICATION_LABEL[entry.verificationStatus]} color={toneOr(theme, VERIFICATION_TONE[entry.verificationStatus], theme.muted)} />
            <Text style={[styles.small, { color: theme.muted }]}>{lowerCode(entry.relationshipType)}</Text>
            {entry.reviewStatus === 'DISPUTED' ? <Pill label="Disputed" color={theme.critical} /> : null}
          </View>
          <Text style={[styles.body, { color: theme.text }]}>{entry.sourceLabel} · {formatDay(entry.occurredAt)}</Text>
          {entry.observedCostLabel ? <Text style={[styles.small, { color: theme.text }]}>Cost observed: {entry.observedCostLabel}</Text> : null}
          {entry.note ? <Text style={[styles.small, { color: theme.muted }]}>{entry.note}</Text> : null}
        </View>
      ))}
      <Text style={[styles.small, { color: theme.muted }]}>{block.limitation}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  heading: { ...HEADING, fontSize: 18, lineHeight: 25 },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 19 },
  bold: { fontWeight: '700' },
  struck: { textDecorationLine: 'line-through' },
  verdict: { ...HEADING, fontSize: 18, lineHeight: 25 },
  grow: { flex: 1 },
  inline: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, fontSize: 12, fontWeight: '700', overflow: 'hidden' },
  callout: { borderWidth: 1, borderRadius: 18, padding: 14, gap: 4 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 6, gap: 6 },
  rowButton: { minHeight: TOUCH, gap: 2, justifyContent: 'center' },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  section: { gap: 4 },
  changes: { gap: 6 },
  filters: { gap: 8 },
  more: { minHeight: TOUCH, alignContent: 'center', justifyContent: 'flex-start' },
  step: { gap: 2, paddingVertical: 4 },
});
