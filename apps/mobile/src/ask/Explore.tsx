import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { Btn } from './Interactions';
import { RoundButton } from '../ui/controls';
import { Icon, iconFor, iconTint, IconTile, type IconName } from '../ui/Icon';
import { useInsets } from '../ui/insets';
import { Group, Row } from '../ui/List';
import { useReducedMotion } from '../ui/motion';
import { Bone, BoneRows, Skeleton } from '../ui/Skeleton';
import { Tap } from '../ui/Tap';
import { HEADING, lift, NUMS, useTheme } from '../ui/theme';
import { BUYING_SECTIONS, isBuying, purchaseTools, toolRequest, usePurchase, type Tool } from './buying';
import type { AskRequest } from './decode';
import { countOf, partsOf, plainGroups, ideaIcon, saysOf } from './plainIdeas';
import { CALL_911_HINT, call911 } from '../ui/call911';
import { GROUP_ICONS, ideaRequest, purchaseGroup, RECORD_TITLE, recordGroup, searchable, shortcutIcon, indicatorText, inOrder, isSearch, nextIdeas, NOTHING_TO_CHOOSE, searchIdeas, SHORTCUTS, EMERGENCY_OPERATION_ID, starterRequest, targetRequest, TOPIC_ICONS, whyNot, type IdeaGroup, type Starter, type Topic } from './exploreIdeas';

/** Where the Explore screen is: everything, one topic, one group of ideas, or choosing what a starter is about. */
export type ExplorePage = { at: 'all' } | { at: 'purchase'; id?: string } | { at: 'topic'; id: Topic['id'] } | { at: 'group'; id: IdeaGroup['id'] } | { at: 'pick'; id: Topic['id']; starterId: string };

/** The topics on the home screen, and the way to every other idea. */
export function ExploreCards({ topics, buying, loading, onOpen }: { buying?: boolean; topics: Topic[]; loading: boolean; onOpen(page: ExplorePage): void }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const badgeFor = (detail: string): string | null => {
    const pct = /\b(\d{1,3}%)/.exec(detail);
    if (pct) return pct[1];
    const count = /^(\d+)\b/.exec(detail.trim());
    return count ? count[1] : null;
  };
  const card = (key: string, icon: IconName, label: string, detail: string, page: ExplorePage) => {
    const badge = badgeFor(detail);
    const tint = iconTint(theme, icon);
    return (
      <Tap key={key} accessibilityRole="button" accessibilityLabel={`${label}. ${detail}`} accessibilityHint="Shows what you can ask" onPress={() => onOpen(page)}
        style={({ pressed }) => [styles.card, fontScale > 1.3 && styles.wide, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.8 : 1 }, lift(theme)]}>
        <View style={styles.cardTop}>
          <IconTile name={icon} size={38} />
          {badge ? (
            <View style={[styles.badge, { backgroundColor: tint.bg }]}>
              <Text style={[styles.badgeText, NUMS, { color: tint.fg }]}>{badge}</Text>
            </View>
          ) : null}
        </View>
        <View>
          <Text style={[styles.cardLabel, { color: theme.text }]}>{label}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>{detail}</Text>
        </View>
      </Tap>
    );
  };
  return (
    <View style={styles.explore}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>Explore</Text>
      <View style={styles.cards}>
        {loading ? [0, 1, 2].map(i => <View key={i} style={[styles.card, styles.waiting, fontScale > 1.3 && styles.wide, { backgroundColor: theme.surface }]}><Bone width={40} height={40} radius={13} /><Bone width="70%" /></View>)
          : buying ? BUYING_SECTIONS.map(section => card(section.title, section.tools[0].icon, section.title, section.detail, { at: 'purchase', id: section.title }))
          : topics.map(topic => card(topic.id, TOPIC_ICONS[topic.id] ?? 'chat', topic.label, indicatorText(topic.indicator) ?? 'See what you can ask', { at: 'topic', id: topic.id }))}
        {card('more', 'explore', 'More ideas', 'See everything', { at: 'all' })}
      </View>
    </View>
  );
}

