import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFilePick } from '../media/PageReview';
import type { Picked, PickSource } from '../media/pick';
import { SOURCES } from '../media/sources';
import type { PickedFile } from '../media/prepareUpload';
import { Glass } from '../ui/Glass';
import { Icon, IconTile } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { Row } from '../ui/List';
import { Sheet, useSheet } from '../ui/Sheet';
import { HEADING, TOUCH, useTheme } from '../ui/theme';
import { Btn } from './Interactions';
import type { UploadState } from './useConversation';

interface Props {
  draft: string;
  onDraft(text: string): void;
  onSend(): void;
  /** Left out when there is no home a file could be about. */
  onAttach?(file: PickedFile): void;
  placeholder?: string;
  /** The home a kept file goes to. */
  homeName?: string;
  /** Keeps a file in the home's records (the file intake), instead of using it only in this conversation. */
  onAddToHome?(): void;
  /** The homes someone might buy. */
  onConsidered?(): void;
  /** True while the active property is being purchased (pre-closing). */
  buying?: boolean;
  /** Scans several appliance labels in a row; `labelsWaiting` are photographed and not yet added. */
  onScanLabels?(): void;
  labelsWaiting?: number;
  uploading: boolean;
  /** No connection: writing is still possible, sending and sharing are not. */
  disabled?: boolean;
  attached: Array<{ id: string; name: string }>;
  onDetach(id: string): void;
  /** The purchase task just opened: a question about "it" is about this one. */
  about?: string | null;
  onAboutClosed?(): void;
  uploadError: string | null;
  onCloseUploadError?(): void;
  /** Set while the last upload's outcome is not known. No other file can be attached until it is settled. */
  uploadState?: UploadState;
  /** An earlier file shared with this conversation has no known outcome yet. */
  uploadHeld?: boolean;
  onCheckUpload?(): void;
  /** Sends the same file again under the same operation (only offered once a lookup could not settle it). */
  onRetryUpload?(): void;
  /** Speech into the message box; the person still presses Send. */
  voice?: { listening: boolean; problem: { message: string; settings?: boolean } | null; start(): Promise<void>; stop(): void };
}

