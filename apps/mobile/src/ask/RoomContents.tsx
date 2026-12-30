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
  const [failed, setFailed] = useState(false);
  const load = useCallback((signal: AbortSignal) => {
    setFailed(false);
    api.ask.roomContents(propertyId, roomId, signal)
      .then(value => { if (!signal.aborted) setRoom(value); })
      .catch(() => { if (!signal.aborted) setFailed(true); });
  }, [propertyId, roomId]);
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
  if (!room.items.length) return <Text style={[styles.small, { color: theme.muted }]}>No items are recorded in this room yet.</Text>;
  return (
    <View style={styles.list}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.6 },
  words: { flex: 1 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 19 },
});