/** Topics, shortcuts and every idea. Looking around sends nothing; choosing a question closes this and asks it. `start` null: closed. */
export function ExploreScreen({ start, propertyId, onAsk, onClose, onGone }: { start: ExplorePage | null; propertyId: string; onAsk(request: AskRequest): void; onClose(): void; /** iOS: it has left the screen. */ onGone?(): void }) {
  const reduced = useReducedMotion();
  const back = useRef<() => void>(onClose);
  const last = useRef<ExplorePage>({ at: 'all' });
  // Each opening starts afresh, even one that comes while the last is still sliding away.
  const opening = useRef(0);
  if (start && start !== last.current) { last.current = start; opening.current += 1; }
  return (
    <Modal visible={!!start} animationType={reduced ? 'none' : 'slide'} presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={() => back.current()} onDismiss={onGone}>
      <Pages key={propertyId + ':' + opening.current} first={last.current} propertyId={propertyId} onAsk={onAsk} onClose={onClose} back={back} />
    </Modal>
  );
}

/**
 * Where Explore was when a question was asked from it, so opening it again carries on from there. Kept for this run of the app only, and
 * dropped when Explore is closed without asking, or after a while.
 */
let left: { propertyId: string; page: ExplorePage; places: Record<string, number>; typed: string; at: number; /** The question that was asked, and the name of the page it was on. */ asked: string; title: string } | null = null;
const LEFT_FOR_MS = 30 * 60_000;
export const forgetExplorePlace = () => { left = null; };
function resume(first: ExplorePage, propertyId: string) {
  if (!left || left.propertyId !== propertyId || Date.now() - left.at > LEFT_FOR_MS) return null;
  // A topic opened by name is that topic; only the way in to everything carries on from the last page.
  return first.at === 'all' || placeOf(first) === placeOf(left.page) ? left : null;
}

/** The page these questions started from, while its question is still the last one asked from Explore. What follows it (a review, a form, a cancel) keeps the way back. */
export const askedFrom = (propertyId: string | null | undefined, questions: string[]) =>
  (left && propertyId === left.propertyId && questions.includes(left.asked) && Date.now() - left.at <= LEFT_FOR_MS ? left.title : null);

const placeOf = (page: ExplorePage) => page.at + ('id' in page ? page.id ?? '' : '');

