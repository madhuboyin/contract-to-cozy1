import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, Modal, PanResponder, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Btn } from '../ask/Interactions';
import { RoundButton } from '../ui/controls';
import { haptics } from '../ui/haptics';
import { Icon, type IconName } from '../ui/Icon';
import { useInsets } from '../ui/insets';
import { HEADING, TOUCH, useTheme } from '../ui/theme';
import { nativeMedia } from './nativeMedia';
import { dragged, fileOfPages, filesOfPages, MAX_PAGES, WHOLE, type Frame, type Shot } from './pages';
import { isPhoto, pick, pickFiles, pickPhotos, type Picked, type PickSource } from './pick';
import { UploadRejected, type PickedFile } from './prepareUpload';

interface Page extends Shot { id: number; name: string | null; source: PickSource; /** The page before its last turn or crop, and so on back to the photo. */ before?: Page }

/** iOS drops a screen that is presented while the camera or photo picker is still leaving. */
const PICKER_REST_MS = 450;
const rest = () => new Promise<void>(resolve => { setTimeout(resolve, PICKER_REST_MS); });
const UNREADABLE = 'That photo couldn’t be opened. Try another one.';
const TOO_MANY = (limit: number) => `Only the first ${limit} were added.`;
const NOT_CHANGED = 'That didn’t work, so the photo is as it was. Try again.';

/**
 * Chooses a file to save or share. A PDF goes straight on. Photos are shown first, to turn, crop, retake or add pages to,
 * and nothing leaves the phone until the person says so. Render `review` where the file is chosen.
 */
