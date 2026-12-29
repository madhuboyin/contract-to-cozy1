import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { Composer } from '../../src/ask/Composer';
import { FrontPorch } from '../../src/ask/FrontPorch';
import { RecoveryNotices } from '../../src/ask/RecoveryNotices';
import { SessionDrawer } from '../../src/ask/SessionDrawer';
import { Thread } from '../../src/ask/Thread';
import { UploadHomeContext } from '../../src/ask/UploadHome';
import { ReadInPlaceContext } from '../../src/ask/journeys';
import { useConversation } from '../../src/ask/useConversation';
import { useAuth } from '../../src/auth/AuthProvider';
import { IntakeContext } from '../../src/intake/IntakeContext';
import { IntakeSheet } from '../../src/intake/IntakeSheet';
import { ORIGINAL_QUESTION } from '../../src/intake/intakeFlow';
import type { IntakeKind } from '../../src/intake/useIntake';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { Body, Button, Screen } from '../../src/ui/controls';
import { DestinationNotice } from '../../src/links/DestinationNotice';
import { useDestination } from '../../src/links/useDestination';
import { useOnline } from '../../src/state/connection';
import { ConnectionBanner } from '../../src/state/ConnectionBanner';
import { useRecoveryNotices } from '../../src/state/useRecoveryNotices';
import { TOUCH, useTheme } from '../../src/ui/theme';
import { useVoiceInput } from '../../src/voice/useVoiceInput';
import type { AskRequest } from '../../src/ask/decode';

/** The single Ask surface: no tabs, no WebView, no links out to desktop pages. */
export default function Ask() {
  const theme = useTheme();
  const { user } = useAuth();
  const homes = useHomes();
  const accountId = user?.id ?? null;
  const conversation = useConversation(homes.selected?.id ?? null, accountId);
  const recovery = useRecoveryNotices(accountId, homes.selected?.id ?? null);
  const online = useOnline();
  const destination = useDestination({
    ready: homes.status === 'ready' && online, homes: homes.homes, selected: homes.selected, select: homes.select, refresh: homes.refresh,
    openSession: conversation.openSession, askFresh: conversation.askFresh,
  });
  const voice = useVoiceInput(conversation.draft, conversation.setDraft, `${homes.selected?.id ?? ''}:${conversation.sessionId}`);
  // Another screen on top of this one keeps it mounted.
  const stopListening = voice.cancel;
  useFocusEffect(useCallback(() => stopListening, [stopListening]));
  // Every question from this screen: none is sent, or kept to be sent later, without a connection.
  const send = async (request: string | AskRequest) => { voice.cancel(); return online ? conversation.send(request) : false; };
  const [drawer, setDrawer] = useState(false);
  // undefined: closed; null: open with no preset kind.
  const [intake, setIntake] = useState<IntakeKind | null | undefined>(undefined);
  // The kept file a recovery notice reopens, and the operation that notice is about.
  const [resume, setResume] = useState<{ recordId: string; operationId: string } | null>(null);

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
  if (!homes.homes.length || homes.needsChoice || !homes.selected) return <Redirect href="/homes" />;

  const home = homes.selected;
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || '?';

  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]} edges={['top', 'left', 'right', 'bottom']}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.header, { borderColor: theme.border }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Conversation history" onPress={() => setDrawer(true)} style={styles.headerButton}>
            <Text style={[styles.headerIcon, { color: theme.text }]}>☰</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={'Home: ' + homeLabel(home) + '. Change home'}
            onPress={() => router.push('/homes')} style={styles.homeButton}>
            <Text numberOfLines={1} style={[styles.homeText, { color: theme.text }]}>{homeLabel(home)} ▾</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Account and settings" onPress={() => router.push('/settings')}
            style={[styles.avatar, { backgroundColor: theme.brand }]}>
            <Text style={[styles.avatarText, { color: theme.brandText }]}>{initials}</Text>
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
        <View style={styles.fill}>
          <UploadHomeContext.Provider value={home.id}>
          <ReadInPlaceContext.Provider value={conversation.readInPlace}>
          <IntakeContext.Provider value={kind => setIntake(kind ?? null)}>
          <Thread
            turns={conversation.turns}
            header={conversation.turns.length ? null : (
              <FrontPorch firstName={user?.firstName ?? 'there'} propertyId={home.id} homeName={homeLabel(home)} onPrompt={m => void send(m)} />
            )}
            homes={homes.homes.map(h => ({ id: h.id, label: homeLabel(h) }))}
            onAsk={request => void send(request)}
            onCheckAgain={turn => void conversation.checkAgain(turn)}
            onRetry={q => void send(q)}
            onAct={(turnId, executionId, action, body) => void conversation.act(turnId, executionId, action, body)}
            onCheckAgainAction={(turnId, resend) => void conversation.checkAgainAction(turnId, resend)}
            held={recovery.held}
            focusId={destination.focus}
          />
          </IntakeContext.Provider>
          </ReadInPlaceContext.Provider>
          </UploadHomeContext.Provider>
        </View>
        <Composer
          draft={conversation.draft}
          onDraft={text => { voice.cancel(); conversation.setDraft(text); }}
          voice={voice}
          disabled={!online}
          onSend={() => void send(conversation.draft)}
          onAttach={file => void conversation.attach(file)}
          onAddToHome={() => setIntake(null)}
          uploading={conversation.uploading}
          attached={conversation.attached}
          onDetach={id => void conversation.detach(id)}
          uploadError={conversation.uploadError}
          uploadState={conversation.uploadState}
          uploadHeld={recovery.held.has('attachment:' + conversation.sessionId)}
          onCheckUpload={() => void conversation.checkUpload()}
          onRetryUpload={() => void conversation.retryUpload()}
        />
      </KeyboardAvoidingView>
      <IntakeSheet
        open={intake !== undefined}
        propertyId={home.id}
        presetKind={intake ?? undefined}
        onClose={() => { setIntake(undefined); setResume(null); }}
        accountId={accountId}
        resumeRecordId={resume?.recordId ?? null}
        onResumed={() => { if (resume) void recovery.dismiss(resume.operationId); }}
        held={recovery.held}
        onAsk={question => void send(question)}
      />
      <SessionDrawer
        visible={drawer}
        propertyId={home.id}
        activeSessionId={conversation.sessionId}
        onClose={() => setDrawer(false)}
        onOpen={id => void conversation.openSession(id)}
        onNew={conversation.newConversation}
        onActiveRemoved={conversation.newConversation}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  headerButton: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  headerIcon: { fontSize: 22 },
  homeButton: { flex: 1, minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 6 },
  homeText: { fontSize: 17, fontWeight: '700' },
  avatar: { width: 36, height: 36, borderRadius: 18, margin: 4, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, fontWeight: '700' },
});
