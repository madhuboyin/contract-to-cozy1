import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { HomeScene, useSceneLook } from '../ui/HomeScene';
import { HealthRings } from '../ui/HealthRings';
import { Bone, Skeleton } from '../ui/Skeleton';
import { Tap } from '../ui/Tap';
import { Icon, iconFor, iconTint, IconTile } from '../ui/Icon';
import { HEADING, lift, NUMS, TOUCH, useTheme } from '../ui/theme';
import { ApiError } from '../api/errors';
import { dueWord } from './due';
import { ExploreCards, ExploreScreen, type ExplorePage } from './Explore';
import { inOrder } from './exploreIdeas';
import { HomeWeekCard } from './HomeWeek';
import { isBuying, usePurchase } from './buying';
import { PurchaseCard } from './PurchaseCard';
import type { ConciergeHomeView } from './contracts';
import type { AskRequest, LaunchContext } from './decode';
import { pickUp } from './pickUp';
import { cannotWait, filledIn, offersSetup, SET_UP } from '../home/setup';
import type { WalkState } from '../intake/labelWalk';

const FALLBACK_PROMPTS = [
  'What maintenance is coming up?',
  'What needs my attention around the home?',
  'What warranties do I have?',
];
const ATTENTION: LaunchContext = { surface: 'MOBILE_ASK', capabilityId: 'home-operations', operationId: 'HOME_ACTIONS' };
const SEE_ALL: AskRequest = { message: 'What needs my attention around the home?', launchContext: ATTENTION };
/** How tall the picture is, and what the drawn house needs from the end of the name to the card. The more there is to show under it, the smaller. */
const SCENE = { calm: 336, full: 276, small: 206, buying: 192 };
const HOUSE = { calm: 200, full: 200, small: 142, buying: 136 };
/** Before labels left from an earlier scan have been looked for. */
const NO_LABELS: Pick<WalkState, 'items' | 'checked'> = { items: [], checked: true };

/** What the server ranked as needing attention, without what it says is settled, hidden or out of date. */
export function attentionItems(list: ConciergeHomeView['priorityList'] | undefined) {
  return (list?.items ?? []).filter(i => !i.suppressed && !i.completed && !i.unavailable && !i.stale && i.consumerPriority !== 'NO_ACTION');
}

// SAFETY_FLOOR compares adjacent items, so the last (or only) emergency can lack it.
// Preserve urgent incident, recall and inspection records while excluding routine scheduled maintenance checks.
function buyerAlert(item: ReturnType<typeof attentionItems>[number]) {
  const routineMaintenance = /^(?:maintenance|seasonal|checklist)/i.test(item.homeActionId)
    || item.subject?.kind === 'CHECKLIST'
    || /^test\s+(?:smoke|carbon monoxide|alarm|detector)/i.test(item.title);
  if (routineMaintenance) return false;
  if (item.comparativeReasonCodes?.includes('SAFETY_FLOOR')) return true;
  if (item.consumerPriority !== 'DO_NOW') return false;
  return /^(incident|recall|inspection-finding):/.test(item.homeActionId)
    || item.subject?.kind === 'EVENT'
    || (cannotWait(item) && /\b(?:gas (?:leak|smell)|smell (?:of )?gas|carbon monoxide|electrical hazard|active flooding|active fire)\b/i.test(item.title));
}

/** As much as one line of half a card holds. The card has already said what it is about. */
const ONE_LINE = 17;
/** The server's own name for the step ("Review recall"), when it only offers to look and is short; pressing it asks about the step and does nothing else. */
const buttonFor = (label?: string, subject?: string) =>
  [label && /^(?:review|check)\b/i.test(label) ? label : null, subject ? 'Review ' + subject : null].find(name => name && name.length <= ONE_LINE) ?? 'See what to do';
// These signals compare the first two priorities. Never infer a deadline or a hazard from rank alone.
const reasons = new Map([
  ['SAFETY_FLOOR', 'Safety comes first.'],
  ['HIGHER_CONSEQUENCE', 'Waiting on this could have a bigger impact.'],
  ['HIGHER_URGENCY', 'This needs attention sooner.'],
  ['HIGHER_HOUSEHOLD_RELEVANCE', 'This is more relevant to your household.'],
  ['MORE_ACTIONABLE', 'This has a clearer next step.'],
]);