function Pages({ first, propertyId, onAsk, onClose, back }: { first: ExplorePage; propertyId: string; onAsk(request: AskRequest): void; onClose(): void; back: { current: () => void } }) {
  const theme = useTheme();
  const insets = useInsets();
  const online = useOnline();
  const [from] = useState(() => resume(first, propertyId));
  const [selected, show] = useState(from?.page ?? first);
  // Going back returns to where the last page was left; going on starts at the top.
  const places = useRef<Record<string, number>>({ ...from?.places });

  const [typed, setTyped] = useState(from?.typed ?? '');
  const asked = useRef(false);
  const home = useQuery({ queryKey: ['concierge-home', propertyId], queryFn: ({ signal }) => api.ask.conciergeHome(propertyId, signal), staleTime: 0 });
  // A failed plan lookup must never switch an identified buyer to the owner catalog.
  const buyer = isBuying(home.data?.journeyContext);
  const { card: purchase } = usePurchase(propertyId, home.data?.journeyContext);
  const buying = buyer ? BUYING_SECTIONS : purchase ? purchaseTools(purchase.stage) : [];
  // A saved page can outlive the transition into or out of contract.
  const page: ExplorePage = (buyer && selected.at !== 'purchase') || (!buyer && selected.at === 'purchase' && selected.id)
    ? { at: 'all' } : selected;
  const place = placeOf(page);
  const setPage = (next: ExplorePage) => { places.current[placeOf(next)] = 0; show(next); };
  const section = page.at === 'purchase' ? buying.find(part => part.title === page.id) : undefined;
  const buyingTitle = section?.title ?? (!buyer && purchase?.stage === 'owned' ? 'Your first 90 days' : 'Your purchase');
  const topics = buyer ? [] : inOrder(home.data?.discoveryTopics);
  const groups = plainGroups(home.data?.capabilityGroups ?? []);
  const counts = home.data?.recordCounts;
  const toolRow = (t: Tool) => <Row key={t.id} icon={t.icon} label={t.label} onPress={asks(toolRequest(t))} hint="Asks this" />;
  // The same number the Home care topic shows.
  const attention = indicatorText(topics.find(t => t.id === 'HOME_CARE')?.indicator ?? null) ?? undefined;
  const emergency = groups.flatMap(g => g.prompts).find(p => p.operationId === EMERGENCY_OPERATION_ID);
  const ask = (request: AskRequest) => { if (asked.current) return; asked.current = true; left = { propertyId, page, places: { ...places.current }, typed, at: Date.now(), asked: request.message, title: page.at === 'purchase' ? buyingTitle : topic?.label ?? group?.label ?? 'Explore' }; onClose(); onAsk(request); };
  const done = () => { forgetExplorePlace(); onClose(); };
  // Offline a question can't be asked, so its row is not a button.
  const asks = (request: AskRequest) => (online ? () => ask(request) : undefined);

  const topic = page.at === 'topic' || page.at === 'pick' ? topics.find(t => t.id === page.id) : undefined;
  const group = page.at === 'group' ? groups.find(g => g.id === page.id) : undefined;
  const starter = page.at === 'pick' ? topic?.starters.find(s => s.id === page.starterId) : undefined;
  const goBack = page.at === 'pick' ? () => show({ at: 'topic', id: page.id }) : page.at !== 'all' ? () => show({ at: 'all' }) : null;
  back.current = goBack ?? done;
  const title = page.at === 'purchase' ? buyingTitle : starter?.label ?? topic?.label ?? group?.label ?? 'Explore';
  const status = topic && !starter ? indicatorText(topic.indicator) : group?.description;
  const searchGroups = () => buyer
    ? buying.map(part => purchaseGroup(part.title, part.tools))
    : [...(purchase ? [purchaseGroup(buyingTitle, buying.flatMap(b => b.tools))] : []), ...searchable(groups)];
  const found = page.at === 'all' && isSearch(typed) ? searchIdeas(searchGroups(), typed) : null;
  const ideas = (items: Array<{ idea: IdeaGroup['prompts'][number]; from?: string }>, title?: string) => (
    <Group title={title}>{items.map(({ idea, from }) => {
      const label = idea.label ?? idea.question;
      const note = idea.note && /nothing is saved until you confirm/i.test(idea.note) ? undefined : idea.note;
      const mine = buying.flatMap(b => b.tools).find(t => t.id === idea.id);
      if (mine) return toolRow(mine);
      return <Row key={idea.id} icon={shortcutIcon(idea.id) ?? ideaIcon(idea.id, label, GROUP_ICONS[idea.categoryId])} label={label} detail={note ?? from ?? (idea.id === 'maintain-attention' ? attention : undefined) ?? countOf(idea.id, counts) ?? saysOf(idea.id)} onPress={asks(ideaRequest(idea))} hint="Asks this" />;
    })}</Group>
  );
  const unread = home.isPending
    ? <Skeleton label="Loading ideas"><BoneRows rows={4} /></Skeleton>
    : <View style={styles.note}><Text style={[styles.body, { color: theme.text }]}>Ideas are unavailable right now. You can still ask anything.</Text><Btn theme={theme} label="Try again" disabled={home.isFetching || !online} onPress={() => void home.refetch()} /></View>;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.fill, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        {goBack ? <RoundButton icon="back" label="Back" onPress={goBack} /> : <View style={styles.side} />}
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.title, { color: theme.text }]}>{title}</Text>
        <RoundButton icon="close" label="Done" onPress={done} />
      </View>
      {page.at === 'all' ? (
        <View style={[styles.search, { backgroundColor: theme.subtle }]}>
          <Icon name="search" size={20} color={theme.muted} />
          <TextInput accessibilityLabel="Search ideas" placeholder={buyer ? 'Search buying tools, like “escrow”' : 'Search ideas, like “insurance”'} placeholderTextColor={theme.muted} value={typed} onChangeText={setTyped}
            maxLength={80} returnKeyType="search" autoCorrect={false} clearButtonMode="while-editing" style={[styles.searchInput, { color: theme.text }]} />
        </View>
      ) : null}
      <ScrollView key={place} testID="explore-page" contentOffset={{ x: 0, y: places.current[place] ?? 0 }} scrollEventThrottle={64} onScroll={e => { places.current[place] = e.nativeEvent.contentOffset.y; }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]}>
        {!online ? <Text accessibilityRole="alert" style={[styles.body, { color: theme.muted }]}>You’re offline. You can ask these once you’re connected.</Text> : null}
        {status ? <Text style={[styles.body, styles.middle, { color: theme.muted }]}>{status}</Text> : null}
        {found ? (home.data ? found.length ? ideas(found.map(({ idea, group: from }) => ({ idea, from: from.label })))
          : <Text accessibilityLiveRegion="polite" style={[styles.body, styles.middle, { color: theme.muted }]}>Nothing matches that yet. Try different words, or clear the search to see everything.</Text> : unread)
          : page.at === 'all' ? (
            <>
              <Group title="In an emergency">
                <Row icon="phone" label="Call 911" detail="If anyone may be in danger" onPress={call911} danger hint={CALL_911_HINT} />
                {!buyer && emergency ? <Row icon="alert" label={emergency.label ?? emergency.question} detail={saysOf(emergency.id)} onPress={asks(ideaRequest(emergency))} hint="Asks this" /> : null}
              </Group>
              {buyer ? <Group title="Your purchase">
                {buying.map(part => (
                  <Row key={part.title} icon={part.tools[0].icon} label={part.title} detail={part.tools.map(t => t.label).join(' · ')}
                    onPress={part.tools.length === 1 ? asks(toolRequest(part.tools[0])) : () => setPage({ at: 'purchase', id: part.title })} />
                ))}
              </Group> : home.isPending ? unread : <>
                {purchase ? <Group title={buyingTitle}><Row icon="home" label={purchase.label} detail={purchase.stage === 'owned' ? 'Moving in, tasks and early costs' : 'Deadlines, inspection, loan, documents and closing'} onPress={() => setPage({ at: 'purchase' })} /></Group> : null}
                <Group title={RECORD_TITLE}>{recordGroup(groups).prompts.map(idea => <Row key={idea.id} icon={/^add/.test(idea.id) ? 'plus' : idea.id === 'understand-rooms' ? 'home' : 'box'} label={idea.label ?? idea.question} detail={countOf(idea.id, counts)} onPress={asks(ideaRequest(idea))} hint="Asks this" />)}</Group>
                <Group>{SHORTCUTS.map(s => <Row key={s.message} icon={s.icon} label={s.label} onPress={asks({ message: s.message })} hint="Asks this" />)}</Group>
                {topics.length ? <Group title="Topics">{topics.map(t => <Row key={t.id} icon={TOPIC_ICONS[t.id] ?? 'chat'} label={t.label} detail={indicatorText(t.indicator) ?? undefined} onPress={() => setPage({ at: 'topic', id: t.id })} />)}</Group> : null}
                {groups.length ? <Group title="Everything Cozy can help with">{groups.map(g => <Row key={g.id} icon={GROUP_ICONS[g.id] ?? 'chat'} label={g.label} detail={g.description} onPress={() => setPage({ at: 'group', id: g.id })} />)}</Group> : null}
                {!home.data ? unread : null}
              </>}
            </>
          )
          : page.at === 'purchase' ? (section ? <Group>{section.tools.map(toolRow)}</Group> : buying.length ? buying.map(part => <Group key={part.title} title={buying.length > 1 ? part.title : undefined}>{part.tools.map(toolRow)}</Group>) : unread)
          : starter && topic ? <Targets topic={topic} starter={starter} propertyId={propertyId} groups={groups} asks={asks} />
          : topic ? (
            <>
              {topic.starters.length ? <Group>{topic.starters.map(s => {
                const why = whyNot(s);
                const topicIcon: IconName | null = /^browse\b/i.test(s.label) ? 'search'
                  : /^how complete\b/i.test(s.label) ? 'check'
                  : /^add\b/i.test(s.label) ? 'plus'
                  : /\battention\b/i.test(s.label) ? 'bell'
                  : /\bnext season\b/i.test(s.label) ? 'calendar'
                  : null;
                return <Row key={s.id} icon={topicIcon ?? ideaIcon(s.id, s.label, TOPIC_ICONS[topic.id])} label={s.label} detail={why ?? undefined}
                  onPress={why ? undefined : s.interactionType === 'SELECT_TARGET' ? () => setPage({ at: 'pick', id: topic.id, starterId: s.id }) : asks(starterRequest(topic, s))} hint={s.interactionType === 'SELECT_TARGET' ? 'Lets you choose one' : 'Asks this'} />;
              })}</Group> : <Text style={[styles.body, { color: theme.text }]}>Nothing to suggest here right now. You can still ask anything about your home.</Text>}
              {first.at === 'all' ? null : <Group><Row icon="explore" label="More ideas" onPress={() => setPage({ at: 'all' })} /></Group>}
            </>
          )
          : group ? partsOf(group).map(part => <View key={part.title ?? 'all'}>{ideas(part.prompts.map(idea => ({ idea })), part.title)}</View>) : unread}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Which one: a project to continue, an area to add to. Read when opened; nothing is sent until one is chosen, even when there is only one. */