export function useFilePick({ purpose, single, asPdf, audience, onFile, onFiles, onProblem }: {
  purpose: keyof typeof MAX_PAGES;
  /** Only one photo makes sense here. */
  single?: boolean;
  /** This can only be a PDF, so even one photo becomes one. */
  asPdf?: boolean;
  /** Who will be able to open it, said beside the button that saves it. */
  audience?: string;
  /** Photos may also be separate documents, and several PDFs may be chosen at once. */
  onFiles?(files: PickedFile[]): void;
  onFile(file: PickedFile): void; onProblem(problem: Picked, source: PickSource): void;
}) {
  const limit = single ? 1 : MAX_PAGES[purpose];
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<Page[]>([]);
  const [at, setAt] = useState(0);
  const [apart, setApart] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Picked | null>(null);
  const running = useRef(false);
  const nextId = useRef(0);
  /** Every copy made for this review, removed when it ends. */
  const copies = useRef(new Set<string>());
  const gone = useRef(false);

  const clear = (except: string[] = []) => {
    for (const uri of copies.current) if (!except.includes(uri)) void nativeMedia.remove(uri).catch(() => undefined);
    copies.current.clear();
  };
  useEffect(() => { gone.current = false; return () => { gone.current = true; clear(); }; }, []);

  /** One thing at a time, checked before any await. */
  const once = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    try { await work(); } finally { running.current = false; if (!gone.current) setBusy(null); }
  };
  const ask = async (source: PickSource, room: number): Promise<{ files: PickedFile[]; problem?: Picked }> => {
    if (source === 'library') {
      const { files, problem: failed } = await pickPhotos(room);
      return { files, problem: failed ? { problem: failed } : undefined };
    }
    if (source === 'file') {
      const { files, left, problem: failed } = await pickFiles(room);
      const photos = files.filter(isPhoto);
      for (const file of files) if (!photos.includes(file)) void nativeMedia.remove(file.uri).catch(() => undefined);
      const said = failed ?? (photos.length < files.length ? 'Only photos can be added as pages.' : left ? TOO_MANY(limit) : null);
      return { files: photos, problem: said ? { problem: said } : undefined };
    }
    const picked = await pick(source);
    return { files: picked.file ? [picked.file] : [], problem: picked.problem ? picked : undefined };
  };
  /** The photos as upright copies that can be shown and edited; one that can't be read is left out. */
  const copy = async (files: PickedFile[], source: PickSource) => {
    const made: Page[] = [];
    for (const file of files) {
      try {
        const shot = await nativeMedia.edit(file.uri, {});
        copies.current.add(shot.uri);
        made.push({ ...shot, id: nextId.current++, name: file.name, source });
      } catch { /* Counted by the caller. */ }
      await nativeMedia.remove(file.uri).catch(() => undefined);
    }
    // The screen this belonged to went away meanwhile.
    if (gone.current) clear();
    return made;
  };
  const finish = (except?: string[]) => { clear(except); setOpen(false); setPages([]); setAt(0); setApart(false); setProblem(null); };

  const choose = (source: PickSource) => once(async () => {
    let picked: { files: PickedFile[]; problem?: Picked };
    let note: string | null = null;
    if (source === 'file') {
      const { files, left, problem: failed } = await pickFiles(limit);
      if (gone.current) return;
      if (failed) return onProblem({ problem: failed }, source);
      if (left) note = TOO_MANY(limit);
      const pdfs = files.filter(f => !isPhoto(f));
      // A PDF is already what it will be: nothing to turn, crop or put together.
      if (pdfs.length) {
        if (pdfs.length < files.length) return onProblem({ problem: 'Choose the PDFs and the photos one after the other.' }, source);
        if (pdfs.length > 1 && !onFiles) return onProblem({ problem: 'Choose one PDF at a time here.' }, source);
        if (note) onProblem({ problem: note }, source);
        if (pdfs.length > 1) onFiles!(pdfs); else onFile(pdfs[0]);
        return;
      }
      picked = { files };
    } else picked = await ask(source, limit);
    if (gone.current) return;
    if (picked.problem) return onProblem(picked.problem, source);
    if (!picked.files.length) return;
    setPages([]); setAt(0); setApart(false); setProblem(note ? { problem: note } : null);
    const [made] = await Promise.all([copy(picked.files, source), rest()]);
    if (gone.current) return;
    if (!made.length) return onProblem({ problem: UNREADABLE }, source);
    if (made.length < picked.files.length) setProblem({ problem: 'Some photos couldn’t be opened and were left out.' });
    setPages(made);
    setOpen(true);
  });

  const page = pages[at];
  const add = () => once(async () => {
    setProblem(null);
    const source = page.source;
    const picked = await ask(source, limit - pages.length);
    if (picked.problem) setProblem(picked.problem);
    if (!picked.files.length) return;
    setBusy('Adding…');
    const made = await copy(picked.files, source);
    if (gone.current) return;
    if (made.length < picked.files.length) setProblem({ problem: made.length ? 'Some photos couldn’t be opened and were left out.' : UNREADABLE });
    if (!made.length) return;
    setPages([...pages, ...made]);
    setAt(pages.length);
  });
  const drop = (shot?: Shot) => { if (shot && copies.current.delete(shot.uri)) void nativeMedia.remove(shot.uri).catch(() => undefined); };
  const dropAll = (from?: Page) => { for (let p = from; p; p = p.before) drop(p); };
  const swap = (next: Page) => setPages(list => list.map(p => (p.id === next.id ? next : p)));
  const retake = () => once(async () => {
    setProblem(null);
    const picked = await ask(page.source, 1);
    if (picked.problem) setProblem(picked.problem);
    if (!picked.files.length) return;
    setBusy('Opening…');
    const [made] = await copy(picked.files, page.source);
    if (gone.current) return;
    if (!made) return setProblem({ problem: UNREADABLE });
    dropAll(page);
    swap({ ...made, id: page.id });
  });
  const change = (how: { turn?: boolean; crop?: Frame }) => once(async () => {
    setProblem(null); setBusy('Changing…');
    try {
      const shot = await nativeMedia.edit(page.uri, how);
      copies.current.add(shot.uri);
      if (gone.current) return clear();
      swap({ ...page, ...shot, before: page });
      haptics.choose();
    } catch { if (!gone.current) setProblem({ problem: NOT_CHANGED }); }
  });
  const undo = () => { if (running.current || !page.before) return; drop(page); swap(page.before); };
  const move = (delta: -1 | 1) => {
    const target = at + delta;
    if (running.current || target < 0 || target >= pages.length) return;
    const next = [...pages];
    [next[at], next[target]] = [next[target], next[at]];
    setPages(next);
    setAt(target);
    haptics.choose();
  };
  const remove = () => {
    if (running.current) return;
    dropAll(page);
    setPages(pages.filter(p => p.id !== page.id));
    setAt(Math.max(0, Math.min(at, pages.length - 2)));
  };
  const use = () => once(async () => {
    setProblem(null);
    setBusy(pages.length > 1 && !apart ? 'Putting the pages together…' : 'One moment…');
    try {
      if (apart && onFiles && pages.length > 1) {
        const files = filesOfPages(pages, new Date());
        finish(files.map(f => f.uri));
        onFiles(files);
        return;
      }
      const file = await fileOfPages(pages, pages[0].name, nativeMedia, new Date(), asPdf);
      if (gone.current) { void nativeMedia.remove(file.uri).catch(() => undefined); return; }
      finish([file.uri]);
      onFile(file);
    } catch (error) {
      if (!gone.current) setProblem({ problem: error instanceof UploadRejected ? error.message : 'That didn’t work. Try again.' });
    }
  });

  const review = open && page ? (
    <PageReview {...{ pages, at, busy, problem, limit, purpose, asPdf, audience, apart, onSelect: setAt }} onApart={onFiles ? setApart : undefined}
      onAdd={() => void add()} onRetake={() => void retake()} onTurn={() => void change({ turn: true })} onCrop={frame => void change({ crop: frame })}
      onUndo={undo} onMove={move} onRemove={remove} onUse={() => void use()} onClose={() => { if (!running.current) finish(); }} />
  ) : null;
  return { choose, review };
}

