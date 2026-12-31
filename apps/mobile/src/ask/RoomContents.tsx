import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { RoomContents as Contents } from '../api/endpoints';
import { api } from '../services';
import { Icon, iconFor, IconTile } from '../ui/Icon';
import { BoneRows, Skeleton } from '../ui/Skeleton';
import { useTheme } from '../ui/theme';
import { Btn } from './Interactions';

const words = (value: string) => { const text = value.toLowerCase().replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };

/** What is recorded in a room right now, read when its sheet opens. */
export function RoomContents({ propertyId, roomId, onOpen }: { propertyId: string; roomId: string; onOpen(item: { id: string; name: string }): void }) {
  const theme = useTheme();
  const [room, setRoom] = useState<Contents | null>(null);
  const [facts, setFacts] = useState<Array<{ label: string; value: string }>>([]);
  const [full, setFull] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback((signal: AbortSignal) => {
    setFailed(false);
    const read = full ? api.ask.roomInventory(propertyId, roomId, signal)
      .then(items => ({ items, itemsTruncated: false, stats: { itemCount: items.length } }))
      : api.ask.roomContents(propertyId, roomId, signal);
    read
      .then((value: Contents) => { if (signal.aborted) return; setRoom(value); if (value.room?.facts) setFacts(value.room.facts); })
      .catch(() => { if (!signal.aborted) setFailed(true); });
  }, [propertyId, roomId, full]);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { const request = new AbortController(); load(request.signal); return () => request.abort(); }, [load, attempt]);

  if (failed) {
    return (
      <View style={styles.list}>
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.text }]}>We couldn’t load what’s in this room.</Text>
        <Btn theme={theme} label="Try again" onPress={() => setAttempt(n => n + 1)} />
      </View>
    );
  }
  if (!room) return <Skeleton label="Loading this room’s items"><BoneRows rows={3} size={36} /></Skeleton>;
  return (
    <View style={styles.list}>
      {room.items.length ? null : <Text style={[styles.small, { color: theme.muted }]}>No items are recorded in this room yet.</Text>}
      {room.items.map(item => (
        <Pressable key={item.id} accessibilityRole="button" accessibilityHint="Shows its warranty, tasks and details" onPress={() => onOpen(item)} style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
          <IconTile name={iconFor(item.name, 'box')} size={36} />
          <View style={styles.words}>
            <Text style={[styles.name, { color: theme.text }]}>{item.name}</Text>
            <Text style={[styles.small, { color: theme.muted }]}>{[item.category, item.condition].filter((v): v is string => !!v && v !== 'UNKNOWN').map(words).join(' · ')}</Text>
          </View>
          <Icon name="next" size={18} color={theme.muted} />
        </Pressable>
      ))}
      {room.itemsTruncated ? <Text style={[styles.small, { color: theme.muted }]}>Showing the first {room.items.length} of {room.stats.itemCount} items.</Text> : null}
      {room.itemsTruncated ? <Btn theme={theme} label="Show all room items" onPress={() => { setRoom(null); setFull(true); }} /> : null}
      {facts.length ? <Text accessibilityRole="header" style={[styles.small, styles.head, { color: theme.muted }]}>About this room</Text> : null}
      {facts.map(fact => (
        <View key={fact.label} accessible style={styles.fact}>
          <Text style={[styles.small, styles.words, { color: theme.muted }]}>{fact.label}</Text>
          <Text style={[styles.value, { color: theme.text }]}>{fact.value}</Text>
        </View>
      ))}
    </View>
  );
}

/** A read-only review. Rejecting a guess here never modifies an inventory draft on another client. */
export function ScanSuggestions({ propertyId, roomId }: { propertyId: string; roomId: string }) {
  const theme = useTheme();
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<Array<{ id: string; name: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  useEffect(() => {
    if (!attempt) return;
    const request = new AbortController();
    api.ask.scanSuggestions(propertyId, roomId, request.signal).then(
      rows => { if (!request.signal.aborted) setFound(rows); },
      () => { if (!request.signal.aborted) setFailed(true); },
    );
    return () => request.abort();
  }, [propertyId, roomId, attempt]);
  if (!attempt || failed) return <Btn theme={theme} wide kind="quiet" label={failed ? 'Retry room scan lookup' : 'Review previous room scans'}
    onPress={() => { setFailed(false); setAttempt(n => n + 1); }} />;
  if (!found) return <Skeleton label="Checking room scans"><BoneRows rows={2} size={30} /></Skeleton>;
  const visible = found.filter(row => !skipped.includes(row.id));
  return <View style={styles.list}>
    <Text style={[styles.small, { color: theme.muted }]}>{!found.length ? 'No pending scan suggestions for this room.' : visible.length
      ? 'Possible matches from your room photos. Check existing items first. Scan a label below to verify an appliance before adding it.'
      : 'All suggestions hidden for this visit.'}</Text>
    {visible.map(row => <View key={row.id} style={styles.item}>
      <Text style={[styles.name, styles.words, { color: theme.text }]}>{row.name}</Text>
      <Btn theme={theme} label="Skip" hint={'Hide ' + row.name + ' for this visit'} onPress={() => setSkipped(ids => [...ids, row.id])} />
    </View>)}
    {skipped.length ? <Btn theme={theme} label="Restore suggestions" onPress={() => setSkipped([])} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.6 },
  words: { flex: 1 },
  head: { fontWeight: '700' },
  fact: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  value: { flexShrink: 1, fontSize: 16, lineHeight: 22, textAlign: 'right' },
  name: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 19 },
});
