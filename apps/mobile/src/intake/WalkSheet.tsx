import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Btn } from '../ask/Interactions';
import { nativeMedia } from '../media/nativeMedia';
import { pick, pickPhotos, type Picked } from '../media/pick';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { ConnectionBanner } from '../state/ConnectionBanner';
import { pendingOperations } from '../state/pendingOperations';
import { RoundButton } from '../ui/controls';
import { DoneMark, JustNowContext } from '../ui/DoneMark';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { useInsets } from '../ui/insets';
import { Bone, Skeleton } from '../ui/Skeleton';
import { HEADING, lift, TOUCH, useTheme } from '../ui/theme';
import { addable, LabelWalk, titleOf, valueOf, type WalkItem, type WalkState } from './labelWalk';

type Room = { id: string; name: string };
const EMPTY: WalkState = { items: [], roomId: null, adding: false, checked: false };
const NOTHING = { subscribe: () => () => undefined, snapshot: () => EMPTY };
/** iOS will not open the camera again until its last screen has finished leaving. */
const CAMERA_REST_MS = 450;

/** The walk of this home, kept while the app is open: closing the sheet loses nothing, and labels already read come back after the app was closed. */
export function useLabelWalk(propertyId: string | null, accountId: string | null) {
  const [walk, setWalk] = useState<LabelWalk | null>(null);
  const online = useOnline();
  useEffect(() => {
    if (!propertyId) return;
    const next = new LabelWalk({ api: { ...api.intake, operation: api.ask.operation }, media: nativeMedia, pending: pendingOperations, newId: randomUUID, haptics }, propertyId, accountId);
    setWalk(next);
    return () => { next.dispose(); setWalk(null); };
  }, [propertyId, accountId]);
  useEffect(() => { walk?.setOnline(online); }, [walk, online]);
  const source = walk ?? NOTHING;
  return { walk, state: useSyncExternalStore(source.subscribe, source.snapshot, source.snapshot) };
}

