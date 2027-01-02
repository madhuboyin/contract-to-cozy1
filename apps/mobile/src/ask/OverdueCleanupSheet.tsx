import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../services';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { Sheet, useSheet } from '../ui/Sheet';
import { BoneRows, Skeleton } from '../ui/Skeleton';
import { Tap } from '../ui/Tap';
import { HEADING, lift, NUMS, TOUCH, useTheme } from '../ui/theme';
import { Btn } from './Interactions';

export type CleanupTask = {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority?: string | null;
  source?: string | null;
  nextDueDate?: string | null;
};

const THRESHOLDS = [
  { days: 90, label: '3+ months' },
  { days: 180, label: '6+ months' },
  { days: 30, label: '1+ month' },
] as const;

const SAFETY_PATTERN = /\b(?:smoke|carbon monoxide|co\s+detector|detector|alarm|gas leak|hazard|electrical panel|gfci|fire|extinguisher|recall|radon|flood|mold|breaker)\b/i;

export function isSafetyTask(title: string, description?: string | null): boolean {
  return SAFETY_PATTERN.test(`${title} ${description ?? ''}`);
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Parse ISO-8601 or "Aug 2, 2026" safely across Hermes (which only parses ISO strings via Date.parse). */
function parseDateMs(input: string): number | null {
  const iso = Date.parse(input);
  if (Number.isFinite(iso)) return iso;
  const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})\b/i.exec(input);
  if (!m) return null;
  const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (mo === undefined) return null;
  return Date.UTC(Number(m[3]), mo, Number(m[2]), 12, 0, 0);
}

export function overdueDays(dueDate: string | null | undefined, now = Date.now()): number | null {
  if (!dueDate) return null;
  const parsed = parseDateMs(dueDate);
  if (parsed === null) return null;
  const diff = Math.floor((now - parsed) / 86_400_000);
  return diff > 0 ? diff : null;
}

/** Parse "Was due Aug 2, 2026" from an Ask list row's timingLabel into days overdue. */
export function rowOverdueDays(timingLabel: string | null | undefined, now = Date.now()): number | null {
  if (!timingLabel) return null;
  const m = /was due\s+([A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4})/i.exec(timingLabel);
  if (!m) return null;
  return overdueDays(m[1], now);
}

export function filterStaleTasks(tasks: CleanupTask[], minDays: number, now = Date.now()): Array<CleanupTask & { daysOverdue: number; safety: boolean }> {
  return tasks
    .filter(t => t.status !== 'COMPLETED' && t.status !== 'CANCELLED')
    .map(t => {
      const days = overdueDays(t.nextDueDate, now);
      return days !== null && days >= minDays ? { ...t, daysOverdue: days, safety: isSafetyTask(t.title, t.description) } : null;
    })
    .filter((t): t is CleanupTask & { daysOverdue: number; safety: boolean } => t !== null)
    .sort((a, b) => b.daysOverdue - a.daysOverdue);
}

const formatOverdue = (days: number) => (days >= 60 ? `${Math.round(days / 30)} mo overdue` : `${days}d overdue`);

