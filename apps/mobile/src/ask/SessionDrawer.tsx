import { formatDay } from '../documents/documents';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '../ui/motion';
import { Alert, Modal, Platform, Pressable, RefreshControl, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../services';
import { RoundButton } from '../ui/controls';
import { Icon, iconFor, IconTile } from '../ui/Icon';
import { useInsets } from '../ui/insets';
import { Group, Row } from '../ui/List';
import { Sheet, useSheet } from '../ui/Sheet';
import { BoneRows, Skeleton } from '../ui/Skeleton';
import { HEADING, TOUCH, useTheme } from '../ui/theme';
import type { AskRecentSessionSummary } from './contracts';
import type { AskRequest } from './decode';
import { ExploreScreen, type ExplorePage } from './Explore';

interface Props {
  visible: boolean;
  /** null: conversations about no home. */
  propertyId: string | null;
  activeSessionId: string;
  onClose(): void;
  onOpen(sessionId: string): void;
  onNew(): void;
  /** An idea chosen in Explore, asked in a conversation of its own. */
  onAsk(request: AskRequest): void;
  /** The open conversation was archived or deleted from here. */
  onActiveRemoved(): void;
}

/** Newest first, as the server sent them: pinned, today, yesterday, then the rest. */
export function groupSessions(sessions: AskRecentSessionSummary[], now = new Date()) {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = day(now);
  const yesterday = day(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const titles = ['Pinned', 'Today', 'Yesterday', 'Earlier'];
  const place = (s: AskRecentSessionSummary) => {
    if (s.pinned) return 0;
    const at = day(new Date(s.lastActiveAt));
    return at >= today ? 1 : at === yesterday ? 2 : 3;
  };
  return titles.map((title, i) => ({ title, data: sessions.filter(s => place(s) === i) })).filter(section => section.data.length);
}

/** Conversation history for the selected home, with search, pin, rename, archive and delete. */
export function SessionDrawer({ visible, propertyId, activeSessionId, onClose, onOpen, onNew, onAsk, onActiveRemoved }: Props) {
  const theme = useTheme();
  const insets = useInsets();
  const reducedMotion = useReducedMotion();
  const [archived, setArchived] = useState(false);
  const [sessions, setSessions] = useState<AskRecentSessionSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [menuFor, setMenuFor] = useState<AskRecentSessionSummary | null>(null);
  const menu = useSheet();
  const [explore, setExplore] = useState<ExplorePage | null>(null);
  // iOS closes only the front one of two screens told to close at once, so this one waits for Explore to be gone. The timer covers a dismissal iOS never reports.
  const chosen = useRef<AskRequest | null>(null);
  const askChosen = () => { const request = chosen.current; if (!request) return; chosen.current = null; onClose(); onAsk(request); };
  const [pulled, setPulled] = useState(false);
  const [typed, setTyped] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQuery(typed.trim()), typed.trim() ? 300 : 0); return () => clearTimeout(timer); }, [typed]);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  // Bumped whenever the home, the search or the archive filter changes: a response for an earlier one is ignored.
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
  }, [propertyId, archived, query]);

  // The archive filter and the search belong to the home they were chosen for.
  useEffect(() => { setArchived(false); setTyped(''); setQuery(''); }, [propertyId]);

  // Opening history always starts from the whole list, not from the last thing looked for.
  useEffect(() => { if (!visible) { setArchived(false); setTyped(''); setQuery(''); } }, [visible]);

  const load = useCallback(async (next?: string) => {
    const gen = generation.current;
    if (next) {
      if (pageInFlight.current === next) return;
      pageInFlight.current = next;
    } else {
      setStatus('loading');
    }
    try {
      const page = query ? await api.ask.searchSessions(propertyId, query, next) : await api.ask.recentSessions(propertyId, { cursor: next, archived });
      if (gen !== generation.current) return;
      const pinned = !next && !archived && !query ? page.pinned ?? [] : [];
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
  }, [propertyId, archived, query]);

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

  const choose = (session: AskRecentSessionSummary) => { setMenuFor(session); menu.open(); };
  const sections = groupSessions(sessions);
  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose} presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent>
      <SafeAreaView edges={['top', 'left', 'right']} style={[styles.fill, { backgroundColor: theme.background }]}>
        <View style={styles.header}>
          <RoundButton icon="close" label="Done" onPress={onClose} />
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>Conversations</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="New conversation" onPress={() => { onNew(); onClose(); }} style={[styles.new, { backgroundColor: theme.brand }]}>
            <Icon name="edit" color={theme.brandText} />
          </Pressable>
        </View>
        <View style={[styles.search, { backgroundColor: theme.subtle }]}>
          <Icon name="search" size={20} color={theme.muted} />
          <TextInput accessibilityLabel="Search conversations" placeholder="Search conversations" placeholderTextColor={theme.muted} value={typed} onChangeText={setTyped}
            maxLength={120} returnKeyType="search" autoCorrect={false} clearButtonMode="while-editing" style={[styles.searchInput, { color: theme.text }]} />
        </View>
        {status === 'error' ? (
          <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.empty}>
            <Text style={[styles.body, { color: theme.text }]}>Couldn’t load your conversations. Tap to try again.</Text>
          </Pressable>
        ) : null}
        {status === 'loading' && !sessions.length ? <View style={styles.waiting}><Skeleton label="Loading conversations"><BoneRows rows={6} /></Skeleton></View> : null}
        <SectionList
          sections={sections}
          keyExtractor={item => item.sessionId}
          stickySectionHeadersEnabled={false}
          refreshControl={<RefreshControl refreshing={pulled} tintColor={theme.brand} colors={[theme.brand]} onRefresh={() => { setPulled(true); void load().finally(() => setPulled(false)); }} />}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 28 }]}
          ListHeaderComponent={query || archived || !propertyId ? undefined : (
            <View style={styles.explore}><Group><Row icon="explore" label="Explore" detail="Topics and ideas for this home" onPress={() => setExplore({ at: 'all' })} /></Group></View>
          )}
          onEndReached={() => { if (cursor) void load(cursor); }}
          ListEmptyComponent={status === 'ready' ? (
            <Text style={[styles.empty, styles.body, { color: theme.muted }]}>{query ? 'No conversations match.' : archived ? 'No archived conversations.' : 'No conversations yet.'}</Text>
          ) : undefined}
          ListFooterComponent={query ? undefined : (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: archived }} onPress={() => setArchived(a => !a)} style={styles.archived}>
              <Text style={[styles.link, { color: theme.brand }]}>{archived ? 'Back to all conversations' : 'Show archived'}</Text>
            </Pressable>
          )}
          renderSectionHeader={({ section }) => (
            <Text accessibilityRole="header" style={[styles.section, { color: theme.muted }]}>{archived ? 'Archived · ' : ''}{section.title}</Text>
          )}
          renderItem={({ item, index, section }) => (
            <View style={[styles.row, { backgroundColor: theme.surface, borderColor: theme.border },
              index === 0 && styles.first, index === section.data.length - 1 && styles.last]}>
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
                    onPress={() => { const title = renaming.title.trim(); setRenaming(null); void act(item, { title }); }} style={styles.save}>
                    <Text style={[styles.link, { color: theme.brand }]}>Save</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <Pressable accessibilityRole="button" accessibilityHint="Opens this conversation" onPress={() => { onOpen(item.sessionId); onClose(); }}
                    onLongPress={() => choose(item)} style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}>
                    <IconTile name={iconFor(item.title)} />
                    <View style={styles.words}>
                      <Text numberOfLines={2} style={[styles.name, { color: theme.text }]}>{item.title}</Text>
                      <Text style={[styles.small, { color: theme.muted }]}>
                        {section.title === 'Today' || section.title === 'Yesterday' ? '' : formatDay(item.lastActiveAt) + ' · '}{item.executionCount} {item.executionCount === 1 ? 'question' : 'questions'}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={'More options for ' + item.title} onPress={() => choose(item)} style={styles.more}>
                    <Icon name="more" color={theme.muted} />
                  </Pressable>
                </>
              )}
            </View>
          )}
        />
        {propertyId ? <ExploreScreen start={explore} propertyId={propertyId} onClose={() => setExplore(null)} onGone={askChosen}
          onAsk={request => { chosen.current = request; setTimeout(askChosen, Platform.OS === 'ios' ? 800 : 0); }} /> : null}
        <Sheet sheet={menu} label="Conversation options">
          {menuFor ? (
            <>
              <Text accessibilityRole="header" numberOfLines={2} style={[styles.title, styles.menuTitle, { color: theme.text }]}>{menuFor.title}</Text>
              <View>
                {!archived ? <Row icon="pin" label={menuFor.pinned ? 'Unpin' : 'Pin'} plain onPress={() => { menu.close(); void act(menuFor, { pinned: !menuFor.pinned }); }} /> : null}
                <Row icon="edit" label="Rename" onPress={() => menu.close(() => setRenaming({ id: menuFor.sessionId, title: menuFor.title }))} />
                <Row icon="archive" label={archived ? 'Unarchive' : 'Archive'} plain onPress={() => { menu.close(); void act(menuFor, { archived: !archived }); }} />
                <Row icon="trash" label="Delete" danger onPress={() => menu.close(() => confirmDelete(menuFor))} />
              </View>
            </>
          ) : null}
        </Sheet>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  waiting: { paddingHorizontal: 32, paddingTop: 22 },
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 14 },
  title: { ...HEADING, flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 25 },
  menuTitle: { textAlign: 'left', fontSize: 20, lineHeight: 28 },
  new: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 24, paddingHorizontal: 16, marginHorizontal: 16, marginTop: 14 },
  searchInput: { flex: 1, minHeight: 48, fontSize: 16 },
  explore: { paddingTop: 16 },
  list: { paddingHorizontal: 16, paddingBottom: 28 },
  section: { fontSize: 15, fontWeight: '600', paddingHorizontal: 6, paddingTop: 20, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  first: { borderTopWidth: 0, borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  last: { borderBottomLeftRadius: 26, borderBottomRightRadius: 26 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 },
  pressed: { opacity: 0.6 },
  words: { flex: 1, gap: 1 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  more: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  archived: { minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', marginTop: 14 },
  rename: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  save: { minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center', alignItems: 'center', paddingRight: 10 },
  input: { flex: 1, minHeight: TOUCH, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, fontSize: 16 },
  link: { fontSize: 16, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14 },
  empty: { padding: 20, textAlign: 'center' },
});
