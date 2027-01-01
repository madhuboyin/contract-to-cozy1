import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';
import { UploadForm } from '../api/multipart';
import { failureMessage } from '../intake/intakeFlow';
import { appendFile } from '../media/formFile';
import { nativeMedia } from '../media/nativeMedia';
import { useFilePick } from '../media/PageReview';
import type { PickSource } from '../media/pick';
import { prepareUpload, UploadRejected, type PickedFile } from '../media/prepareUpload';
import { api } from '../services';
import { haptics } from '../ui/haptics';
import type { Theme } from '../ui/theme';
import { Btn } from './Interactions';

/** The server recognises the attach step by these words (web EVIDENCE_ATTACH_MESSAGE). */
export const EVENT_FILE_MESSAGE = 'Attach evidence to this home timeline entry.';
export const WARRANTY_FILE_MESSAGE = 'Attach this document to this warranty.';

/** A receipt, photo or PDF for one record: a timeline event, or a warranty. The file is sent here; it is attached only once the review that follows is confirmed. */
export function EventFile({ propertyId, onUploaded, disabled, theme, label = 'Add a receipt or photo' }: { label?: string; propertyId: string; onUploaded(documentId: string): void; disabled?: boolean; theme: Theme }) {
  const [menu, setMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ text: string; settings?: boolean } | null>(null);
  const alive = useRef(true);
  const running = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const files = useFilePick({ purpose: 'save', onFile: file => void send(file), onProblem: p => setError({ text: p.problem ?? 'That file couldn’t be used.', settings: p.settings }) });

  const send = async (file: PickedFile) => {
    // One at a time, checked before any await, so a double tap sends one file.
    if (running.current) return;
    running.current = true;
    setSending(true); setError(null);
    let ready: Awaited<ReturnType<typeof prepareUpload>> | null = null;
    try {
      ready = await prepareUpload(file, nativeMedia);
      const form = new UploadForm();
      appendFile(form, ready);
      const id = await api.ask.uploadEventFile(propertyId, form);
      if (alive.current) onUploaded(id);
    } catch (caught) {
      if (!alive.current) return;
      setError({ text: caught instanceof UploadRejected ? caught.message : failureMessage(caught, 'The file could not be uploaded. Nothing was attached. Try again.') });
      haptics.failed();
    } finally {
      running.current = false;
      if (ready?.temporary) await nativeMedia.remove(ready.uri).catch(() => undefined);
      if (alive.current) setSending(false);
    }
  };
  const choose = (source: PickSource) => { setMenu(false); setError(null); void files.choose(source); };
  return (
    <View style={styles.gap}>
      {files.review}
      {sending ? (
        <View accessibilityLiveRegion="polite" style={styles.row}>
          <ActivityIndicator color={theme.brand} />
          <Text style={[styles.note, { color: theme.text }]}>Uploading the file…</Text>
        </View>
      ) : <Btn theme={theme} wide label={label} hint="You review it before it is attached." disabled={disabled} onPress={() => setMenu(m => !m)} />}
      {menu && !sending ? (
        <View style={styles.row}>
          <Btn theme={theme} label="Take a photo" disabled={disabled} onPress={() => choose('camera')} />
          <Btn theme={theme} label="Choose a photo" disabled={disabled} onPress={() => choose('library')} />
          <Btn theme={theme} label="Browse files" disabled={disabled} onPress={() => choose('file')} />
        </View>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{error.text}</Text> : null}
      {error?.settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  note: { fontSize: 14, lineHeight: 20 },
});