function Tool({ icon, label, name, onPress, disabled }: { icon: IconName; label: string; name: string; onPress(): void; disabled: boolean }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.tool, { opacity: disabled ? 0.45 : pressed ? 0.6 : 1 }]}>
      <Icon name={icon} />
      <Text maxFontSizeMultiplier={1.25} style={[styles.toolText, { color: theme.text }]}>{label}</Text>
    </Pressable>
  );
}

function PageReview({ pages, at, busy, problem, limit, purpose, asPdf, audience, apart, onApart, onSelect, onAdd, onRetake, onTurn, onCrop, onUndo, onMove, onRemove, onUse, onClose }: {
  pages: Page[]; at: number; busy: string | null; problem: Picked | null; limit: number; purpose: keyof typeof MAX_PAGES;
  asPdf?: boolean; audience?: string; /** Each photo is a document of its own. */ apart: boolean; onApart?(apart: boolean): void;
  onSelect(index: number): void; onAdd(): void; onRetake(): void; onTurn(): void; onCrop(frame: Frame): void; onUndo(): void; onMove(delta: -1 | 1): void; onRemove(): void; onUse(): void; onClose(): void;
}) {
  const theme = useTheme();
  const insets = useInsets();
  const [cropping, setCropping] = useState(false);
  const [frame, setFrame] = useState<Frame>(WHOLE);
  const [leaving, setLeaving] = useState(false);
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);
  const page = pages[at];
  const several = pages.length > 1;
  const locked = !!busy;
  // Work worth asking about: more than one page, or a photo that was turned or cropped.
  const leave = () => { if (cropping) setCropping(false); else if (several || page.before) setLeaving(true); else onClose(); };
  const split = several && apart;
  const thing = split ? 'photo' : 'page';
  const place = several ? ` ${thing} ${at + 1}` : '';
  const fit = stage ? Math.min((stage.width - EDGE * 2) / page.width, (stage.height - EDGE * 2) / page.height) : 0;
  const shown = { width: page.width * fit, height: page.height * fit };
  const title = cropping ? 'Crop' : several ? `${split ? 'Photo' : 'Page'} ${at + 1} of ${pages.length}` : 'Check your photo';

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={leave}>
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]} edges={['top', 'left', 'right']}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{title}</Text>
          <RoundButton icon="close" label={cropping ? 'Close without cropping' : 'Close'} onPress={leave} />
        </View>
        <View testID="photo-stage" style={[styles.stage, { backgroundColor: theme.subtle }]} onLayout={(e: LayoutChangeEvent) => setStage(e.nativeEvent.layout)}>
          {stage ? (
            <View style={shown}>
              <Image accessible accessibilityRole="image" accessibilityLabel={several ? `Photo of page ${at + 1}` : 'Your photo'} source={{ uri: page.uri }} resizeMethod="resize" resizeMode="contain" style={shown} />
              {cropping ? <Cropper width={shown.width} height={shown.height} frame={frame} onFrame={setFrame} /> : null}
            </View>
          ) : null}
          {busy ? (
            <View accessible accessibilityLiveRegion="polite" accessibilityLabel={busy} style={styles.busy}>
              <View style={[styles.busyCard, { backgroundColor: theme.surface }]}>
                <ActivityIndicator color={theme.text} />
                <Text style={[styles.small, { color: theme.text }]}>{busy}</Text>
              </View>
            </View>
          ) : null}
        </View>
        <ScrollView style={styles.foot} contentContainerStyle={[styles.footContent, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]} bounces={false}>
          {problem?.problem ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{problem.problem}</Text> : null}
          {cropping ? (
            <>
              <Text style={[styles.small, styles.middle, { color: theme.muted }]}>Drag the corners to the edges of the page.</Text>
              <Btn theme={theme} wide kind="primary" label="Crop" disabled={frame === WHOLE} onPress={() => { setCropping(false); onCrop(frame); }} />
              <Btn theme={theme} wide kind="quiet" label="Cancel" onPress={() => setCropping(false)} />
            </>
          ) : leaving ? (
            <>
              <Text accessibilityRole="alert" style={[styles.body, styles.middle, { color: theme.text }]}>{several ? `Leave without ${{ save: 'saving', share: 'sharing', read: 'using' }[purpose]} these ${pages.length} pages?` : `Leave without ${{ save: 'saving', share: 'sharing', read: 'using' }[purpose]} this photo?`}</Text>
              <Btn theme={theme} wide kind="primary" label="Keep going" onPress={() => setLeaving(false)} />
              <Btn theme={theme} wide kind="quiet" label={several ? 'Discard the pages' : 'Discard the photo'} disabled={locked} onPress={onClose} />
            </>
          ) : (
            <>
              <View style={styles.tools}>
                <Tool icon="turn" label="Turn" name={`Turn${place} to the right`} disabled={locked} onPress={onTurn} />
                <Tool icon="crop" label="Crop" name={`Crop${place}`} disabled={locked} onPress={() => { setFrame(WHOLE); setCropping(true); }} />
                <Tool icon={page.source === 'camera' ? 'camera' : 'photo'} label={page.source === 'camera' ? 'Retake' : 'Replace'} name={`${page.source === 'camera' ? 'Retake' : 'Replace'}${place || ' the photo'}`} disabled={locked} onPress={onRetake} />
                {page.before ? <Tool icon="undo" label="Undo" name={`Undo the last change to${place || ' the photo'}`} disabled={locked} onPress={onUndo} /> : null}
                {several && at > 0 ? <Tool icon="back" label="Earlier" name={`Move${place} earlier`} disabled={locked} onPress={() => onMove(-1)} /> : null}
                {several && at < pages.length - 1 ? <Tool icon="next" label="Later" name={`Move${place} later`} disabled={locked} onPress={() => onMove(1)} /> : null}
                {several ? <Tool icon="trash" label="Remove" name={`Remove${place}`} disabled={locked} onPress={onRemove} /> : null}
              </View>
              {limit > 1 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
                  {several ? pages.map((p, i) => (
                    <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`Show ${thing} ${i + 1}`} accessibilityState={{ selected: i === at }} onPress={() => onSelect(i)}
                      style={[styles.thumb, { borderColor: i === at ? theme.brand : 'transparent', backgroundColor: theme.subtle }]}>
                      <Image source={{ uri: p.uri }} resizeMethod="resize" resizeMode="cover" style={styles.fill} />
                    </Pressable>
                  )) : null}
                  {pages.length < limit ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="Add a page" accessibilityState={{ disabled: locked }} disabled={locked} onPress={onAdd}
                      style={({ pressed }) => [several ? styles.add : styles.addAlone, { backgroundColor: theme.tint, opacity: locked ? 0.5 : pressed ? 0.7 : 1 }]}>
                      <Icon name="plus" color={theme.onTint} />
                      {several ? null : <Text style={[styles.toolText, { color: theme.onTint }]}>Add a page</Text>}
                    </Pressable>
                  ) : null}
                </ScrollView>
              ) : null}
              {several && onApart ? (
                <View accessibilityRole="radiogroup" accessibilityLabel="How to save these photos" style={styles.ways}>
                  {([[false, 'One document', 'Pages of the same thing'], [true, `${pages.length} documents`, 'Receipts or different items']] as const).map(([way, name, hint]) => (
                    <Pressable key={name} accessibilityRole="radio" accessibilityLabel={`${name}. ${hint}`} accessibilityState={{ selected: apart === way, disabled: locked }} disabled={locked}
                      onPress={() => { haptics.choose(); onApart(way); }} style={[styles.way, { borderColor: apart === way ? theme.brand : theme.border, backgroundColor: theme.surface }]}>
                      <Text style={[styles.toolText, { color: theme.text }]}>{name}</Text>
                      <Text style={[styles.small, { color: theme.muted }]}>{hint}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {limit > 1 && pages.length >= limit ? <Text style={[styles.small, styles.middle, { color: theme.muted }]}>That’s {limit} pages, the most {purpose === 'save' ? 'one document can have' : 'Cozy can read in one file here'}.</Text> : null}
              <Btn theme={theme} wide kind="primary" disabled={locked} onPress={onUse}
                label={purpose === 'save' ? (several ? `Save ${pages.length} ${split ? 'documents' : 'pages'}` : 'Save this photo') : several ? `Use these ${pages.length} pages` : 'Use this photo'} />
              <Text style={[styles.small, styles.middle, { color: theme.muted }]}>
                {purpose === 'save' ? `${split ? 'Each photo will be kept in your Home Records on its own.' : several ? 'They’ll be kept in your Home Records as one PDF.' : asPdf ? 'It’ll be kept in your Home Records as a PDF.' : 'It’ll be kept in your Home Records.'}${audience ? ` ${audience} can open ${several ? 'them' : 'it'}.` : ''}` : purpose === 'read' ? 'It’ll be read for this form, not kept.' : several ? 'They’ll be used in this conversation as one PDF.' : 'It’ll be used in this conversation.'}
              </Text>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

/** Room around the photo, so a corner at its edge can still be held. */
const EDGE = 24;
const SIDES = [
  { x: 0, y: -1, name: 'Top edge' }, { x: 1, y: 0, name: 'Right edge' }, { x: 0, y: 1, name: 'Bottom edge' }, { x: -1, y: 0, name: 'Left edge' },
];
const CORNERS = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
const STEP = 0.05;

/** The frame over a photo. Its corners, sides and middle can be dragged; each side can also be moved in steps with VoiceOver or TalkBack. */
function Cropper({ width, height, frame, onFrame }: { width: number; height: number; frame: Frame; onFrame(frame: Frame): void }) {
  const latest = useRef({ width, height, frame, onFrame });
  latest.current = { width, height, frame, onFrame };
  const drags = useMemo(() => {
    const of = (x: number, y: number) => {
      let start = WHOLE;
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => { start = latest.current.frame; },
        onPanResponderMove: (_, g) => { const now = latest.current; now.onFrame(dragged(start, x, y, g.dx / now.width, g.dy / now.height)); },
      }).panHandlers;
    };
    return { all: of(0, 0), sides: SIDES.map(s => of(s.x, s.y)), corners: CORNERS.map(c => of(c.x, c.y)) };
  }, []);
  const box = { left: frame.left * width, top: frame.top * height, width: (frame.right - frame.left) * width, height: (frame.bottom - frame.top) * height };
  const spot = (x: number, y: number) => ({ left: box.left + ((x + 1) / 2) * box.width - TOUCH / 2, top: box.top + ((y + 1) / 2) * box.height - TOUCH / 2 });
  const cut = (s: { x: number; y: number }) => Math.round(100 * (s.x < 0 ? frame.left : s.x > 0 ? 1 - frame.right : s.y < 0 ? frame.top : 1 - frame.bottom));
  return (
    <View style={StyleSheet.absoluteFill}>
      <View pointerEvents="none" style={[styles.shade, { left: 0, right: 0, top: 0, height: box.top }]} />
      <View pointerEvents="none" style={[styles.shade, { left: 0, right: 0, top: box.top + box.height, bottom: 0 }]} />
      <View pointerEvents="none" style={[styles.shade, { left: 0, width: box.left, top: box.top, height: box.height }]} />
      <View pointerEvents="none" style={[styles.shade, { left: box.left + box.width, right: 0, top: box.top, height: box.height }]} />
      <View {...drags.all} style={[styles.frame, box]} />
      {SIDES.map((s, i) => (
        <View key={s.name} {...drags.sides[i]} accessible accessibilityRole="adjustable" accessibilityLabel={s.name} accessibilityHint="Swipe up to cut more off this side, down for less"
          accessibilityValue={{ text: `${cut(s)} percent cut off` }} accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={e => { const by = e.nativeEvent.actionName === 'increment' ? -STEP : STEP; onFrame(dragged(frame, s.x, s.y, s.x * by, s.y * by)); }}
          style={[styles.handle, spot(s.x, s.y)]}>
          <View style={[styles.bar, s.x ? styles.tall : styles.long]} />
        </View>
      ))}
      {CORNERS.map((c, i) => (
        <View key={i} {...drags.corners[i]} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.handle, spot(c.x, c.y)]}>
          <View style={styles.dot} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  ways: { flexDirection: 'row', gap: 10 },
  way: { flex: 1, borderWidth: 1.5, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 2 },
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  title: { ...HEADING, flex: 1, fontSize: 22, lineHeight: 30 },
  stage: { flex: 1, minHeight: 160, marginHorizontal: 12, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  busyCard: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 22, paddingHorizontal: 18, paddingVertical: 14 },
  foot: { flexGrow: 0, flexShrink: 1 },
  footContent: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  tools: { flexDirection: 'row', justifyContent: 'space-around' },
  tool: { flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center', gap: 5 },
  toolText: { fontSize: 14, fontWeight: '500' },
  strip: { flexGrow: 1, justifyContent: 'center', gap: 8 },
  thumb: { width: 52, height: 68, borderRadius: 14, borderWidth: 3, overflow: 'hidden' },
  add: { width: 52, height: 68, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  addAlone: { minHeight: TOUCH, borderRadius: TOUCH / 2, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18 },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  middle: { textAlign: 'center' },
  // Over a photo of any colour, in either mode: white with a dark edge.
  shade: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' },
  frame: { position: 'absolute', borderWidth: 2, borderColor: '#fff' },
  handle: { position: 'absolute', width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff', borderWidth: 1.5, borderColor: 'rgba(0,0,0,0.55)' },
  bar: { borderRadius: 4, backgroundColor: '#fff', borderWidth: 1, borderColor: 'rgba(0,0,0,0.55)' },
  long: { width: 32, height: 8 },
  tall: { width: 8, height: 32 },
});
