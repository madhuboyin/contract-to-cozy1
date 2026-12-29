import { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { pick, type Picked, type PickSource } from '../media/pick';
import type { PickedFile } from '../media/prepareUpload';
import Svg, { Path, Rect } from 'react-native-svg';
import { TOUCH, useTheme } from '../ui/theme';
import { Btn } from './Interactions';
import type { UploadState } from './useConversation';

interface Props {
  draft: string;
  onDraft(text: string): void;
  onSend(): void;
  onAttach(file: PickedFile): void;
  /** Keeps a file in the home's records (the file intake), instead of using it only in this conversation. */
  onAddToHome?(): void;
  uploading: boolean;
  /** No connection: writing is still possible, sending and sharing are not. */
  disabled?: boolean;
  attached: Array<{ id: string; name: string }>;
  onDetach(id: string): void;
  uploadError: string | null;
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

export function Composer({ draft, onDraft, onSend, onAttach, onAddToHome, onDetach, uploading, disabled, attached, uploadError, uploadState = null, uploadHeld = false, onCheckUpload, onRetryUpload, voice }: Props) {
  const theme = useTheme();
  const [menu, setMenu] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  // Sharing another file waits; keeping one in the home's records is a separate upload and stays available.
  const attachBlocked = !!uploadState || uploadHeld;
  const attachDisabled = uploading || !!disabled || (attachBlocked && !onAddToHome);
  const canSend = !!draft.trim() && !disabled && !uploading;

  const choose = async (source: PickSource) => {
    setMenu(false);
    setPicked(null);
    const result = await pick(source);
    if (result.file) onAttach(result.file);
    else if (result.problem) setPicked(result);
  };
  const problem = picked?.problem ? { message: picked.problem, settings: picked.settings } : voice?.problem ?? null;

  return (
    <View style={[styles.wrap, { borderColor: theme.border, backgroundColor: theme.background }]}>
      {attached.length ? (
        <View style={styles.chips} accessibilityLiveRegion="polite">
          <Text style={[styles.small, { color: theme.muted }]}>Used for this conversation:</Text>
          {attached.map(file => (
            <View key={file.id} style={[styles.chip, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <Text numberOfLines={1} style={[styles.chipText, { color: theme.text }]}>{file.name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} hitSlop={8}
                onPress={() => onDetach(file.id)} style={styles.chipRemove}>
                <Text style={[styles.iconText, { color: theme.text }]}>×</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {problem ? (
        <View style={styles.menu}>
          <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.critical }]}>{problem.message}</Text>
          {problem.settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
        </View>
      ) : null}
      {uploadError ? <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.critical }]}>{uploadError}</Text> : null}
      {uploadState && !uploading ? (
        <View style={styles.menu}>
          <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.text }]}>
            {uploadState === 'unresolved'
              ? 'We couldn’t confirm whether your file was shared. Check again, or try again: trying again reuses the same upload, so it can’t be added twice.'
              : 'We lost the connection before hearing back about your file. Checking won’t upload it twice.'}
          </Text>
          <View style={styles.chips}>
            <Btn theme={theme} label="Check again" disabled={disabled} onPress={() => onCheckUpload?.()} />
            {uploadState === 'unresolved' ? <Btn theme={theme} label="Try again" hint="Sends the same file again; it can’t be added twice" disabled={disabled} onPress={() => onRetryUpload?.()} /> : null}
          </View>
        </View>
      ) : null}
      {uploadHeld && !uploadState ? (
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.text }]}>
          A file you shared earlier hasn’t been confirmed yet. You can share another once that’s settled.
        </Text>
      ) : null}
      {menu && !attachDisabled ? (
        <View style={styles.menu}>
          {[
            ...(attachBlocked ? [] : [
              ['Take a photo', () => choose('camera')],
              ['Choose a photo', () => choose('library')],
              ['Choose a PDF', () => choose('pdf')],
            ]),
            ...(onAddToHome ? [['Add a file to my home records', () => { setMenu(false); onAddToHome(); }]] : []),
          ].map(([label, handler]) => (
            <Pressable key={label as string} accessibilityRole="button" onPress={handler as () => void}
              style={[styles.menuItem, { borderColor: theme.control, backgroundColor: theme.surface }]}>
              <Text style={[styles.menuText, { color: theme.text }]}>{label as string}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={menu ? 'Close attachment options' : 'Attach a photo or PDF'}
          accessibilityState={{ expanded: menu && !attachDisabled, busy: uploading, disabled: attachDisabled }}
          disabled={attachDisabled}
          onPress={() => setMenu(open => !open)}
          style={[styles.icon, { borderColor: theme.control, opacity: attachDisabled && !uploading ? 0.5 : 1 }]}
        >
          {uploading ? <ActivityIndicator color={theme.text} /> : <Text style={[styles.iconText, { color: theme.text }]}>{menu ? '×' : '+'}</Text>}
        </Pressable>
        <TextInput
          accessibilityLabel="Ask Cozy a question"
          placeholder={voice?.listening ? 'Listening…' : 'Ask about your home'}
          placeholderTextColor={theme.muted}
          value={draft}
          onChangeText={onDraft}
          multiline
          maxLength={4000}
          style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]}
        />
        {voice ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voice.listening ? 'Stop listening' : 'Ask by voice'}
            accessibilityHint={voice.listening ? undefined : 'Writes what you say in the message box. Nothing is sent until you press Send.'}
            accessibilityState={{ selected: voice.listening }}
            onPress={() => { setPicked(null); if (voice.listening) voice.stop(); else void voice.start(); }}
            style={[styles.icon, { borderColor: voice.listening ? theme.critical : theme.control }]}
          >
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke={voice.listening ? theme.critical : theme.text} strokeWidth={2} strokeLinecap="round">
              {voice.listening ? <Rect x={7} y={7} width={10} height={10} rx={2} /> : (
                <><Rect x={9} y={3} width={6} height={11} rx={3} /><Path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>
              )}
            </Svg>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={onSend}
          style={[styles.send, { backgroundColor: theme.brand, opacity: canSend ? 1 : 0.5 }]}
        >
          <Text style={[styles.sendText, { color: theme.brandText }]}>Send</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderTopWidth: StyleSheet.hairlineWidth, padding: 10, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  icon: { width: TOUCH, height: TOUCH, borderWidth: 1, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  iconText: { fontSize: 24, lineHeight: 26 },
  input: { flex: 1, minHeight: TOUCH, maxHeight: 140, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  send: { minHeight: TOUCH, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center' },
  sendText: { fontSize: 16, fontWeight: '700' },
  small: { fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 16, paddingLeft: 10, maxWidth: '100%' },
  chipText: { fontSize: 14, flexShrink: 1 },
  chipRemove: { width: TOUCH, height: 32, alignItems: 'center', justifyContent: 'center' },
  menu: { gap: 6 },
  menuItem: { minHeight: TOUCH, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, justifyContent: 'center' },
  menuText: { fontSize: 16 },
});
