import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { LabelReading } from '../api/endpoints';
import { UploadForm } from '../api/multipart';
import { failureMessage } from '../intake/intakeFlow';
import { appendFile } from '../media/formFile';
import { nativeMedia } from '../media/nativeMedia';
import { useFilePick } from '../media/PageReview';
import type { PickSource } from '../media/pick';
import { prepareUpload, UploadRejected, type PickedFile } from '../media/prepareUpload';
import { api } from '../services';
import { haptics } from '../ui/haptics';
import { Icon, IconTile } from '../ui/Icon';
import type { Theme } from '../ui/theme';
import { Btn } from './Interactions';
import { useUploadHome } from './UploadHome';

/** What a label can say about an item, by the name of its field in the item's own forms. */
export const LABEL_KEYS = ['brand', 'model', 'serialNo'] as const;
type LabelKey = (typeof LABEL_KEYS)[number];
const NAMES: Record<LabelKey, string> = { brand: 'brand', model: 'model', serialNo: 'serial number' };
const isKey = (key: string): key is LabelKey => (LABEL_KEYS as readonly string[]).includes(key);

/** Only the forms of an item that is already recorded; one being added has its own scan. */
export const fillsFromLabel = (captureKey: string, fields: Array<{ key: string }>) => captureKey === 'INVENTORY_ITEM_COMPLETE_DETAILS' && fields.some(f => isKey(f.key));

export interface Filled { /** Went into an empty field. */ filled: Partial<Record<LabelKey, string>>; /** Says something else than the form: the person decides. */ differs: LabelKey[]; same: LabelKey[]; /** On the label, but not asked for by this form. */ also: LabelKey[] }

const alike = (a: string, b: string) => a.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase() === b.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase();

/** Where each part of a reading goes. What someone typed or recorded is never replaced without their say. */
export function placeReading(reading: LabelReading, values: Record<string, unknown>, fields: Array<{ key: string }>): Filled {
  const out: Filled = { filled: {}, differs: [], same: [], also: [] };
  for (const key of LABEL_KEYS) {
    const read = reading[key]?.trim();
    if (!read) continue;
    const now = typeof values[key] === 'string' ? (values[key] as string).trim() : '';
    if (!fields.some(f => f.key === key)) out.also.push(key);
    else if (!now) out.filled[key] = read;
    else if (alike(now, read)) out.same.push(key);
    else out.differs.push(key);
  }
  return out;
}

const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const say = (keys: LabelKey[]) => list(keys.map(k => NAMES[k]));