/** Questions on the screen before the rest are asked for. */
const PROMPTS_SHOWN = 2;

/**
 * The home, what needs attention, one thing to carry on with, and things to ask: shown before the first question of a
 * conversation. What is urgent comes first; otherwise what the person already started does.
 */
export function FrontPorch({ firstName, propertyId, homeName, state, insets, labels = NO_LABELS, onHome, onPrompt, onLabels, onUnder, onSetupLater }: {
  firstName: string; propertyId: string; homeName: string; /** Two-letter state, for the season in the picture. */ state?: string | null; insets: { top: number; bottom: number }; 
  /** The label scan of this home. */ labels?: Pick<WalkState, 'items' | 'checked'>; onHome(): void; onPrompt(request: AskRequest): void; onLabels?(): void;
  /** The home was just added: puts setting it up off. Left out once it is not new, or was put off. */ onSetupLater?(): void;
  /** Whether the page has moved up under the buttons that float over it. */ onUnder?(under: boolean): void;
}) {
  const theme = useTheme();
  const online = useOnline();
  const look = useSceneLook(state);
  const [pulled, setPulled] = useState(false);
  // Opens at the top, whatever was left behind the last time.
  useEffect(() => { onUnder?.(false); }, [onUnder]);
  // A long name or large text makes the scene taller, so the words never run into the roof.
  const [words, setWords] = useState(0);
  const concierge = useQuery({ queryKey: ['concierge-home', propertyId], queryFn: ({ signal }) => api.ask.conciergeHome(propertyId, signal), staleTime: 0 });
  // When a home was just added, RentCast public-record enrichment runs asynchronously (~1-3s).
  // Poll enrichment-status briefly and refresh the porch once public-record facts land so completeness updates live.
  useEffect(() => {
    if (!onSetupLater || !online || !api.properties?.enrichmentStatus) return;
    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    const poll = async () => {
      if (cancelled || attempts >= 6) return;
      attempts += 1;
      try {
        const res = await api.properties.enrichmentStatus(propertyId, controller.signal);
        if (cancelled) return;
        if (res?.status === 'MATCHED') {
          if (res.acceptedFactKeys?.length) void concierge.refetch();
          return;
        }
        if (res?.status && res.status !== 'PENDING') return;
      } catch {
        return;
      }
      if (!cancelled && attempts < 6) timer = setTimeout(() => { void poll(); }, 2500);
    };
    timer = setTimeout(() => { void poll(); }, 2000);
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [propertyId, Boolean(onSetupLater), online]); // eslint-disable-line react-hooks/exhaustive-deps
  const journey = concierge.data?.journeyContext;
  const stage = journey?.state === 'AVAILABLE' ? journey.ownershipState : null;
  const selling = stage === 'PREPARING_TRANSFER';
  const buying = isBuying(journey);
  const purchase = usePurchase(propertyId, journey);
  const showWeek = !buying && !concierge.isPending;
  // Read again each time Home opens, so a task just finished is not still listed as due. A server without it answers 404: no card.
  const week = useQuery({ queryKey: ['home-week', propertyId], enabled: showWeek, queryFn: ({ signal }) => api.ask.homeWeek(propertyId, signal), staleTime: 0, retry: false });
  const list = concierge.data?.priorityList;
  // A home that was just added has seasonal work "overdue" from its first day. Setting it up comes first, and only what can't wait is shown with it.
  const percent = filledIn(concierge.data);
  const settingUp = !buying && !!onSetupLater && !concierge.isPending && offersSetup(percent);
  const attention = attentionItems(list).filter(i => buying ? buyerAlert(i) : !settingUp || cannotWait(i));
  const top = attention[0];
  // Both are waited for, so the card under a finger is never swapped for another.
  const pending = concierge.isPending || (!buying && online && !labels.checked);
  // The questions sit under the week, so they wait for it too.
  const settling = online && (pending || (buying ? purchase.pending : showWeek && week.isPending));
  const going = pending || buying ? null : pickUp(concierge.data, labels.items);
  // The list holds only the few shown; the server says how many there are in all, the number the full list opens with.
  const now = (settingUp || buying ? undefined : list?.attentionCounts?.now) ?? attention.filter(i => i.consumerPriority === 'DO_NOW').length;
  // Each question goes with what the server said it is about (web AskWorkspace runPrompt); its words alone can be refused.
  const featured: AskRequest[] = (concierge.data?.featuredPrompts ?? []).map(p => ({
    message: p.question, launchContext: { surface: 'MOBILE_ASK', ...p.context, ...(p.operationId ? { operationId: p.operationId } : {}) },
  }));
  const suggested: AskRequest[] = (concierge.data?.suggestedQuestions ?? []).map(message => ({ message }));
  const prompts = [...featured, ...suggested].filter((p, i, all) => p.message !== top?.askQuestion && !(going?.entityId && p.launchContext?.entityId === going.entityId) && all.findIndex(q => q.message === p.message) === i).slice(0, 5);
  const questions = prompts.length ? prompts : FALLBACK_PROMPTS.map((message): AskRequest => ({ message }));
  const [more, setMore] = useState(false);
  const [explore, setExplore] = useState<ExplorePage | null>(null);
  const { fontScale } = useWindowDimensions();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const failed = !concierge.data && concierge.errorUpdateCount > 0;
  const unavailable = failed || list?.state === 'UNAVAILABLE' || (!pending && !list) || (!top && !!list?.items.some(i => i.unavailable || i.stale));
  const setup = stage === 'RECENT_OWNER' || (journey?.state === 'AVAILABLE' && journey.entryPath === 'NEW_HOME_SETUP');
  const size = purchase.card?.stage === 'buying' && fontScale <= 1.3 ? 'buying' : going || purchase.card || now > 0 || fontScale > 1.3 ? 'small' : !pending && !unavailable && !top ? 'calm' : 'full';
  const scene = insets.top + Math.max(SCENE[size], words + HOUSE[size]);
  const reason = !buying && attention.length > 1 && list?.items[0] === top && list.items[1] === attention[1] ? top?.comparativeReasonCodes?.map(code => reasons.get(code)).find(Boolean) : undefined;
  const deadline = top?.deadlineAt ? Date.parse(top.deadlineAt) : NaN;
  const heading = !buying && now > 1 ? `${now}${list?.truncated && !list.attentionCounts ? '+' : ''} things need attention now` : top?.title;
  const ask = (label: string, request: AskRequest, primary?: boolean) => (
    <Tap accessibilityRole="button" accessibilityLabel={label} disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onPrompt(request)}
      style={({ pressed }) => [styles.button, { backgroundColor: primary ? theme.brand : theme.subtle, opacity: !online ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Text style={[styles.buttonText, { color: primary ? theme.brandText : theme.text }]}>{label}</Text>
    </Tap>
  );
  const carryOn = going ? (
    <Tap key="continue" accessibilityRole="button" accessibilityLabel={['Continue: ' + going.title, going.detail].filter(Boolean).join('. ')}
      disabled={!online && going.open !== 'labels'} accessibilityState={{ disabled: !online && going.open !== 'labels' }}
      onPress={() => (going.open === 'labels' ? onLabels?.() : onPrompt(going.open))}
      style={({ pressed }) => [styles.card, styles.going, { backgroundColor: theme.surface, opacity: !online && going.open !== 'labels' ? 0.5 : pressed ? 0.85 : 1 }, lift(theme)]}>
      <IconTile name={going.icon} size={48} />
      <View style={styles.fill}>
        <Text style={[styles.small, { color: theme.brand }]}>Continue</Text>
        <Text style={[styles.goingTitle, { color: theme.text }]}>{going.title}</Text>
        {going.detail ? <Text style={[styles.small, styles.plain, { color: theme.muted }]}>{going.detail}</Text> : null}
      </View>
      <Icon name="next" size={20} color={theme.muted} />
    </Tap>
  ) : null;
  const bought = purchase.card ? <PurchaseCard key="purchase" purchase={purchase.card} disabled={!online} onPrompt={onPrompt} onAll={() => setExplore({ at: 'purchase' })} /> : null;
  // An active purchase leads on the porch unless a safety-floor home alert needs immediate attention.
  const boughtFirst = !!bought && !unavailable && (buying ? !top : now === 0);
  // Something started comes before something to plan for, never before something to do now or a check that failed.
  const goingFirst = !!going && !unavailable && now === 0;
  const totalActions = (list?.attentionCounts ? list.attentionCounts.now + list.attentionCounts.soon : null) ?? attention.length;
  const carePct = totalActions > 0 ? Math.max(0, Math.min(100, Math.round(((totalActions - now) / totalActions) * 100))) : 100;
  const showHealthCard = !buying && !pending && !settingUp && !unavailable && percent !== null;
  return (
    <View style={styles.fill}>
    {/* More of the same sky shows when the page is pulled down. */}
    <View style={[styles.sky, { backgroundColor: look.skyTop }]} />
    <ScrollView testID="home-page" keyboardShouldPersistTaps="handled" scrollEventThrottle={32} onScroll={e => onUnder?.(e.nativeEvent.contentOffset.y > scene - insets.top - 24)}
      contentContainerStyle={{ flexGrow: 1, backgroundColor: theme.background, paddingBottom: insets.bottom + 12 }}
      refreshControl={<RefreshControl refreshing={pulled} tintColor={theme.text} colors={[theme.brand]} progressViewOffset={insets.top}
        onRefresh={() => { setPulled(true); void Promise.all([concierge.refetch(), ...(showWeek ? [week.refetch()] : []), ...(purchase.card || purchase.failed ? [purchase.reload()] : [])]).finally(() => setPulled(false)); }} />}>
      <HomeScene height={scene + 60} state={state} small={size === 'small' || size === 'buying'} />
      <View style={[styles.hello, styles.column, { paddingTop: insets.top + 4, minHeight: scene }]}>
        <View onLayout={e => setWords(Math.ceil(e.nativeEvent.layout.height))}>
        <Text style={[styles.greeting, { color: theme.text }]}>{greeting}, {firstName}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={'Home: ' + homeName + '. Change home'} onPress={onHome} style={styles.home}>
          <Text numberOfLines={2} maxFontSizeMultiplier={1.6} style={[styles.homeName, { color: theme.text }]}>{homeName}</Text>
          <Icon name="down" size={24} strokeWidth={2.4} />
        </Pressable>
        </View>
      </View>
      <View style={styles.column}>
      <View style={styles.cards}>
      {!buying && !pending && !settingUp && !unavailable ? (
        <View style={styles.glanceStrip}>
          {percent !== null ? (
            <Tap accessibilityRole="button" accessibilityLabel={`Home record ${percent}% filled in`} onPress={() => setExplore({ at: 'topic', id: 'HOME_RECORD' })}
              style={[styles.glancePill, { backgroundColor: theme.surface, borderColor: theme.border }, lift(theme)]}>
              <View style={[styles.glanceDot, { backgroundColor: percent >= 80 ? theme.positive : theme.brand }]} />
              <Text style={[styles.glanceText, NUMS, { color: theme.text }]}>Record {percent}%</Text>
            </Tap>
          ) : null}
          <Tap accessibilityRole="button" accessibilityLabel={now > 0 ? `${now} urgent items` : 'All caught up'} disabled={!online} onPress={() => onPrompt(SEE_ALL)}
            style={[styles.glancePill, { backgroundColor: theme.surface, borderColor: theme.border, opacity: online ? 1 : 0.5 }, lift(theme)]}>
            <View style={[styles.glanceDot, { backgroundColor: now > 0 ? theme.caution : theme.positive }]} />
            <Text style={[styles.glanceText, NUMS, { color: theme.text }]}>{now > 0 ? `${now} urgent` : 'Caught up'}</Text>
          </Tap>
          {week.data?.lines.length ? (
            <Tap accessibilityRole="button" accessibilityLabel={`${week.data.lines.length} updates this week`} disabled={!online}
              onPress={() => { const first = week.data!.lines[0]; onPrompt({ message: first.ask.message, launchContext: { surface: 'MOBILE_ASK', operationId: first.ask.operationId } }); }}
              style={[styles.glancePill, { backgroundColor: theme.surface, borderColor: theme.border, opacity: online ? 1 : 0.5 }, lift(theme)]}>
              <View style={[styles.glanceDot, { backgroundColor: theme.info }]} />
              <Text style={[styles.glanceText, NUMS, { color: theme.text }]}>{week.data.lines.length} this week</Text>
            </Tap>
          ) : null}
        </View>
      ) : null}
      {boughtFirst ? bought : null}
      {goingFirst ? carryOn : null}
      {settingUp ? (
        <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
          <View style={styles.words}>
            <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{percent ? 'Carry on setting up your home' : 'Welcome! Let’s set up your home'}</Text>
            <Text style={[styles.body, { color: theme.muted }]}>A few short forms about the home. Your upkeep, cost and coverage answers get better with each one.</Text>
            <View style={styles.progressWrap}>
              <View style={[styles.progressTrack, { backgroundColor: theme.subtle }]}>
                <View style={[styles.progressFill, { backgroundColor: theme.brand, width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }]} />
              </View>
              <Text style={[styles.small, { color: theme.brand }]}>{percent}% filled in</Text>
            </View>
          </View>
          <View style={styles.buttons}>
            {ask(percent ? 'Continue setup' : 'Start setup', SET_UP, true)}
            <Tap accessibilityRole="button" accessibilityLabel="I’ll do this later" onPress={onSetupLater} style={({ pressed }) => [styles.button, { backgroundColor: theme.subtle, opacity: pressed ? 0.8 : 1 }]}>
              <Text style={[styles.buttonText, { color: theme.text }]}>I’ll do this later</Text>
            </Tap>
          </View>
        </View>
      ) : null}
      {(buying ? !top : settingUp && !top && !unavailable) ? null : <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
        {pending ? (
          <Skeleton label="Checking what needs attention"><Bone width="78%" height={24} /><Bone width="52%" /><View style={styles.buttons}><View style={styles.fill}><Bone width="100%" height={50} /></View><View style={styles.fill}><Bone width="100%" height={50} /></View></View></Skeleton>
        ) : unavailable && !buying ? (
          <>
            <Text style={[styles.body, { color: theme.text }]}>We couldn’t check what needs attention.</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Try again" disabled={concierge.isFetching} onPress={() => void concierge.refetch()}
              style={[styles.button, styles.alone, { backgroundColor: theme.subtle }]}>
              {concierge.isFetching ? <ActivityIndicator color={theme.brand} /> : <Text style={[styles.buttonText, { color: theme.text }]}>Try again</Text>}
            </Pressable>
          </>
        ) : top ? (
          <>
            <View style={styles.words}>
              <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{heading}</Text>
              {!buying && now > 1 ? <Text style={[styles.body, { color: theme.muted }]}>First: {top.title}</Text> : null}
              {reason ? <Text style={[styles.body, { color: theme.muted }]}>{reason}</Text> : null}
              {Number.isFinite(deadline) ? (
                <Text style={[styles.small, { color: theme.muted }]}>{dueWord(top.deadlineAt!)} {new Date(deadline).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })}</Text>
              ) : null}
            </View>
            <View style={styles.buttons}>
              {ask(buttonFor(top.cta?.label, top.subject?.kind === 'PROPERTY' ? undefined : top.subject?.label), { message: top.askQuestion, launchContext: { ...ATTENTION, entityType: 'HOME_ACTION', entityId: top.homeActionId, actionId: top.homeActionId } }, true)}
              {!buying && attention.length > 1 ? ask('All home actions', SEE_ALL) : null}
            </View>
          </>
        ) : <Text style={[styles.body, { color: theme.text }]}>Nothing needs attention right now.</Text>}
      </View>}
      {boughtFirst ? null : bought}
      {purchase.failed ? <Text style={[styles.body, styles.note, { color: theme.muted }]}>We couldn’t check your purchase just now. Pull down to try again.</Text> : null}
      {goingFirst ? null : carryOn}
      {showHealthCard ? (
        <Tap accessibilityRole="button" accessibilityLabel={`Home Health: Record ${percent}% complete, Care ${carePct}% on track`} accessibilityHint="Opens your home record"
          onPress={() => setExplore({ at: 'topic', id: 'HOME_RECORD' })}
          style={({ pressed }) => [styles.healthCard, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.85 : 1 }, lift(theme)]}>
          <HealthRings
            size={68}
            stroke={7}
            gap={4}
            rings={[
              { percent: percent ?? 0, color: theme.brand, track: theme.brand + '22' },
              { percent: carePct, color: carePct >= 70 ? theme.positive : theme.caution, track: (carePct >= 70 ? theme.positive : theme.caution) + '22' },
            ]}
          />
          <View style={styles.healthBody}>
            <View style={styles.healthTop}>
              <Text style={[styles.healthKicker, { color: theme.brand }]}>HOME HEALTH</Text>
              <Icon name="next" size={16} color={theme.muted} />
            </View>
            <View style={styles.healthMetrics}>
              <View style={styles.healthMetricRow}>
                <View style={[styles.glanceDot, { backgroundColor: theme.brand }]} />
                <Text style={[styles.healthLabel, { color: theme.muted }]}>Record</Text>
                <Text style={[styles.healthValue, NUMS, { color: theme.text }]}>{percent}%</Text>
              </View>
              <View style={styles.healthMetricRow}>
                <View style={[styles.glanceDot, { backgroundColor: carePct >= 70 ? theme.positive : theme.caution }]} />
                <Text style={[styles.healthLabel, { color: theme.muted }]}>Care</Text>
                <Text style={[styles.healthValue, NUMS, { color: theme.text }]}>{carePct}%</Text>
                {now > 0 ? <Text style={[styles.healthSub, NUMS, { color: theme.muted }]}>· {now} urgent</Text> : null}
              </View>
            </View>
          </View>
        </Tap>
      ) : null}
      {!showWeek || pending || settingUp ? null : <HomeWeekCard week={week.data} failed={!week.data && week.isError && !(week.error instanceof ApiError && week.error.status === 404)} disabled={!online} onPrompt={onPrompt} />}
      </View>
      <View style={styles.shortcuts}>
        {!settling && !going && (buying || !unavailable) && !now && !bought && !purchase.pending && (selling || buying || setup || (stage !== 'ESTABLISHED_OWNER' && list?.state === 'NO_ACTION' && !week.data?.lines.length)) ? (
          <>
            <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{selling ? 'Prepare for handover' : buying ? 'Plan your purchase' : setup ? 'Settle into your home' : 'Where would you like to start?'}</Text>
            <View style={styles.buttons}>
              {selling ? <>
                {ask('Selling checklist', { message: 'Show my seller prep checklist', launchContext: { surface: 'MOBILE_ASK', operationId: 'SELLER_PREP_CHECKLIST' } })}
                {ask('Property briefs', { message: 'Show my property briefs', launchContext: { surface: 'MOBILE_ASK', operationId: 'PROPERTY_BRIEFS_LIST' } })}
              </> : buying ? <>
                {ask('Buying steps', { message: 'What should I do next as a home buyer?', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_GUIDANCE' } })}
                {ask('Loan estimates', { message: 'Show my loan estimates', launchContext: { surface: 'MOBILE_ASK', operationId: 'BUYER_LOAN_ESTIMATES' } })}
              </> : <>
                {ask('Plan upkeep', { message: 'Show my maintenance tasks', launchContext: { surface: 'MOBILE_ASK', operationId: 'MAINTENANCE_STATUS' } })}
                {ask('Check coverage', { message: 'Show my warranties', launchContext: { surface: 'MOBILE_ASK', operationId: 'WARRANTY_LOOKUP' } })}
              </>}
            </View>
          </>
        ) : null}
      </View>
      <ExploreCards buying={buying} topics={inOrder(concierge.data?.discoveryTopics)} loading={settling} onOpen={setExplore} />
      {!buying && <>
        <View style={styles.prompts}>
          {/* Held open while loading, so a question never changes under a finger. */}
          {settling ? [0, 1].map(i => <View key={i} style={[styles.prompt, { backgroundColor: theme.tints[i].bg, opacity: 0.5 }]} />) : (more ? questions : questions.slice(0, PROMPTS_SHOWN)).map(request => {
            const prompt = request.message;
            const icon = iconFor(prompt);
            const tint = iconTint(theme, icon);
            return (
              <Tap key={prompt} accessibilityRole="button" accessibilityLabel={prompt} accessibilityHint="Asks this" disabled={!online} accessibilityState={{ disabled: !online }}
                onPress={() => onPrompt(request)} style={({ pressed }) => [styles.prompt, fontScale > 1.4 && styles.promptWide, { backgroundColor: tint.bg, opacity: !online ? 0.5 : pressed ? 0.8 : 1 }]}>
                <Icon name={icon} size={26} color={tint.fg} />
                <Text style={[styles.promptText, { color: tint.fg }]}>{prompt}</Text>
              </Tap>
            );
          })}
        </View>
        {!settling && questions.length > PROMPTS_SHOWN ? (
          <Pressable accessibilityRole="button" accessibilityLabel={more ? 'Fewer questions' : 'More questions'} accessibilityState={{ expanded: more }} onPress={() => setMore(v => !v)} style={styles.moreButton}>
            <Text style={[styles.buttonText, { color: theme.brand }]}>{more ? 'Fewer questions' : 'More questions'}</Text>
            <Icon name={more ? 'up' : 'down'} size={18} color={theme.brand} />
          </Pressable>
        ) : null}
      </>}
      </View>
    </ScrollView>
    <ExploreScreen start={explore} propertyId={propertyId} onAsk={onPrompt} onClose={() => setExplore(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  hello: { paddingHorizontal: 22 },
  greeting: { fontSize: 17, lineHeight: 23 },
  home: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH },
  homeName: { ...HEADING, fontSize: 32, lineHeight: 42, letterSpacing: -0.5, flexShrink: 1 },
  shortcuts: { paddingHorizontal: 16, paddingTop: 16, gap: 10 },
  cards: { paddingHorizontal: 14, gap: 12 },
  glanceStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  glancePill: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 13, paddingVertical: 8 },
  glanceDot: { width: 8, height: 8, borderRadius: 4 },
  glanceText: { fontSize: 13, fontWeight: '600' },
  healthCard: { flexDirection: 'row', alignItems: 'center', borderRadius: 28, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 16 },
  healthBody: { flex: 1, gap: 6 },
  healthTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  healthKicker: { fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.7 },
  healthMetrics: { gap: 4 },
  healthMetricRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  healthLabel: { fontSize: 14, lineHeight: 19, fontWeight: '500' },
  healthValue: { ...HEADING, fontSize: 17, lineHeight: 21 },
  healthSub: { fontSize: 13, lineHeight: 18 },
  card: { borderRadius: 32, padding: 20, gap: 16 },
  going: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16 },
  goingTitle: { ...HEADING, fontSize: 18, lineHeight: 25 },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  plain: { fontWeight: '400' },
  fill: { flex: 1 },
  sky: { position: 'absolute', top: 0, left: 0, right: 0, height: '50%' },
  words: { gap: 3 },
  note: { paddingHorizontal: 6 },
  progressWrap: { gap: 6, marginTop: 6 },
  progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 3 },
  heading: { ...HEADING, fontSize: 21, lineHeight: 28 },
  body: { fontSize: 16, lineHeight: 22, flexShrink: 1 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { flexGrow: 1, flexBasis: 96, minHeight: 50, borderRadius: 25, paddingHorizontal: 12, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  alone: { flexGrow: 0, flexBasis: 'auto', alignSelf: 'flex-start' },
  buttonText: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  prompts: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 14, paddingTop: 18 },
  moreButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: TOUCH, paddingHorizontal: 14 },
  promptWide: { flexBasis: '100%', minHeight: 0 },
  prompt: { flexGrow: 1, flexBasis: '45%', minHeight: 124, borderRadius: 28, padding: 16, gap: 14, justifyContent: 'space-between' },
  promptText: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
});
