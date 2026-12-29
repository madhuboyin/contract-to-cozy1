import { useCallback, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../ui/motion';
import { Alert, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../services';
import { TOUCH, useTheme } from '../ui/theme';
import type { AskRecentSessionSummary } from './contracts';

interface Props {
  visible: boolean;
  propertyId: string;
  activeSessionId: string;
  onClose(): void;
  onOpen(sessionId: string): void;
  onNew(): void;
  /** The open conversation was archived or deleted from here. */
  onActiveRemoved(): void;
}

/** Conversation history for the selected home, with pin, rename, archive and delete. */
export function SessionDrawer({ visible, propertyId, activeSessionId, onClose, onOpen, onNew, onActiveRemoved }: Props) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const [archived, setArchived] = useState(false);
  const [sessions, setSessions] = useState<AskRecentSessionSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  // Bumped whenever the home or the archive filter changes: a response for an earlier one is ignored.
  const generation = useRef(0);
  // The cursor whose page is being fetched; stops onEndReached from requesting the same page twice.
  const pageInFlight = useRef<string | null>(null);
  // The conversation open right now. An archive or delete compares against this when it finishes, not the one
  // that was open when it started, so opening another conversation meanwhile is never undone.
  const activeSession = useRef(activeSessionId);
  activeSession.current = activeSessionId;

  // A different home starts from nothing: no rows, paging, menu or rename from the previous one.
  useEffect(() => {
    generation.current += 1;
    pageInFlight.current = null;
    setSessions([]);
    setCursor(null);
    setMenuFor(null);
    setRenaming(null);
    setStatus('loading');
  }, [propertyId, archived]);

  // The archive filter belongs to the home it was chosen for.
  useEffect(() => { setArchived(false); }, [propertyId]);

  const load = useCallback(async (next?: string) => {
    const gen = generation.current;
    if (next) {
      if (pageInFlight.current === next) return;
      pageInFlight.current = next;
    } else {
      setStatus('loading');
    }
    try {
      const page = await api.ask.recentSessions(propertyId, { cursor: next, archived });
      if (gen !== generation.current) return;
      const pinned = !next && !archived ? page.pinned ?? [] : [];
      setSessions(current => {
        const merged = [...(next ? current : []), ...pinned, ...page.items];
        return merged.filter((s, i) => merged.findIndex(o => o.sessionId === s.sessionId) === i);
      });
      setCursor(page.nextCursor);
      setStatus('ready');
    } catch {
      if (gen === generation.current) setStatus('error');
    } finally {
      if (next && pageInFlight.current === next) pageInFlight.current = null;
    }
  }, [propertyId, archived]);

  useEffect(() => { if (visible) void load(); }, [visible, load]);

  const act = async (session: AskRecentSessionSummary, update: Parameters<typeof api.ask.updateSession>[1] | 'delete') => {
    setMenuFor(null);
    // The home (or filter) this action was taken in. If it changes while the request runs, the result belongs to a
    // list that is no longer shown: do not reload it, report on it, or touch the open conversation.
    const gen = generation.current;
    try {
      if (update === 'delete') await api.ask.deleteSession(session.sessionId);
      else await api.ask.updateSession(session.sessionId, update);
      if (gen !== generation.current) return;
      const removed = update === 'delete' || 'archived' in update;
      if (removed && session.sessionId === activeSession.current) onActiveRemoved();
      await load();
    } catch {
      if (gen === generation.current) Alert.alert('That didn’t work', 'Check your connection and try again.');
    }
  };

  const confirmDelete = (session: AskRecentSessionSummary) =>
    Alert.alert('Delete this conversation?', 'It will be removed from your history. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void act(session, 'delete') },
    ]);

  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose} presentationStyle="pageSheet">
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Conversations</Text>
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.headerButton}>
            <Text style={[styles.link, { color: theme.brand }]}>Done</Text>
          </Pressable>
        </View>
        <View style={styles.tabs}>
          <Pressable accessibilityRole="button" onPress={() => { onNew(); onClose(); }} style={[styles.chip, { borderColor: theme.control }]}>
            <Text style={[styles.chipText, { color: theme.text }]}>New conversation</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: archived }} onPress={() => setArchived(a => !a)}
            style={[styles.chip, { borderColor: theme.control, backgroundColor: archived ? theme.subtle : 'transparent' }]}>
            <Text style={[styles.chipText, { color: theme.text }]}>{archived ? 'Showing archived' : 'Show archived'}</Text>
          </Pressable>
        </View>
        {status === 'error' ? (
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.empty}>
            <Text style={[styles.body, { color: theme.text }]}>Couldn’t load your conversations. Tap to try again.</Text>
          </Pressable>
        ) : null}
        <FlatList
          data={sessions}
          keyExtractor={item => item.sessionId}
          onEndReached={() => { if (cursor) void load(cursor); }}
          ListEmptyComponent={status === 'ready' ? <Text style={[styles.empty, styles.body, { color: theme.muted }]}>{archived ? 'No archived conversations.' : 'No conversations yet.'}</Text> : undefined}
          renderItem={({ item }) => (
            <View style={[styles.row, { borderColor: theme.border }]}>
              {renaming?.id === item.sessionId ? (
                <View style={styles.rename}>
                  <TextInput
                    accessibilityLabel="Conversation name"
                    autoFocus
                    value={renaming.title}
                    onChangeText={title => setRenaming({ id: item.sessionId, title })}
                    maxLength={120}
                    style={[styles.input, { color: theme.text, borderColor: theme.control }]}
                  />
                  <Pressable accessibilityRole="button" disabled={!renaming.title.trim()}
                    onPress={() => { const title = renaming.title.trim(); setRenaming(null); void act(item, { title }); }} style={styles.headerButton}>
                    <Text style={[styles.link, { color: theme.brand }]}>Save</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable accessibilityRole="button" accessibilityHint="Opens this conversation" onPress={() => { onOpen(item.sessionId); onClose(); }}
                  onLongPress={() => setMenuFor(item.sessionId)} style={styles.rowMain}>
                  <Text numberOfLines={2} style={[styles.body, styles.bold, { color: theme.text }]}>{item.pinned ? '📌 ' : ''}{item.title}</Text>
                  <Text style={[styles.small, { color: theme.muted }]}>
                    {new Date(item.lastActiveAt).toLocaleDateString()} · {item.executionCount} {item.executionCount === 1 ? 'question' : 'questions'}
                  </Text>
                </Pressable>
              )}
              <Pressable accessibilityRole="button" accessibilityLabel={'More options for ' + item.title}
                onPress={() => setMenuFor(m => (m === item.sessionId ? null : item.sessionId))} style={styles.more}>
                <Text style={[styles.title, { color: theme.text }]}>⋯</Text>
              </Pressable>
              {menuFor === item.sessionId ? (
                <View style={styles.menu}>
                  {!archived ? <MenuItem label={item.pinned ? 'Unpin' : 'Pin'} onPress={() => void act(item, { pinned: !item.pinned })} /> : null}
                  <MenuItem label="Rename" onPress={() => { setMenuFor(null); setRenaming({ id: item.sessionId, title: item.title }); }} />
                  <MenuItem label={archived ? 'Unarchive' : 'Archive'} onPress={() => void act(item, { archived: !archived })} />
                  <MenuItem label="Delete" destructive onPress={() => confirmDelete(item)} />
                </View>
              ) : null}
            </View>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
}

function MenuItem({ label, onPress, destructive }: { label: string; onPress(): void; destructive?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={[styles.menuItem, { borderColor: theme.control }]}>
      <Text style={[styles.body, { color: destructive ? theme.critical : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8 },
  headerButton: { minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center', alignItems: 'center' },
  title: { fontSize: 22, fontWeight: '700' },
  link: { fontSize: 17, fontWeight: '600' },
  tabs: { flexDirection: 'row', gap: 8, padding: 16, flexWrap: 'wrap' },
  chip: { minHeight: TOUCH, borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, justifyContent: 'center' },
  chipText: { fontSize: 15, fontWeight: '600' },
  row: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  rowMain: { flex: 1, minHeight: TOUCH, justifyContent: 'center', gap: 2 },
  more: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  menu: { width: '100%', gap: 6, paddingBottom: 8 },
  menuItem: { minHeight: TOUCH, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, justifyContent: 'center' },
  rename: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, minHeight: TOUCH, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
  body: { fontSize: 16, lineHeight: 22 },
  bold: { fontWeight: '600' },
  small: { fontSize: 14 },
  empty: { padding: 16 },
});