/** Reads a photo of the item's label into its form. The photo is not kept, and nothing is saved until the review is confirmed. */
export function LabelFill({ fields, values, onFill, disabled, theme }: {
  fields: Array<{ key: string }>; values: Record<string, unknown>; onFill(values: Record<string, string>): void; disabled?: boolean; theme: Theme;
}) {
  const propertyId = useUploadHome();
  const [menu, setMenu] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<{ text: string; settings?: boolean } | null>(null);
  const [result, setResult] = useState<{ read: LabelReading; placed: Filled } | null>(null);
  const alive = useRef(true);
  const running = useRef(false);
  // What is typed while the photo is read counts too.
  const latest = useRef(values);
  latest.current = values;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const files = useFilePick({ purpose: 'read', onFile: file => void read(file), onProblem: p => setError({ text: p.problem ?? 'That photo couldn’t be used.', settings: p.settings }) });
  if (!propertyId) return null;

  const read = async (file: PickedFile) => {
    if (running.current) return;
    running.current = true;
    setReading(true); setError(null); setResult(null);
    let ready: Awaited<ReturnType<typeof prepareUpload>> | null = null;
    try {
      ready = await prepareUpload(file, nativeMedia);
      const form = new UploadForm();
      appendFile(form, ready);
      const said = await api.intake.readLabel(propertyId, form);
      if (!alive.current) return;
      const placed = placeReading(said, latest.current, fields);
      setResult({ read: said, placed });
      if (Object.keys(placed.filled).length) { onFill(placed.filled as Record<string, string>); haptics.done(); } else haptics.tap();
    } catch (caught) {
      if (!alive.current) return;
      setError({ text: caught instanceof UploadRejected ? caught.message : failureMessage(caught, 'The label could not be read just now. Try again, or type the details.') });
      haptics.failed();
    } finally {
      running.current = false;
      if (ready?.temporary) await nativeMedia.remove(ready.uri).catch(() => undefined);
      if (alive.current) setReading(false);
    }
  };
  const choose = (source: PickSource) => { setMenu(false); setError(null); void files.choose(source); };
  const use = (key: LabelKey) => {
    if (!result) return;
    onFill({ [key]: result.read[key]!.trim() });
    setResult({ ...result, placed: { ...result.placed, differs: result.placed.differs.filter(k => k !== key), filled: { ...result.placed.filled, [key]: result.read[key]!.trim() } } });
  };
  const filled = LABEL_KEYS.filter(k => result?.placed.filled[k]);
  const lines = result ? [
    filled.length ? `Filled in the ${say(filled)}. Check ${filled.length > 1 ? 'them' : 'it'} against the label.` : null,
    result.placed.same.length ? `The ${say(result.placed.same)} already ${result.placed.same.length > 1 ? 'match' : 'matches'} the label.` : null,
    result.placed.also.length ? `The label also says ${list(result.placed.also.map(k => `${NAMES[k]} ${result.read[k]!.trim()}`))}.` : null,
    !LABEL_KEYS.some(k => result.read[k]?.trim()) ? 'No brand, model or serial number could be read. Try a closer photo without glare, or type the details.' : null,
  ].filter((l): l is string => !!l) : [];
  return (
    <View style={styles.gap}>
      {files.review}
      {reading ? (
        <View accessibilityLiveRegion="polite" style={styles.row}>
          <ActivityIndicator color={theme.brand} />
          <Text style={[styles.note, styles.fill, { color: theme.text }]}>Reading the label. This can take a minute; you can keep typing.</Text>
        </View>
      ) : (
        <Pressable accessibilityRole="button" accessibilityLabel={result || error ? 'Scan the label again' : 'Scan the label to fill this in'}
          accessibilityHint="Reads the brand, model and serial number from a photo." accessibilityState={{ expanded: menu, disabled: !!disabled }}
          disabled={disabled} onPress={() => setMenu(m => !m)}
          style={({ pressed }) => [styles.banner, { backgroundColor: theme.surface, borderColor: theme.border, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 }]}>
          <IconTile name="camera" size={38} />
          <View style={styles.fill}>
            <Text style={[styles.bannerTitle, { color: theme.text }]}>{result || error ? 'Scan the label again' : 'Scan the label to fill this in'}</Text>
            <Text style={[styles.bannerSub, { color: theme.muted }]}>Reads brand, model &amp; serial · photo isn’t kept</Text>
          </View>
          <Icon name={menu ? 'up' : 'down'} size={18} color={theme.muted} />
        </Pressable>
      )}
      {menu && !reading ? (
        <View style={styles.row}>
          <Btn theme={theme} label="Take a photo" disabled={disabled} onPress={() => choose('camera')} />
          <Btn theme={theme} label="Choose a photo" disabled={disabled} onPress={() => choose('library')} />
        </View>
      ) : null}
      {lines.map(line => <Text key={line} accessibilityLiveRegion="polite" style={[styles.note, { color: theme.text }]}>{line}</Text>)}
      {result?.placed.differs.map(key => (
        <View key={key} style={styles.gap}>
          <Text style={[styles.note, { color: theme.text }]}>The label says {NAMES[key]} {result.read[key]!.trim()}, which is different from what is here.</Text>
          <Btn theme={theme} label={`Use the label’s ${NAMES[key]}`} disabled={disabled} onPress={() => use(key)} />
        </View>
      ))}
      {error ? <Text accessibilityRole="alert" style={[styles.note, { color: theme.critical }]}>{error.text}</Text> : null}
      {error?.settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  fill: { flex: 1 },
  note: { fontSize: 14, lineHeight: 20 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1 },
  bannerTitle: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  bannerSub: { fontSize: 13, lineHeight: 18 },
});
