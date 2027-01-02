import { QueryClient, QueryClientContext, useQuery } from '@tanstack/react-query';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useContext, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { BuyerPorch } from '../../src/ask/BuyerPorch';
import { isBuying, LOOKING, NO_HOME } from '../../src/ask/buying';
import { api } from '../../src/services';
import { Composer } from '../../src/ask/Composer';
import { ConsideredHomes } from '../../src/ask/ConsideredHomes';
import { FrontPorch } from '../../src/ask/FrontPorch';
import { QuickMarks, useQuickAction } from '../../src/ask/quickAction';
import { QuickToast } from '../../src/ask/QuickToast';
import { RecoveryNotices } from '../../src/ask/RecoveryNotices';
import { SessionDrawer } from '../../src/ask/SessionDrawer';
import { Thread } from '../../src/ask/Thread';
import { UploadHomeContext } from '../../src/ask/UploadHome';
import { ReadInPlaceContext } from '../../src/ask/journeys';
import { useConversation } from '../../src/ask/useConversation';
import { useAuth } from '../../src/auth/AuthProvider';
import { ConsideredContext, IntakeContext, ReadFileContext, WalkContext } from '../../src/intake/IntakeContext';
import { IntakeSheet } from '../../src/intake/IntakeSheet';
import { useLabelWalk, WalkSheet } from '../../src/intake/WalkSheet';
import { ORIGINAL_QUESTION } from '../../src/intake/intakeFlow';
import type { IntakeKind } from '../../src/intake/useIntake';
import { useHomeSetup } from '../../src/home/setup';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { Body, Button, RoundButton, Screen } from '../../src/ui/controls';
import { Fade, Glass } from '../../src/ui/Glass';
import { Icon } from '../../src/ui/Icon';
import { useInsets, useKeyboardOpen } from '../../src/ui/insets';
import { DestinationNotice } from '../../src/links/DestinationNotice';
import { useDestination } from '../../src/links/useDestination';
import { useOnline } from '../../src/state/connection';
import { ConnectionBanner } from '../../src/state/ConnectionBanner';
import { useRecoveryNotices } from '../../src/state/useRecoveryNotices';
import { HEADING, TOUCH, useTheme } from '../../src/ui/theme';
import { useVoiceInput } from '../../src/voice/useVoiceInput';
import type { AskRequest } from '../../src/ask/decode';
import { TaskFocusContext, taskFollowUp, type TaskFocus } from '../../src/ask/taskFollowUp';