export function Composer({ about, onAboutClosed, draft, onDraft, onSend, onAttach, placeholder = 'Ask about your home', homeName, onAddToHome, onConsidered, buying = false, onScanLabels, labelsWaiting = 0, onDetach, uploading, disabled, attached, uploadError, onCloseUploadError, uploadState = null, uploadHeld = false, onCheckUpload, onRetryUpload, voice }: Props) {
  const theme = useTheme();
  const sheet = useSheet();
  const [picked, setPicked] = useState<(Picked & { source: PickSource }) | null>(null);
  const [closedVoice, setClosedVoice] = useState<object | null>(null);
  // Sharing another file waits; keeping one in the home's records is a separate upload and stays available.
  const attachBlocked = !!uploadState || uploadHeld;
  const attachDisabled = uploading || !!disabled || (attachBlocked && !onAddToHome);
  // iOS keeps a multi-line box at its old height after its text is cleared from outside (sent, or a new conversation), so that gets a new box.
  // Text the person deletes themselves keeps the box, and the keyboard with it.
  const [box, setBox] = useState({ key: 0, filled: !!draft });
  if (box.filled !== !!draft) setBox(b => ({ key: draft ? b.key : b.key + 1, filled: !!draft }));
  const canSend = !!draft.trim() && !disabled && !uploading;

  const files = useFilePick({ purpose: 'share', onFile: file => onAttach?.(file), onProblem: (result, source) => setPicked({ ...result, source }) });
  const choose = (source: PickSource) => { setPicked(null); void files.choose(source); };
  const spoken = voice?.problem && voice.problem !== closedVoice ? voice.problem : null;
  const problem = picked?.problem ? { message: picked.problem, settings: picked.settings } : spoken;
  // The other ways to share a file, when the one that was tried did not open.
  const instead = picked && !attachBlocked && !attachDisabled ? SOURCES.filter(s => s.source !== picked.source && s.source !== 'camera') : [];

  return (
    <View style={styles.wrap}>
      {about ? (
        <View style={styles.chips} accessibilityLiveRegion="polite">
          <View style={[styles.chip, { backgroundColor: theme.tint }]}>
            <Text numberOfLines={1} style={[styles.chipText, { color: theme.text }]}>About: {about}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Stop asking about ${about}`} hitSlop={8} onPress={onAboutClosed} style={styles.chipRemove}>
              <Icon name="close" size={16} />
            </Pressable>
          </View>
        </View>
      ) : null}
      {attached.length ? (
        <View style={styles.chips} accessibilityLiveRegion="polite">
          <Text style={[styles.small, { color: theme.muted }]}>Used for this conversation:</Text>
          {attached.length === 1 && /\.jpe?g$/i.test(attached[0].name) && !draft && !attachBlocked && !uploading ? (
            <Btn theme={theme} label="Check photo for issues" hint="Puts a question in the message box for you to review" disabled={disabled}
              onPress={() => onDraft('What is visible in this photo?')} />
          ) : null}
          {attached.map(file => (
            <View key={file.id} style={[styles.chip, { backgroundColor: theme.tint }]}>
              <Text numberOfLines={1} style={[styles.chipText, { color: theme.text }]}>{file.name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} hitSlop={8}
                onPress={() => onDetach(file.id)} style={styles.chipRemove}>
                <Icon name="close" size={16} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {problem ? (
        <Notice text={problem.message} onClose={() => { if (picked) setPicked(null); else setClosedVoice(spoken); }}>
          {problem.settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
          {instead.map(({ source, label }) => <Btn key={source} theme={theme} label={label} onPress={() => choose(source)} />)}
        </Notice>
      ) : null}
      {uploadError ? <Notice text={uploadError} onClose={onCloseUploadError} /> : null}
      {uploadState && !uploading ? (
        <Notice text={uploadState === 'unresolved'
          ? 'We couldn’t confirm whether your file was shared. Check again, or try again: trying again reuses the same upload, so it can’t be added twice.'
          : 'We lost the connection before hearing back about your file. Checking won’t upload it twice.'}>
          <Btn theme={theme} label="Check again" disabled={disabled} onPress={() => onCheckUpload?.()} />
          {uploadState === 'unresolved' ? <Btn theme={theme} label="Try again" hint="Sends the same file again; it can’t be added twice" disabled={disabled} onPress={() => onRetryUpload?.()} /> : null}
        </Notice>
      ) : null}
      {uploadHeld && !uploadState ? (
        <Notice text="A file you shared earlier hasn’t been confirmed yet. You can share another once that’s settled." />
      ) : null}
      {files.review}
      <Sheet sheet={sheet} label="Add a photo or file">
        <View>
          <Text accessibilityRole="header" style={[styles.sheetTitle, { color: theme.text }]}>Ask about a file</Text>
          {attachBlocked ? null : <Text style={[styles.small, { color: theme.muted }]}>For this conversation. It isn’t kept in your home records unless you save it.</Text>}
        </View>
        {attachBlocked ? null : (
          <View style={styles.sources}>
            {SOURCES.map(({ source, icon, name, label }) => (
              <Pressable key={source} accessibilityRole="button" accessibilityLabel={label} onPress={() => sheet.close(() => choose(source))}
                style={({ pressed }) => [styles.source, { backgroundColor: theme.subtle, opacity: pressed ? 0.7 : 1 }]}>
                <IconTile name={icon} />
                <Text style={[styles.sourceText, { color: theme.text }]}>{name}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {onAddToHome ? <Row icon={buying ? 'document' : 'box'} label={buying ? 'Add a purchase document' : 'Add a file to my home records'} detail={buying ? 'Contracts, disclosures, inspection reports' : `Keeps a warranty, receipt or label with ${homeName ?? 'your home'}`} onPress={() => sheet.close(onAddToHome)} /> : null}
        {!buying && onScanLabels ? <Row icon="camera" label="Scan appliance labels" detail={labelsWaiting ? `${labelsWaiting} waiting for you to check` : 'Keeps each photo in your home records. You check the details before an item is added.'} onPress={() => sheet.close(onScanLabels)} /> : null}
        {onConsidered ? <Row icon="compare" label="Homes I’m considering" detail="Add and compare homes you might buy" onPress={() => sheet.close(onConsidered)} /> : null}
      </Sheet>
      <Glass style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={onAttach ? 'Attach a photo or PDF' : 'Homes I’m considering'}
          accessibilityState={{ busy: uploading, disabled: !!onAttach && attachDisabled }}
          disabled={!!onAttach && attachDisabled}
          onPress={onAttach ? sheet.open : onConsidered}
          style={[styles.icon, { opacity: onAttach && attachDisabled && !uploading ? 0.5 : 1 }]}
        >
          {uploading ? <ActivityIndicator color={theme.text} /> : <Icon name={onAttach ? 'plus' : 'compare'} color={theme.muted} />}
        </Pressable>
        <TextInput
          key={box.key}
          accessibilityLabel="Ask Cozy a question"
          placeholder={voice?.listening ? 'Listening…' : placeholder}
          placeholderTextColor={theme.muted}
          value={draft}
          onChangeText={text => { setBox(b => (b.filled === !!text ? b : { ...b, filled: !!text })); onDraft(text); }}
          multiline
          maxLength={4000}
          style={[styles.input, { color: theme.text }]}
        />
        {voice ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voice.listening ? 'Stop listening' : 'Ask by voice'}
            accessibilityHint={voice.listening ? undefined : 'Writes what you say in the message box. Nothing is sent until you press Send.'}
            accessibilityState={{ selected: voice.listening }}
            onPress={() => { setPicked(null); setClosedVoice(null); if (voice.listening) voice.stop(); else void voice.start(); }}
            style={styles.icon}
          >
            <Icon name={voice.listening ? 'stop' : 'mic'} color={voice.listening ? theme.critical : theme.muted} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={onSend}
          style={[styles.send, { backgroundColor: theme.brand, opacity: canSend ? 1 : 0.4 }]}
        >
          <Icon name="send" color={theme.brandText} strokeWidth={2.4} />
        </Pressable>
      </Glass>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 14, gap: 8, width: '100%', maxWidth: 720, alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, borderRadius: 30, padding: 7 },
  icon: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: TOUCH, maxHeight: 140, paddingHorizontal: 4, paddingTop: 12, paddingBottom: 11, fontSize: 16 },
  send: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 14, lineHeight: 19 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', borderRadius: 18, paddingLeft: 12, maxWidth: '100%' },
  chipText: { fontSize: 14, flexShrink: 1 },
  chipRemove: { width: TOUCH, height: 36, alignItems: 'center', justifyContent: 'center' },
  sheetTitle: { ...HEADING, fontSize: 20, lineHeight: 27 },
  sources: { flexDirection: 'row', gap: 10 },
  source: { flex: 1, alignItems: 'center', gap: 8, borderRadius: 20, paddingVertical: 18, paddingHorizontal: 6 },
  sourceText: { fontSize: 15, fontWeight: '500' },
});