/** Contextual banner shown above the maintenance list when multiple tasks are 3+ months overdue. */
export function OverdueCleanupBanner({ propertyId, staleCount, disabled, onDone }: {
  propertyId: string;
  staleCount: number;
  disabled?: boolean;
  onDone(): void;
}) {
  const theme = useTheme();
  const sheet = useSheet();
  if (staleCount < 2) return null;
  return (
    <>
      <View style={[styles.banner, { backgroundColor: theme.surface, borderColor: theme.border }, lift(theme)]}>
        <View style={styles.bannerWords}>
          <Text style={[styles.bannerTitle, NUMS, { color: theme.text }]}>
            {staleCount} tasks are 3+ months overdue
          </Text>
          <Text style={[styles.small, { color: theme.muted }]}>
            Archive old seasonal tasks to keep your list focused. Safety items stay unchecked by default.
          </Text>
        </View>
        <Tap accessibilityRole="button" accessibilityLabel="Clean up old tasks" disabled={disabled} onPress={sheet.open}
          style={({ pressed }) => [styles.bannerBtn, { backgroundColor: theme.tint, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
          <Text style={[styles.bannerBtnText, { color: theme.onTint }]}>Clean up old tasks</Text>
        </Tap>
      </View>
      <Sheet sheet={sheet} label="Clean up overdue tasks">
        <OverdueCleanupBody propertyId={propertyId} onClose={() => sheet.close()} onDone={() => sheet.close(onDone)} />
      </Sheet>
    </>
  );
}

function OverdueCleanupBody({ propertyId, onClose, onDone }: { propertyId: string; onClose(): void; onDone(): void }) {
  const theme = useTheme();
  const [minDays, setMinDays] = useState<number>(90);
  const [tasks, setTasks] = useState<CleanupTask[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    api.ask.propertyMaintenanceTasks(propertyId, controller.signal).then(
      list => { if (!controller.signal.aborted) setTasks(list); },
      () => { if (!controller.signal.aborted) setLoadError('We couldn’t load your maintenance tasks right now.'); },
    );
    return () => controller.abort();
  }, [propertyId]);

  const stale = useMemo(() => filterStaleTasks(tasks ?? [], minDays), [tasks, minDays]);

  // Pre-select routine/seasonal tasks whenever the threshold or task list updates; keep safety items unchecked by default.
  useEffect(() => {
    const initial: Record<string, boolean> = {};
    for (const t of stale) initial[t.id] = !t.safety;
    setSelected(initial);
  }, [stale]);

  const chosen = stale.filter(t => selected[t.id]);
  const hasSafety = stale.some(t => t.safety);
  const toggle = (id: string) => { haptics.choose(); setSelected(prev => ({ ...prev, [id]: !prev[id] })); };
  const selectRoutine = () => {
    haptics.choose();
    const next: Record<string, boolean> = {};
    for (const t of stale) next[t.id] = !t.safety;
    setSelected(next);
  };
  const clearAll = () => { haptics.choose(); setSelected({}); };

  const runBulk = async (mode: 'archive' | 'delete') => {
    if (!chosen.length || busy) return;
    setBusy(true);
    setStatusError(null);
    let ok = 0;
    let failed = 0;
    for (const t of chosen) {
      try {
        if (mode === 'archive') await api.ask.archiveMaintenanceTask(t.id);
        else await api.ask.deleteMaintenanceTask(t.id);
        ok += 1;
      } catch {
        failed += 1;
      }
    }
    setBusy(false);
    if (ok > 0) {
      haptics.done();
      if (failed > 0) {
        setStatusError(`${mode === 'archive' ? 'Archived' : 'Deleted'} ${ok} tasks. ${failed} couldn’t be updated (some system tasks can only be archived).`);
      } else {
        onDone();
      }
    } else {
      setStatusError(`Couldn’t ${mode} the selected tasks. Try again in a moment.`);
    }
  };

  const confirmDelete = () => {
    if (!chosen.length || busy) return;
    Alert.alert(
      `Delete ${chosen.length} ${chosen.length === 1 ? 'task' : 'tasks'} permanently?`,
      'This removes them from your history and can’t be undone. Archiving keeps a record instead.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete permanently', style: 'destructive', onPress: () => void runBulk('delete') },
      ],
    );
  };

  return (
    <View style={styles.sheetBody}>
      <Text accessibilityRole="header" style={[styles.sheetTitle, { color: theme.text }]}>Clean up overdue tasks</Text>
      <Text style={[styles.small, { color: theme.muted }]}>
        Archiving marks old tasks as dismissed while keeping them in your home’s history.
      </Text>
      <View style={styles.chips}>
        {THRESHOLDS.map(t => {
          const active = minDays === t.days;
          return (
            <Pressable key={t.days} accessibilityRole="button" accessibilityState={{ selected: active }} disabled={busy}
              onPress={() => { haptics.choose(); setMinDays(t.days); }}
              style={[styles.chip, { backgroundColor: active ? theme.brand : theme.subtle }]}>
              <Text style={[styles.chipText, { color: active ? theme.brandText : theme.text }]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {loadError ? (
        <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{loadError}</Text>
      ) : tasks === null ? (
        <Skeleton label="Loading overdue tasks"><BoneRows rows={4} /></Skeleton>
      ) : !stale.length ? (
        <View style={[styles.emptyBox, { backgroundColor: theme.subtle }]}>
          <Text style={[styles.body, { color: theme.text }]}>No tasks are overdue by {THRESHOLDS.find(t => t.days === minDays)?.label.toLowerCase()}.</Text>
        </View>
      ) : (
        <>
          <View style={styles.selectRow}>
            <Text style={[styles.small, styles.bold, NUMS, { color: theme.muted }]}>
              {chosen.length} of {stale.length} selected
            </Text>
            <View style={styles.selectLinks}>
              <Pressable accessibilityRole="button" disabled={busy} onPress={selectRoutine}>
                <Text style={[styles.small, styles.bold, { color: theme.brand }]}>Routine only</Text>
              </Pressable>
              <Text style={[styles.small, { color: theme.muted }]}>·</Text>
              <Pressable accessibilityRole="button" disabled={busy} onPress={clearAll}>
                <Text style={[styles.small, styles.bold, { color: theme.muted }]}>Clear</Text>
              </Pressable>
            </View>
          </View>
          {hasSafety ? (
            <Text style={[styles.tiny, { color: theme.muted }]}>
              Safety tasks are unchecked by default so you can decide whether to reschedule them instead.
            </Text>
          ) : null}
          <View style={[styles.listCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            {stale.map((t, idx) => {
              const checked = !!selected[t.id];
              return (
                <Pressable key={t.id} accessibilityRole="checkbox" accessibilityState={{ checked, disabled: busy }} disabled={busy}
                  onPress={() => toggle(t.id)}
                  style={[styles.taskRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
                  <View style={[styles.checkBox, checked ? { backgroundColor: theme.brand, borderColor: theme.brand } : { borderColor: theme.control, backgroundColor: theme.surface }]}>
                    {checked ? <Icon name="check" size={14} color={theme.brandText} strokeWidth={2.6} /> : null}
                  </View>
                  <View style={styles.taskWords}>
                    <View style={styles.taskHead}>
                      <Text numberOfLines={2} style={[styles.taskTitle, { color: theme.text }]}>{t.title}</Text>
                      {t.safety ? (
                        <View style={[styles.safetyPill, { backgroundColor: theme.critical + '18' }]}>
                          <Text style={[styles.safetyText, { color: theme.critical }]}>Safety</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.tiny, NUMS, { color: theme.muted }]}>
                      {formatOverdue(t.daysOverdue)}{t.source === 'SEASONAL' ? ' · Seasonal' : ''}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      {statusError ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{statusError}</Text> : null}

      <View style={styles.footerBtns}>
        <Btn theme={theme} wide kind="primary"
          label={busy ? 'Updating…' : chosen.length ? `Archive ${chosen.length} ${chosen.length === 1 ? 'task' : 'tasks'}` : 'Select tasks to archive'}
          disabled={busy || !chosen.length}
          onPress={() => void runBulk('archive')} />
        {chosen.length > 0 ? (
          <Pressable accessibilityRole="button" disabled={busy} onPress={confirmDelete} style={styles.deleteLink}>
            <Text style={[styles.small, styles.bold, { color: theme.critical }]}>Delete {chosen.length} permanently</Text>
          </Pressable>
        ) : (
          <Btn theme={theme} wide kind="quiet" label="Cancel" disabled={busy} onPress={onClose} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 15, gap: 12 },
  bannerWords: { gap: 3 },
  bannerTitle: { ...HEADING, fontSize: 16, lineHeight: 21 },
  bannerBtn: { alignSelf: 'flex-start', minHeight: 40, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 8, justifyContent: 'center' },
  bannerBtnText: { fontSize: 14, fontWeight: '600' },
  sheetBody: { gap: 14 },
  sheetTitle: { ...HEADING, fontSize: 22, lineHeight: 28 },
  body: { fontSize: 15, lineHeight: 21 },
  small: { fontSize: 14, lineHeight: 19 },
  tiny: { fontSize: 12, lineHeight: 16 },
  bold: { fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 38, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center' },
  chipText: { fontSize: 14, fontWeight: '600' },
  emptyBox: { borderRadius: 16, padding: 16 },
  selectRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  selectLinks: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  listCard: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  taskRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: TOUCH },
  checkBox: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  taskWords: { flex: 1, gap: 2 },
  taskHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  taskTitle: { fontSize: 15, lineHeight: 20, fontWeight: '600', flexShrink: 1 },
  safetyPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  safetyText: { fontSize: 11, fontWeight: '700' },
  footerBtns: { gap: 8, paddingTop: 4 },
  deleteLink: { minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
});