function RoomPick({ label, rooms, value, onChange, disabled }: { label: string; rooms: Room[]; value: string | null; onChange(id: string | null): void; disabled?: boolean }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const name = rooms.find(r => r.id === value)?.name ?? 'No room yet';
  if (!rooms.length) return null;
  return (
    <View style={styles.gapSmall}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${name}`} accessibilityState={{ expanded: open, disabled: !!disabled }} disabled={disabled}
        onPress={() => setOpen(o => !o)} style={[styles.room, { backgroundColor: theme.subtle, opacity: disabled ? 0.5 : 1 }]}>
        <Text style={[styles.small, { color: theme.muted }]}>{label}</Text>
        <Text style={[styles.body, styles.bold, styles.fill, { color: theme.text }]}>{name}</Text>
        <Icon name={open ? 'up' : 'down'} size={18} color={theme.muted} />
      </Pressable>
      {open ? (
        <View accessibilityRole="radiogroup" style={styles.chips}>
          {[...rooms, { id: '', name: 'No room yet' }].map(room => {
            const selected = (value ?? '') === room.id;
            return (
              <Pressable key={room.id} accessibilityRole="radio" accessibilityLabel={room.name} accessibilityState={{ selected }}
                onPress={() => { haptics.choose(); onChange(room.id || null); setOpen(false); }}
                style={[styles.chip, { backgroundColor: selected ? theme.brand : theme.tint }]}>
                <Text style={[styles.small, styles.bold, { color: selected ? theme.brandText : theme.onTint }]}>{room.name}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** The kept photo of a label from before, fetched only when asked for: the link is short-lived and the server logs who opened it. */
function KeptPhoto({ propertyId, recordId, number, online }: { propertyId: string; recordId: string; number: number; online: boolean }) {
  const theme = useTheme();
  const [uri, setUri] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const show = async () => {
    setState('loading');
    try {
      const { currentVersion } = await api.homeRecords.get(propertyId, recordId);
      if (!currentVersion?.downloadUrl) return setState('failed');
      void api.homeRecords.registerDownload(propertyId, recordId, currentVersion.id).catch(() => undefined);
      setUri(currentVersion.downloadUrl);
      setState('idle');
    } catch { setState('failed'); }
  };
  if (uri) {
    return <Image accessible accessibilityLabel={`Photo of label ${number}`} source={{ uri }} onError={() => { setUri(null); setState('failed'); }} resizeMode="contain" style={[styles.photo, { backgroundColor: theme.subtle, height: 380 }]} />;
  }
  return (
    <View style={styles.gapSmall}>
      {state === 'failed' ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>We couldn’t show the photo.</Text> : null}
      <Btn theme={theme} label={state === 'loading' ? 'Getting the photo…' : state === 'failed' ? 'Try the photo again' : 'See the photo'} disabled={!online || state === 'loading'} onPress={() => void show()} />
    </View>
  );
}

const DOING: Partial<Record<WalkItem['stage'], string>> = {
  waiting: 'Waiting its turn', saving: 'Saving the photo…', reading: 'Reading the label…', adding: 'Adding…', removing: 'Removing…',
};

function LabelCard({ item, propertyId, number, rooms, walk, online, locked }: { item: WalkItem; propertyId: string; number: number; rooms: Room[]; walk: LabelWalk; online: boolean; locked: boolean }) {
  const theme = useTheme();
  const [large, setLarge] = useState(false);
  const title = titleOf(item);
  const draft = item.view?.labelDraft;
  const doing = DOING[item.stage];
  if (item.stage === 'added') {
    return (
      <View accessible style={[styles.card, styles.line, { backgroundColor: theme.surface }, lift(theme)]}>
        <DoneMark size={34} />
        <View style={styles.fill}>
          <Text style={[styles.body, styles.bold, { color: theme.text }]}>{title || `Label ${number}`}</Text>
          <Text style={[styles.small, { color: theme.muted }]}>{item.message ?? 'Added to your inventory'}</Text>
        </View>
      </View>
    );
  }
  const field = (key: string, label: string, hint?: string, low?: boolean) => (
    <View key={key} style={styles.gapSmall}>
      <Text style={[styles.small, styles.bold, { color: theme.text }]}>{label}{low ? <Text style={{ color: theme.caution, fontWeight: '400' }}>  Hard to read, please check</Text> : null}</Text>
      <TextInput accessibilityLabel={`${label}, label ${number}`} value={valueOf(item, key)} onChangeText={v => walk.edit(item.id, key, v)} maxLength={160} editable={item.stage === 'ready' && !locked}
        placeholder={hint} placeholderTextColor={theme.muted} autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.control, backgroundColor: theme.surface }]} />
    </View>
  );
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      <View style={styles.line}>
        <View style={styles.fill}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{title || `Label ${number}`}</Text>
          {doing ? (
            <View style={styles.doingRow}>
              {item.stage === 'reading' || item.stage === 'saving' || item.stage === 'adding' ? <ActivityIndicator size="small" color={theme.brand} /> : null}
              <Text accessibilityLiveRegion="polite" style={[styles.small, { color: theme.muted }]}>{doing}</Text>
            </View>
          ) : null}
        </View>
        {item.stage === 'ready' || item.stage === 'failed' || item.stage === 'waiting'
          ? <Btn theme={theme} kind="quiet" label="Remove" hint={item.view ? 'Moves the photo to your Home Records trash' : `Label ${number}`} disabled={locked || (!!item.view && !online)} onPress={() => void walk.remove(item.id)} /> : null}
      </View>
      {item.photo ? (
        <Pressable accessibilityRole="imagebutton" accessibilityLabel={`Photo of label ${number}`} accessibilityHint={large ? 'Makes it smaller' : 'Shows all of it, larger'}
          onPress={() => setLarge(l => !l)} style={[styles.photoWrap, { backgroundColor: theme.subtle, borderColor: theme.border }]}>
          <Image source={{ uri: item.photo }} resizeMode={large ? 'contain' : 'cover'} style={[styles.photo, { height: large ? 380 : 165 }]} />
          <View pointerEvents="none" style={[styles.photoBadge, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.photoBadgeText, { color: theme.text }]}>{large ? 'Smaller' : 'Tap to enlarge'}</Text>
          </View>
        </Pressable>
      ) : draft && item.stage === 'ready' ? <KeptPhoto propertyId={propertyId} recordId={item.view!.recordId} number={number} online={online} /> : null}
      {item.message ? <Text accessibilityRole="alert" style={[styles.small, { color: item.stage === 'unsure' ? theme.text : theme.critical }]}>{item.message}</Text> : null}
      {item.stage === 'unsure' ? (
        <View style={styles.chips}>
          <Btn theme={theme} label="Check again" disabled={!online} onPress={() => void walk.check(item.id)} />
          {item.canResend ? <Btn theme={theme} label="Try again" hint="Sends the same request again; it can’t happen twice" disabled={!online} onPress={() => void walk.resend(item.id)} /> : null}
        </View>
      ) : null}
      {item.stage === 'failed' && !item.final ? <Btn theme={theme} label="Try again" disabled={!online} onPress={() => walk.retry(item.id)} /> : null}
      {item.stage === 'reading' || item.stage === 'saving' ? <Skeleton label={doing!}><Bone width="70%" /><Bone width="50%" /></Skeleton> : null}
      {draft && item.stage === 'ready' ? (
        <>
          {addable(item) ? null : <Text style={[styles.small, { color: theme.caution }]}>Nothing could be read from this photo. Type in what you can see, or remove it and take another.</Text>}
          {field('name', 'Name', 'Left blank, it’s named from the label')}
          {draft.fields.filter(f => f.value || ['manufacturer', 'modelNumber', 'serialNumber'].includes(f.key)).map(f => field(f.key, f.label, undefined, f.confidence !== null && f.confidence < 0.5))}
        </>
      ) : null}
      {item.stage === 'failed' && item.final ? null : <RoomPick label="Room" rooms={rooms} value={item.roomId} disabled={locked || item.stage === 'adding' || item.stage === 'removing'} onChange={id => walk.moveTo(item.id, id)} />}
    </View>
  );
}

/** Walk around the home photographing labels, then check them all together (single label: IntakeSheet). */
export function WalkSheet({ open, propertyId, startIn, walk, state, onClose, onAsk }: {
  open: boolean; propertyId: string; /** The room it was opened from. */ startIn: string | null; walk: LabelWalk | null; state: WalkState; onClose(): void; onAsk(question: string): void;
}) {
  const theme = useTheme();
  const insets = useInsets();
  const online = useOnline();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [problem, setProblem] = useState<Pick<Picked, 'problem' | 'settings'> | null>(null);
  const [choosing, setChoosing] = useState(false);
  const shown = useRef(open);
  shown.current = open;

  useEffect(() => {
    if (!open) return;
    let active = true;
    setProblem(null);
    if (startIn) walk?.setRoom(startIn);
    // Without the list a label simply starts with no room; it can still be moved later.
    api.intake.rooms(propertyId).then(list => { if (active) setRooms(list.map(({ id, name }) => ({ id, name }))); }).catch(() => undefined);
    return () => { active = false; };
  }, [open, propertyId, startIn, walk]);

  const { items, adding } = state;
  const ready = items.filter(addable).length;
  const added = items.filter(i => i.stage === 'added').length;
  const working = items.filter(i => ['waiting', 'saving', 'reading'].includes(i.stage)).length;
  const spaces = walk?.spaces() ?? 0;
  const finished = items.length > 0 && added === items.length;

  /** The camera comes back after each photo, until it is cancelled or the list is full. */
  const photograph = async () => {
    if (!walk || choosing) return;
    setChoosing(true); setProblem(null);
    try {
      while (shown.current && walk.spaces() > 0) {
        const picked = await pick('camera');
        if (picked.problem) setProblem(picked);
        if (!picked.file) return;
        walk.add([picked.file]);
        await new Promise(resolve => setTimeout(resolve, CAMERA_REST_MS));
      }
    } finally { setChoosing(false); }
  };
  const choose = async () => {
    if (!walk || choosing) return;
    setChoosing(true); setProblem(null);
    try {
      const picked = await pickPhotos(walk.spaces());
      if (picked.problem) setProblem(picked);
      walk.add(picked.files);
    } finally { setChoosing(false); }
  };
  const leave = (then?: () => void) => { walk?.tidy(); void walk?.reopen(); onClose(); then?.(); };

  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={() => leave()}>
      <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[styles.title, styles.fill, { color: theme.text }]}>Scan appliance labels</Text>
          <RoundButton icon="close" label="Close" onPress={() => leave()} />
        </View>
        <ConnectionBanner />
        <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={[styles.content, { paddingBottom: (finished || ready || adding ? 24 : insets.bottom + 40) }]}>
          {items.length ? null : (
            <Text style={[styles.body, { color: theme.text }]}>Pick the room you’re in, then photograph one label after another. The camera comes back each time; cancel it when you’re done in that room.</Text>
          )}
          {finished ? null : (
            <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
              <RoomPick label="You’re in" rooms={rooms} value={state.roomId} onChange={id => walk?.setRoom(id)} />
              <Btn theme={theme} wide kind={ready ? 'secondary' : 'primary'} label={items.length ? 'Photograph more labels' : 'Photograph labels'} disabled={!walk || choosing || adding || !spaces} onPress={() => void photograph()} />
              <Btn theme={theme} wide kind="quiet" label="Choose from my photos" disabled={!walk || choosing || adding || !spaces} onPress={() => void choose()} />
              {!spaces ? <Text style={[styles.small, { color: theme.text }]}>That’s 10 labels. Add or remove some to scan more.</Text> : null}
              {problem?.problem ? <Text accessibilityRole="alert" style={[styles.small, { color: theme.critical }]}>{problem.problem}</Text> : null}
              {problem?.settings ? <Btn theme={theme} label="Open Settings" onPress={() => void Linking.openSettings()} /> : null}
            </View>
          )}
          {finished ? null : (
            <Text style={[styles.small, { color: theme.muted }]}>Photos are saved to your Home Records, where your household can see them. They’re read on our own server, not by an AI service. Nothing is added to your inventory until you choose to.</Text>
          )}
          {working ? <Text accessibilityLiveRegion="polite" style={[styles.small, styles.bold, { color: theme.text }]}>{working} still to read. You can keep going, or close this and come back.</Text> : null}
          <JustNowContext.Provider value={true}>
            {walk ? items.map((item, i) => <LabelCard key={item.id} item={item} propertyId={propertyId} number={i + 1} rooms={rooms.length ? rooms : item.view?.labelDraft?.rooms ?? []} walk={walk} online={online} locked={adding} />) : null}
          </JustNowContext.Provider>
        </ScrollView>
        {finished ? (
          <View style={[styles.footer, { backgroundColor: theme.background, borderTopColor: theme.border, paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Btn theme={theme} wide kind="primary" label="Show my rooms" onPress={() => leave(() => onAsk('Show my rooms'))} />
            <Btn theme={theme} wide label="Scan more labels" onPress={() => walk?.tidy()} />
          </View>
        ) : ready || adding ? (
          <View style={[styles.footer, { backgroundColor: theme.background, borderTopColor: theme.border, paddingBottom: Math.max(insets.bottom, 16) }]}>
            <Btn theme={theme} wide kind="primary" label={adding ? 'Adding…' : `Add ${ready} ${ready === 1 ? 'item' : 'items'} to my inventory`} disabled={adding || !online} onPress={() => void walk?.addAll()} />
          </View>
        ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  title: { ...HEADING, fontSize: 22, lineHeight: 30 },
  content: { paddingHorizontal: 16, gap: 14 },
  card: { borderRadius: 26, padding: 16, gap: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  doingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  cardTitle: { ...HEADING, fontSize: 18, lineHeight: 25 },
  photoWrap: { borderRadius: 18, borderWidth: 1, overflow: 'hidden', position: 'relative' },
  photo: { width: '100%' },
  photoBadge: { position: 'absolute', right: 10, bottom: 10, borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 4 },
  photoBadgeText: { fontSize: 12, fontWeight: '600' },
  footer: { paddingHorizontal: 16, paddingTop: 12, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 14, lineHeight: 20 },
  bold: { fontWeight: '600' },
  gapSmall: { gap: 6 },
  room: { minHeight: TOUCH, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: TOUCH, borderRadius: TOUCH / 2, paddingHorizontal: 16, justifyContent: 'center' },
  input: { minHeight: TOUCH, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, fontSize: 16 },
});
