import { Bone, Skeleton } from '../ui/Skeleton';
import { fileWords } from '../ask/rowText';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../services';
import { Icon } from '../ui/Icon';
import { HEADING, TOUCH, useTheme, type Theme } from '../ui/theme';
import {
  fieldLabel, fileOf, formatBytes, formatDay, loadDocument, openDocumentFile, openExport, opensInApp, readyExports, shareLink, shareLinkOf, sharedExports, viewDocumentFile,
  type DetailOutcome, type DocumentRef, type Preview,
} from './documents';
import { FilePreview } from './FilePreview';
import { nativeMedia } from '../media/nativeMedia';
import type { DecodedAnswer } from '../ask/decode';

const documentApi = () => ({ get: api.homeRecords.get, registerDownload: api.homeRecords.registerDownload, legacy: api.documents.legacy });

function Btn({ label, onPress, disabled, primary, hint, theme }: { label: string; onPress(): void; disabled?: boolean; primary?: boolean; hint?: string; theme: Theme }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ disabled: !!disabled }}
      disabled={disabled} onPress={onPress}
      style={[styles.button, { backgroundColor: primary ? theme.brand : theme.tint, opacity: disabled ? 0.55 : 1 }]}>
      <Text style={[styles.buttonText, { color: primary ? theme.brandText : theme.onTint }]}>{label}</Text>
    </Pressable>
  );
}

function Fact({ label, value, theme }: { label: string; value: string; theme: Theme }) {
  return (
    <View style={styles.fact}>
      <Text style={[styles.small, { color: theme.muted }]}>{label}</Text>
      <Text style={[styles.small, styles.bold, { color: theme.text }]}>{value}</Text>
    </View>
  );
}

/**
 * The read-only detail of one document row, read fresh through its canonical route (web PropertyRecordAskDetail /
 * DocumentDetail), with "Open the file", shown in the app when it can be; versions and review stay with Home Records.
 */