/** The single Ask surface: no tabs, no WebView, no links out to desktop pages. */
export default function Ask() {
  const theme = useTheme();
  const { user } = useAuth();
  const homes = useHomes();
  const accountId = user?.id ?? null;
  const conversation = useConversation(homes.selected?.id ?? null, accountId, homes.shopping);
  const recovery = useRecoveryNotices(accountId, homes.selected?.id ?? (homes.shopping ? NO_HOME : null));
  const online = useOnline();
  const destination = useDestination({
    ready: homes.status === 'ready' && online, homes: homes.homes, selected: homes.selected, shopping: homes.shopping, select: homes.select, refresh: homes.refresh,
    openSession: conversation.openSession, askFresh: conversation.askFresh,
  });
  const voice = useVoiceInput(conversation.draft, conversation.setDraft, `${homes.selected?.id ?? ''}:${conversation.sessionId}`);
  // Another screen on top of this one keeps it mounted.
  const stopListening = voice.cancel;
  useFocusEffect(useCallback(() => stopListening, [stopListening]));
  // Every question from this screen: none is sent, or kept to be sent later, without a connection.
  const quick = useQuickAction(conversation.runQuick);
  // The purchase task last opened, for as long as this home and conversation are the ones on screen.
  const [focused, setFocus] = useState<(TaskFocus & { session: string }) | null>(null);
  const { sessionId } = conversation;
  const focusOn = useCallback((next: TaskFocus) => setFocus({ ...next, session: sessionId }), [sessionId]);
  const focus = focused && focused.home === homes.selected?.id && focused.session === sessionId ? focused : null;
  const send = async (request: string | AskRequest, plain?: boolean) => {
    voice.cancel();
    if (!online || (!plain && typeof request !== 'string' && quick.start(request))) return false;
    // Moving on to something else leaves the task that was open.
    const about = typeof request === 'string' ? undefined : request.launchContext;
    if (focus && (about?.entityId !== focus.taskId || about.operationId === 'BUYER_TASK_COMPLETE')) setFocus(null);
    return conversation.send(request);
  };
  const [drawer, setDrawer] = useState(false);
  const insets = useInsets();
  const typing = useKeyboardOpen();
  // How much of the conversation the floating header and message bar cover.
  const [covered, setCovered] = useState({ top: insets.top + 60, bottom: insets.bottom + 72 });
  // Home's own picture reaches the top of the screen; the fade is only for words that would run under the buttons.
  const [under, setUnder] = useState(false);
  const cover = (edge: 'top' | 'bottom', size: number) => setCovered(c => (Math.abs(c[edge] - size) < 1 ? c : { ...c, [edge]: size }));
  // undefined: closed; null: open with no preset kind.
  const [intake, setIntake] = useState<IntakeKind | null | undefined>(undefined);
  // The walk-around label scan: undefined when closed; the room it was opened from, or null.
  const [walkIn, setWalkIn] = useState<string | null | undefined>(undefined);
  const [considered, setConsidered] = useState(false);
  const setup = useHomeSetup(homes.selected);
  const labels = useLabelWalk(homes.selected?.id ?? null, accountId);
  const fallbackClient = useRef<QueryClient | null>(null);
  const queryClient = useContext(QueryClientContext) ?? (fallbackClient.current ??= new QueryClient());
  const conciergeHome = useQuery({
    queryKey: ['concierge-home', homes.selected?.id],
    queryFn: ({ signal }) => api.ask.conciergeHome(homes.selected!.id, signal),
    enabled: !!homes.selected?.id && online && !!api.ask?.conciergeHome,
    staleTime: 60_000,
    retry: false,
  }, queryClient);
  const buying = isBuying(conciergeHome.data?.journeyContext);
  // The kept file a recovery notice reopens, and the operation that notice is about; none when a document's own row opened it to be read.
  const [resume, setResume] = useState<{ recordId: string; operationId: string | null } | null>(null);

  if (homes.status === 'loading') {
    return <View style={[styles.center, { backgroundColor: theme.background }]}><ActivityIndicator color={theme.brand} /></View>;
  }
  if (homes.status === 'error') {
    return (
      <Screen>
        <Body>We couldn’t load your homes.</Body>
        <Button label="Try again" onPress={() => void homes.reload()} />
      </Screen>
    );
  }
  if (!homes.selected && !homes.shopping) return <Redirect href="/homes" />;

  // null: looking to buy. What belongs to a home (its files, labels and records) is not offered then.
  const home = homes.selected;
  const place = home ? homeLabel(home) : LOOKING;
  // Before the first question: the home itself, what needs attention, and things to ask.
  const porch = !conversation.turns.length;
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || '?';

  return (
    <View style={[styles.fill, { backgroundColor: theme.background }]}>
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        {/* The bars float over the conversation, inside the part of the screen the keyboard leaves. */}
        <View style={[styles.fill, styles.clip]}>
        <View style={styles.fill}>
          <UploadHomeContext.Provider value={home?.id ?? null}>
          <TaskFocusContext.Provider value={focusOn}>
          <QuickMarks.Provider value={quick.marks}>
          <ReadInPlaceContext.Provider value={conversation.readInPlace}>
          <IntakeContext.Provider value={home ? kind => setIntake(kind ?? null) : null}>
          <ReadFileContext.Provider value={home ? recordId => { setResume({ recordId, operationId: null }); setIntake(null); } : null}>
          <WalkContext.Provider value={home ? roomId => setWalkIn(roomId ?? null) : null}>
          <ConsideredContext.Provider value={() => setConsidered(true)}>
          {porch && !home ? (
            <BuyerPorch firstName={user?.firstName ?? 'there'} accountId={accountId} insets={covered} onHome={() => router.push('/homes')} onPrompt={request => void send(request)} onConsidered={() => setConsidered(true)} onUnder={setUnder} />
          ) : porch && home ? (
            <FrontPorch firstName={user?.firstName ?? 'there'} propertyId={home.id} homeName={homeLabel(home)} state={home.state} insets={covered}
              onHome={() => router.push('/homes')} onPrompt={request => void send(request)} labels={labels.state} onLabels={() => setWalkIn(null)} onUnder={setUnder} onSetupLater={setup.open ? setup.later : undefined} />
          ) : <Thread
            turns={conversation.turns}
            insets={covered}
            homes={homes.homes.map(h => ({ id: h.id, label: homeLabel(h) }))}
            buying={buying}
            onAsk={request => void send(request)}
            onRefine={(turnId, request) => void conversation.refine(turnId, request)}
            onCheckAgain={turn => void conversation.checkAgain(turn)}
            onRetry={q => void send(q)}
            onAct={(turnId, executionId, action, body) => void conversation.act(turnId, executionId, action, body)}
            onCheckAgainAction={(turnId, resend) => void conversation.checkAgainAction(turnId, resend)}
            held={recovery.held}
            focusId={destination.focus}
          />}
          </ConsideredContext.Provider>
          </WalkContext.Provider>
          </ReadFileContext.Provider>
          </IntakeContext.Provider>
          </ReadInPlaceContext.Provider>
          </QuickMarks.Provider>
          </TaskFocusContext.Provider>
          </UploadHomeContext.Provider>
        </View>
        <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top + 4 }]} onLayout={e => cover('top', e.nativeEvent.layout.height)}>
          {porch && !under ? null : <View pointerEvents="none" style={[styles.topFade, { height: insets.top + 72 }]}><Fade from="top" /></View>}
          <View pointerEvents="box-none" style={styles.header}>
            <View style={styles.leading}>
              <RoundButton icon="history" label="Conversation history" onPress={() => setDrawer(true)} />
              {/* The home screen is a conversation with nothing asked yet; the one being left stays in the history. */}
              {porch ? null : <RoundButton icon="home" label="Home screen" onPress={conversation.newConversation} />}
            </View>
            {porch ? null : (
              <Pressable accessibilityRole="button" accessibilityLabel={(home ? 'Home: ' : '') + place + '. Change home'} onPress={() => router.push('/homes')} style={styles.homeButton}>
                <Glass style={styles.home}>
                  <Text numberOfLines={1} style={[styles.homeText, { color: theme.text }]}>{place}</Text>
                  <Icon name="down" size={18} />
                </Glass>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityLabel="Account and settings" onPress={() => router.push('/settings')}
              style={[styles.avatar, { backgroundColor: theme.brand }]}>
              <Text maxFontSizeMultiplier={1.3} style={[styles.avatarText, { color: theme.brandText }]}>{initials}</Text>
            </Pressable>
          </View>
        {conversation.loadingSession ? <ActivityIndicator style={{ margin: 12 }} color={theme.brand} /> : null}
        <ConnectionBanner />
        <DestinationNotice state={destination.state} onAgree={destination.agree} onRetry={destination.retry} onDismiss={destination.dismiss} />
        <RecoveryNotices notices={recovery.notices} onDismiss={id => void recovery.dismiss(id)}
          onOpen={(target, operationId) => {
            // The notice stays until what it points to is on screen, so a failed load can be tried again.
            if (target.kind === 'conversation') {
              void conversation.openSession(target.sessionId)
                .then(({ opened, files }) => { if (opened && (files || !target.files)) return recovery.dismiss(operationId); })
                .catch(() => undefined);
            } else if (target.kind === 'file') { setResume({ recordId: target.recordId, operationId }); setIntake(null); }
            else void send(ORIGINAL_QUESTION).then(answered => { if (answered) return recovery.dismiss(operationId); });
          }} />
        </View>
        <View pointerEvents="box-none" style={[styles.bottom, { paddingBottom: typing ? 8 : Math.max(insets.bottom, 12) }]} onLayout={e => cover('bottom', e.nativeEvent.layout.height - FADE)}>
          <Fade from="bottom" />
          {quick.state ? <QuickToast state={quick.state} onUndo={() => void quick.undo()} onChoose={() => { const request = quick.undo(); if (request) void send(request, true); }} /> : null}
        <Composer
          draft={conversation.draft}
          onDraft={text => { voice.cancel(); conversation.setDraft(text); }}
          voice={voice}
          disabled={!online}
          onSend={() => void send(taskFollowUp(conversation.draft, focus) ?? conversation.draft)}
          about={focus?.title}
          onAboutClosed={() => setFocus(null)}
          onAttach={home ? file => void conversation.attach(file) : undefined}
          placeholder={!home ? 'Ask about buying a home' : buying ? 'Ask about your purchase' : undefined}
          buying={buying}
          onAddToHome={home ? () => setIntake(null) : undefined}
          onScanLabels={home && !buying ? () => setWalkIn(null) : undefined}
          onConsidered={() => setConsidered(true)}
          labelsWaiting={labels.state.items.filter(i => i.stage !== 'added').length}
          uploading={conversation.uploading}
          attached={conversation.attached}
          onDetach={id => void conversation.detach(id)}
          uploadError={conversation.uploadError}
          onCloseUploadError={conversation.closeUploadError}
          homeName={place}
          uploadState={conversation.uploadState}
          uploadHeld={recovery.held.has('attachment:' + conversation.sessionId)}
          onCheckUpload={() => void conversation.checkUpload()}
          onRetryUpload={() => void conversation.retryUpload()}
        />
        </View>
        </View>
      </KeyboardAvoidingView>
      {home ? <><IntakeSheet
        open={intake !== undefined}
        propertyId={home.id}
        presetKind={intake ?? undefined}
        onClose={() => { setIntake(undefined); setResume(null); void labels.walk?.reopen(); }}
        accountId={accountId}
        resumeRecordId={resume?.recordId ?? null}
        toRead={resume?.operationId === null}
        onResumed={() => { if (resume?.operationId) void recovery.dismiss(resume.operationId); }}
        held={recovery.held}
        onAsk={question => void send(question)}
        onEdit={recordId => void send({ message: 'Edit the details of this home record.', launchContext: { surface: 'MOBILE_ASK', operationId: 'HOME_RECORD_STATE_COMMAND', entityType: 'PROPERTY_RECORD', entityId: recordId } })}
      />
      <WalkSheet open={walkIn !== undefined} propertyId={home.id} startIn={walkIn ?? null} walk={labels.walk} state={labels.state} onClose={() => setWalkIn(undefined)} onAsk={question => void send(question)} /></> : null}
      <ConsideredHomes key={accountId} open={considered} accountId={accountId} online={online} onClose={() => setConsidered(false)} onAsk={question => void send(question)}
        onOpenHome={id => void homes.refresh().then(list => { const own = list?.find(h => h.id === id); return own ? homes.select(own) : router.push('/homes'); })} />
      <SessionDrawer
        visible={drawer}
        propertyId={home?.id ?? null}
        activeSessionId={conversation.sessionId}
        onClose={() => setDrawer(false)}
        onOpen={id => void conversation.openSession(id)}
        onNew={conversation.newConversation}
        onAsk={request => void conversation.askFresh(request)}
        onActiveRemoved={conversation.newConversation}
      />
    </View>
  );
}

/** The see-through edge above the message bar. */
const FADE = 28;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // With a hardware keyboard, iOS leaves a strip under the bar where the conversation would show through.
  clip: { overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', top: 0, left: 0, right: 0 },
  topFade: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingTop: FADE },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, gap: 10, paddingBottom: 8 },
  leading: { flexDirection: 'row', gap: 8 },
  homeButton: { flexShrink: 1 },
  home: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: TOUCH / 2, paddingLeft: 18, paddingRight: 12 },
  homeText: { ...HEADING, fontSize: 16, flexShrink: 1 },
  avatar: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 15, fontWeight: '700' },
});
