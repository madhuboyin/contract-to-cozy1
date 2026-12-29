import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TOUCH, toneColor, useTheme, type Theme } from '../../ui/theme';
import { actionSupport, type AskAction, type SupportedBlock } from '../decode';

type Block<T extends SupportedBlock['type']> = Extract<SupportedBlock, { type: T }>;

export interface BlockProps {
  /** Sends a follow-up question as a new Ask message. */
  onPrompt(message: string): void;
  /** True when the answer carries a pending interaction this build cannot complete. */
  pendingUnsupported: boolean;
}

const UNSUPPORTED_ACTION: Record<'LINK' | 'WORKFLOW' | 'PENDING', string> = {
  LINK: 'Available on the website',
  WORKFLOW: 'Needs an app update',
  PENDING: 'Needs an app update',
};

function Actions({ actions, onPrompt, pendingUnsupported }: { actions?: AskAction[] } & BlockProps) {
  const theme = useTheme();
  if (!actions?.length) return null;
  return (
    <View style={styles.actions}>
      {actions.map(action => {
        const support = actionSupport(action, pendingUnsupported);
        const enabled = support.kind === 'prompt';
        const primary = action.style === 'PRIMARY' && enabled;
        return (
          <Pressable
            key={action.id}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            accessibilityHint={enabled ? 'Asks this as a follow-up' : UNSUPPORTED_ACTION[support.reason]}
            accessibilityState={{ disabled: !enabled }}
            disabled={!enabled}
            onPress={() => support.kind === 'prompt' && onPrompt(support.message)}
            style={[styles.action, { borderColor: theme.control, backgroundColor: primary ? theme.brand : theme.surface, opacity: enabled ? 1 : 0.55 }]}
          >
            <Text style={[styles.actionText, { color: primary ? theme.brandText : theme.text }]}>{action.label}</Text>
            {!enabled ? <Text style={[styles.small, { color: theme.muted }]}>{UNSUPPORTED_ACTION[support.reason]}</Text> : null}
          </Pressable>
        );
      })}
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
            {items.map(item => (
              <View key={item.id} accessible accessibilityLabel={[item.title, item.status, ...item.meta].filter(Boolean).join(', ')}
                style={[styles.row, { borderColor: theme.border }]}>
                <Text style={[styles.rowTitle, { color: toneColor(theme, item.tone) }]}>{item.title}</Text>
                {item.description ? <Text style={[styles.small, { color: theme.text }]}>{item.description}</Text> : null}
                {[item.status, item.timingLabel, item.amountLabel, ...item.meta].filter(Boolean).length ? (
                  <Text style={[styles.small, { color: theme.muted }]}>
                    {[item.status, item.timingLabel, item.amountLabel, ...item.meta].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
                {item.warnings?.map(w => <Text key={w} style={[styles.small, { color: theme.caution }]}>{w}</Text>)}
              </View>
            ))}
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
            <Pressable key={s} accessibilityRole="button" accessibilityHint="Asks this" onPress={() => props.onPrompt(s)}
              style={[styles.action, { borderColor: theme.control, backgroundColor: theme.surface }]}>
              <Text style={[styles.actionText, { color: theme.text }]}>{s}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <Actions actions={block.actions} {...props} />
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
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: 8, gap: 2 },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  more: { minHeight: TOUCH, justifyContent: 'center' },
  evidence: { gap: 2 },
});