function Targets({ topic, starter, propertyId, groups, asks }: { topic: Topic; starter: Starter; propertyId: string; groups: IdeaGroup[]; asks(request: AskRequest): (() => void) | undefined }) {
  const theme = useTheme();
  const selectorId = starter.selectorId;
  const read = useQuery({ queryKey: ['ask-targets', propertyId, selectorId], queryFn: ({ signal }) => api.ask.targetSelection(selectorId!, propertyId, signal), enabled: !!selectorId, staleTime: 0, gcTime: 0, retry: false });
  const selection = read.data;
  if (read.isFetching) return <Skeleton label="Checking your home"><BoneRows rows={3} /></Skeleton>;
  // What could not be read is never shown as nothing to choose.
  if (!selection || read.isError || selection.state === 'UNAVAILABLE') return (
    <View style={styles.note}>
      <Text accessibilityRole="alert" style={[styles.body, { color: theme.text }]}>{(!read.isError && selection?.explanation) || 'We couldn’t check that right now. Nothing was changed.'}</Text>
      <Btn theme={theme} label="Try again" onPress={() => void read.refetch()} />
    </View>
  );
  if (selection.state === 'NONE_ELIGIBLE' || !selection.options.length) {
    const none = NOTHING_TO_CHOOSE[selectorId ?? ''];
    const next = nextIdeas(selectorId, groups);
    return (
      <>
        <View style={styles.none}>
          <IconTile name={none?.icon ?? TOPIC_ICONS[topic.id] ?? 'chat'} size={54} />
          {none ? <Text accessibilityRole="header" style={[styles.noneTitle, { color: theme.text }]}>{none.title}</Text> : null}
          <Text style={[styles.body, styles.middle, { color: theme.muted }]}>{none?.body ?? selection.explanation ?? 'There’s nothing to choose right now.'}</Text>
        </View>
        {next.length ? <Group title="Try this instead">{next.map(({ idea, label }) => <Row key={idea.id} icon={ideaIcon(idea.id, label, GROUP_ICONS[idea.categoryId])} label={label} onPress={asks(ideaRequest(idea))} hint="Asks this" />)}</Group> : null}
      </>
    );
  }
  return (
    <>
      <Group title={selection.title}>{selection.options.map(option => {
        const why = whyNot(option);
        return <Row key={option.targetId} icon={iconFor(option.label, TOPIC_ICONS[topic.id])} label={option.label} detail={why ?? option.summary ?? undefined} onPress={why ? undefined : asks(targetRequest(topic, starter, option))} hint="Asks about this one" />;
      })}</Group>
      {selection.truncated ? <Text style={[styles.small, { color: theme.muted }]}>Showing the most recent ones.</Text> : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  explore: { paddingHorizontal: 14, paddingTop: 8, gap: 12 },
  heading: { ...HEADING, fontSize: 20, lineHeight: 28, paddingHorizontal: 6 },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  card: { flexGrow: 1, flexBasis: '45%', borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, padding: 15, gap: 12, minHeight: 124, justifyContent: 'space-between' },
  cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  waiting: { opacity: 0.6 },
  wide: { flexBasis: '100%', minHeight: 0 },
  cardLabel: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 19 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 14 },
  side: { width: 44 },
  title: { ...HEADING, flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 25 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 24, paddingHorizontal: 16, marginHorizontal: 16, marginTop: 14 },
  searchInput: { flex: 1, minHeight: 48, fontSize: 16 },
  content: { paddingHorizontal: 16, paddingTop: 18, gap: 20 },
  body: { fontSize: 16, lineHeight: 22 },
  middle: { textAlign: 'center' },
  note: { gap: 12, alignItems: 'flex-start' },
  none: { gap: 10, alignItems: 'center', paddingVertical: 20, paddingHorizontal: 12 },
  noneTitle: { ...HEADING, fontSize: 20, lineHeight: 27, textAlign: 'center' },
});
