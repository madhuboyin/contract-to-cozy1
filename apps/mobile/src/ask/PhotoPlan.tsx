import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../ui/theme';
import type { AskRequest, DecodedAnswer } from './decode';
import { Btn } from './Interactions';

// Allow only categories emitted by the authorized photo renderer into a task request.
// Never interpolate model text, file names or user-provided image text into a command.
const inspections = new Map([
  ['Possibly a stain', 'check the source of the stain'],
  ['Possibly a crack', 'arrange an inspection of the crack'],
  ['Possibly corrosion or rust', 'check the corroded area'],
  ['Possibly growth that looks like mold', 'arrange a professional inspection of the visible growth'],
  ['Possibly standing water', 'arrange an inspection for standing water'],
  ['Possibly missing material', 'inspect the area with missing material'],
  ['Possibly something that may need a look', 'inspect the area shown in the photo'],
]);

export function photoSteps(answer: DecodedAnswer) {
  if (answer.status !== 'ANSWERED' || !answer.property || answer.clarification || answer.confirmation || answer.captures.length ||
      answer.unsupported.pendingKinds.length || answer.unsupported.blockTypes.length || answer.blocks.some(b => b.type === 'BOUNDARY')) return [];
  const table = answer.blocks.find(b => b.id === 'image-observations');
  if (table?.type !== 'TABLE' || table.rows.some(r => !['Routine', 'Soon'].includes(r.values.urgency))) return [];
  return table.rows.flatMap(row => {
    const step = inspections.get(row.values.seen);
    return step && typeof row.values.where === 'string' ? [{ id: row.id, step, where: row.values.where }] : [];
  });
}

export function PhotoPlan({ answer, disabled, onAsk }: {
  answer: DecodedAnswer; disabled: boolean; onAsk(request: AskRequest): void;
}) {
  const theme = useTheme();
  const [skip, setSkip] = useState<string[]>([]);
  const options = photoSteps(answer);
  if (!options.length) return null;
  const next = options.find(o => !skip.includes(o.id));
  return <View style={{ backgroundColor: theme.surface, borderRadius: 22, padding: 16, gap: 12 }}>
    <Text accessibilityRole="header" style={{ color: theme.text, fontWeight: '700', fontSize: 17 }}>Plan a follow-up</Text>
    {next ? <>
      <Text style={{ color: theme.text, fontSize: 16 }}>If this matches what you see, {next.step}.</Text>
      <Text style={{ color: theme.muted }}>Photo location · {next.where}</Text>
      <Text style={{ color: theme.muted }}>A photo can’t establish the cause. Review the task and date before saving. The task won’t include the photo. Save it separately in Home Records if you need a copy.</Text>
      <Btn theme={theme} label="Review inspection task" kind="primary" disabled={disabled}
        onPress={() => onAsk({ message: 'Create a maintenance task to ' + next.step,
          launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: answer.executionId, operationId: 'MAINTENANCE_TASK_CREATE' } })} />
      <Btn theme={theme} label="Skip this suggestion" kind="quiet" onPress={() => setSkip(ids => [...ids, next.id])} />
    </> : <Btn theme={theme} label="Review suggestions again" onPress={() => setSkip([])} />}
  </View>;
}
