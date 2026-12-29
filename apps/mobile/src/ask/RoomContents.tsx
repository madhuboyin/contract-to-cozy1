import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import type { RoomContents as Contents } from '../api/endpoints';
import { api } from '../services';
import { iconFor, IconTile } from '../ui/Icon';
import { useTheme } from '../ui/theme';
import { Btn } from './Interactions';

const words = (value: string) => { const text = value.toLowerCase().replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };

/** What is recorded in a room right now, read when its sheet opens. */
export function RoomContents({ propertyId, roomId }: { propertyId: string; roomId: string }) {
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
  if (!room) return <ActivityIndicator accessibilityLabel="Loading this room’s items" color={theme.brand} style={styles.loading} />;
  if (!room.items.length) return <Text style={[styles.small, { color: theme.muted }]}>No items are recorded in this room yet.</Text>;
  return (
    <View style={styles.list}>
      {room.items.map(item => (
        <View key={item.id} accessible style={styles.item}>
          <IconTile name={iconFor(item.name, 'box')} size={36} />
          <View style={styles.words}>
            <Text style={[styles.name, { color: theme.text }]}>{item.name}</Text>
            <Text style={[styles.small, { color: theme.muted }]}>{[item.category, item.condition].filter((v): v is string => !!v && v !== 'UNKNOWN').map(words).join(' · ')}</Text>
          </View>
        </View>
      ))}
      {room.itemsTruncated ? <Text style={[styles.small, { color: theme.muted }]}>Showing the first {room.items.length} of {room.stats.itemCount} items.</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  loading: { alignSelf: 'flex-start', marginVertical: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  words: { flex: 1 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 19 },
});