export function DocumentDetailCard({ propertyId, doc, onClose }: { propertyId: string; doc: DocumentRef; onClose(): void }) {
  const theme = useTheme();
  const [outcome, setOutcome] = useState<DetailOutcome | null>(null);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  /** The app could not fetch the file: try again, or let another app open it. */
  const [stuck, setStuck] = useState(false);
  const running = useRef(false);
  const closePreview = () => { if (preview) void nativeMedia.remove(preview.uri); setPreview(null); };
  useEffect(() => {
    let active = true;
    setOutcome(null);
    void loadDocument(documentApi(), propertyId, doc).then(result => { if (active) setOutcome(result); });
    return () => { active = false; };
  }, [propertyId, doc.kind, doc.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (outside = false, again = false) => {
    if (running.current || outcome?.kind !== 'loaded') return;
    running.current = true;
    setOpening(true); setProblem(null);
    try {
      // The link to the file is short-lived, so another try starts from a fresh one.
      const fresh = again ? await loadDocument(documentApi(), propertyId, doc) : outcome;
      if (fresh.kind !== 'loaded') { if (fresh.kind !== 'failed') { setStuck(false); setOutcome(fresh); } return; }
      if (again) setOutcome(fresh);
      const opened = await (outside ? openDocumentFile : viewDocumentFile)(documentApi(), propertyId, fresh.detail);
      setStuck(opened === 'UNREACHED');
      if (opened === 'UNREACHED') return;
      if (opened && typeof opened !== 'string') setPreview(opened); else setProblem(opened);
    } finally {
      running.current = false;
      setOpening(false);
    }
  };

  const detail = outcome?.kind === 'loaded' ? outcome.detail : null;
  const title = detail ? (detail.kind === 'record' ? detail.record.title : detail.document.name) : doc.title;
  const file = detail ? fileOf(detail) : null;
  return (
    <View style={[styles.card, { borderColor: theme.border, backgroundColor: theme.subtle }]} accessibilityLiveRegion="polite">
      <View style={styles.head}>
        <View style={styles.fill}>
          <Text style={[styles.eyebrow, { color: theme.brand }]}>{doc.kind === 'record' ? 'Home record' : 'Document'}</Text>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{fileWords(title)}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Close details for ${doc.title}`} onPress={onClose} style={styles.close}>
          <Icon name="close" color={theme.text} />
        </Pressable>
      </View>
      {!outcome ? <Skeleton label="Loading the current record"><Bone width="58%" /><Bone width="82%" /><Bone width="46%" /></Skeleton> : null}
      {outcome?.kind === 'gone' ? (
        <Text accessibilityRole="alert" style={[styles.small, { color: theme.caution }]}>
          {doc.kind === 'record' ? 'This record was removed, or is no longer visible to you, after this answer was made.' : 'This document was removed after this answer was made.'}
        </Text>
      ) : null}
      {outcome?.kind === 'access-lost' ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.caution }]}>This home is no longer available to you.</Text> : null}
      {outcome?.kind === 'failed' ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.caution }]}>The current record could not be loaded. Ask again to check.</Text> : null}
      {detail?.kind === 'record' ? (
        <>
          {detail.record.description ? <Text style={[styles.small, { color: theme.text }]}>{detail.record.description}</Text> : null}
          <View style={styles.facts}>
            <Fact theme={theme} label="Type" value={fieldLabel(detail.record.recordType)} />
            {detail.record.needsReview ? <Fact theme={theme} label="Review" value="Extracted details await review" /> : null}
            {/* Only what the record says: a line that something was not recorded tells nobody anything. */}
            {detail.record.effectiveFrom ? <Fact theme={theme} label="In effect from" value={formatDay(detail.record.effectiveFrom)} /> : null}
            {detail.record.effectiveTo ? <Fact theme={theme} label={detail.record.expiryStatus === 'EXPIRED' ? 'Expired' : 'Expires'} value={formatDay(detail.record.effectiveTo)} /> : null}
            <Fact theme={theme} label="Added" value={formatDay(detail.record.createdAt)} />
            {detail.record.sensitivity && detail.record.sensitivity !== 'STANDARD' ? <Fact theme={theme} label="Sensitivity" value={fieldLabel(detail.record.sensitivity)} /> : null}
            {(detail.record._count?.versions ?? 1) > 1 ? <Fact theme={theme} label="Versions" value={String(detail.record._count!.versions)} /> : null}
            {detail.record.currentVersion ? <Fact theme={theme} label="File" value={`${detail.record.currentVersion.originalFileName} · ${formatBytes(detail.record.currentVersion.fileSizeBytes)}`} /> : null}
          </View>
        </>
      ) : null}
      {detail?.kind === 'legacy' ? (
        <>
          {detail.document.description ? <Text style={[styles.small, { color: theme.text }]}>{detail.document.description}</Text> : null}
          <View style={styles.facts}>
            <Fact theme={theme} label="Type" value={fieldLabel(detail.document.type)} />
            <Fact theme={theme} label="Verification" value={fieldLabel(detail.document.verificationStatus)} />
            {detail.document.verifiedAt ? <Fact theme={theme} label="Verified" value={formatDay(detail.document.verifiedAt)} /> : null}
            <Fact theme={theme} label="File" value={[detail.document.mimeType, formatBytes(detail.document.fileSize)].filter(Boolean).join(' · ')} />
            <Fact theme={theme} label="Uploaded" value={formatDay(detail.document.createdAt)} />
          </View>
        </>
      ) : null}
      {file && 'reason' in file ? <Text style={[styles.small, { color: theme.muted }]}>{file.reason}</Text> : null}
      {file && 'url' in file && stuck ? (
        <>
          <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>We couldn’t load this file. Check your connection and try again, or open it outside the app.</Text>
          <Btn theme={theme} primary label={opening ? 'Opening…' : 'Try again'} disabled={opening} hint="Shows the document" onPress={() => void open(false, true)} />
          <Btn theme={theme} label="Open outside the app" disabled={opening} hint="Leaves this app" onPress={() => void open(true, true)} />
        </>
      ) : file && 'url' in file && detail ? (
        <Btn theme={theme} primary label={opening ? 'Opening…' : opensInApp(detail) ? 'Open the file' : 'Open outside the app'} disabled={opening} hint={opensInApp(detail) ? 'Shows the document' : 'Leaves this app'} onPress={() => void open()} />
      ) : null}
      {problem ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{problem}</Text> : null}
      {preview ? <FilePreview file={preview} onClose={closePreview} onOutside={() => { closePreview(); void open(true); }} /> : null}
    </View>
  );
}

/**
 * Ready exports the answer lists, downloaded with the person's own session when they choose it, and the share link of a
 * shared home report, read fresh and handed to the share sheet. Neither link is kept in the answer.
 */
export function ExportDownloads({ answer }: { answer: DecodedAnswer }) {
  const theme = useTheme();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const running = useRef(false);
  const ready = readyExports(answer);
  const shared = sharedExports(answer);
  const propertyId = answer.property?.id;
  if (!propertyId || (!ready.length && !shared.length)) return null;

  const run = async (key: string, work: () => Promise<string | null>) => {
    if (running.current) return;
    running.current = true;
    setBusy(key); setProblem(null);
    try {
      setProblem(await work());
    } finally {
      running.current = false;
      setBusy(null);
    }
  };
  return (
    <View style={styles.strip}>
      {ready.map((entry, index) => (
        <Btn key={`d-${entry.id}`} theme={theme} primary disabled={busy !== null} hint={`Downloads ${entry.title}`}
          label={busy === `d-${entry.id}` ? 'Preparing the download…' : index === 0 ? (entry.kind === 'REPORT' ? 'Download the PDF' : 'Download') : `Download · ${entry.title}`}
          onPress={() => void run(`d-${entry.id}`, () => openExport(api.documents, propertyId, entry))} />
      ))}
      {shared.map(entry => (
        <Btn key={`s-${entry.id}`} theme={theme} disabled={busy !== null} label="Share the link" hint={`Anyone with the link can open the redacted copy of ${entry.title} until it expires`}
          onPress={() => void run(`s-${entry.id}`, async () => {
            const link = await shareLinkOf(api.documents, propertyId, entry.id);
            if ('problem' in link) return link.problem;
            await shareLink(link.url);
            return null;
          })} />
      ))}
      {problem ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{problem}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { borderWidth: 1, borderRadius: 22, padding: 16, gap: 8, marginTop: 6 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  close: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontSize: 12, fontWeight: '700' },
  title: { ...HEADING, fontSize: 17, lineHeight: 23 },
  small: { fontSize: 14, lineHeight: 20 },
  bold: { fontWeight: '600' },
  facts: { gap: 6 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
});
