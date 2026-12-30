import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { ApiError } from '../api/errors';
import type { AskIntakeView } from '../ask/contracts';
import { addable, LabelWalk, type WalkDeps } from '../intake/labelWalk';
import { labelPhoto } from './fixtures/intake';

jest.mock('expo-crypto', () => ({ randomUUID: () => 'id-' + Math.random() }));
const mockPick = jest.fn();
const mockPickPhotos = jest.fn();
jest.mock('../media/pick', () => ({ pick: (...a: unknown[]) => mockPick(...a), pickPhotos: (...a: unknown[]) => mockPickPhotos(...a) }));
jest.mock('../media/nativeMedia', () => ({ nativeMedia: {} }));
jest.mock('../state/pendingOperations', () => ({ pendingOperations: {}, NOT_SAVED: 'NOT_SAVED', STILL_OUTSTANDING: 'STILL_OUTSTANDING' }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaInsetsContext: jest.requireActual('react').createContext(null), SafeAreaView: ({ children }: { children: React.ReactNode }) => children }));
const mockRooms = jest.fn();
jest.mock('../services', () => ({ api: { intake: { rooms: (...a: unknown[]) => mockRooms(...a) }, ask: {} } }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { WalkSheet } = require('../intake/WalkSheet');

class NativeFormData { _parts: Array<[string, unknown]> = []; append(key: string, value: unknown) { this._parts.push([key, value]); } }
beforeAll(() => { (globalThis as { FormData: unknown }).FormData = NativeFormData; });

type Reading = Partial<Record<'manufacturer' | 'modelNumber' | 'serialNumber', string>>;
/** A small stand-in for the server: files, drafts and revisions, one entry per uploaded photo. */
function server(readings: Reading[]) {
  const files = new Map<string, { view: AskIntakeView; revision: number }>();
  const log: string[] = [];
  const fail: Array<{ on: string; error: Error; after?: boolean }> = [];
  const ops = new Map<string, unknown>();
  let live = 0; let most = 0;
  const turn = async <T,>(name: string, run: () => T): Promise<T> => {
    live += 1; most = Math.max(most, live);
    try {
      await Promise.resolve();
      log.push(name);
      const f = fail.findIndex(x => name.startsWith(x.on));
      const broken = f < 0 ? null : fail.splice(f, 1)[0];
      if (broken && !broken.after) throw broken.error;
      const value = run();
      if (broken) throw broken.error;
      return value;
    } finally { live -= 1; }
  };
  const recovery = (body: Record<string, unknown>) => body as { operationId: string; expectedRevision?: string };
  const api = {
    upload: (_: string, form: unknown) => turn('upload', () => {
      const parts = Object.fromEntries((form as NativeFormData)._parts);
      const recordId = 'rec' + (files.size + 1);
      const view = { ...labelPhoto, recordId } as AskIntakeView;
      files.set(recordId, { view, revision: 1 });
      ops.set(JSON.parse(parts.mobileRecovery as string).operationId, { state: 'ACCEPTED', resourceId: recordId });
      return { status: 201, data: view };
    }),
    step: (_: string, recordId: string, step: { path: string }, body: Record<string, unknown>, rec: Record<string, unknown>) => turn(`${step.path} ${recordId}`, () => {
      const file = files.get(recordId)!;
      if (recovery(rec).expectedRevision !== 'v' + file.revision) throw new ApiError('changed', 409, 'ASK_MOBILE_CONFLICT');
      const draft = file.view.labelDraft;
      if (step.path === 'analyze') {
        const reading = readings[Number(recordId.slice(3)) - 1] ?? {};
        file.view = { ...file.view, state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd' + recordId, status: 'DRAFT', itemId: null, roomId: null, name: null, rooms: [],
          fields: ([['manufacturer', 'Brand'], ['modelNumber', 'Model number'], ['serialNumber', 'Serial number']] as const).map(([key, label]) => ({ key, label, value: reading[key] ?? null, confidence: 0.9 })) } } as AskIntakeView;
      } else if (step.path === 'label') {
        file.view = { ...file.view, labelDraft: { ...draft!, name: 'name' in body ? body.name as string : draft!.name, roomId: 'roomId' in body ? body.roomId as string : draft!.roomId,
          fields: draft!.fields.map(f => (f.key in body ? { ...f, value: body[f.key] as string } : f)) } };
      } else if (step.path === 'label/confirm') {
        file.view = { ...file.view, state: 'COMPLETED', labelDraft: { ...draft!, status: 'CONFIRMED' }, result: { entityType: 'INVENTORY_ITEM', entityId: 'item-' + recordId } };
      } else file.view = { ...file.view, state: 'DISCARDED' };
      file.revision += 1;
      ops.set(recovery(rec).operationId, { state: 'ACCEPTED', resourceId: recordId });
      return { status: 200, data: file.view };
    }),
    view: async (_: string, id: string) => files.get(id)!.view,
    revision: async (id: string) => 'v' + files.get(id)!.revision,
    operation: async (id: string) => { const op = ops.get(id); if (!op) throw new ApiError('none', 404); return { operationId: id, ...(op as object) }; },
  };
  Object.assign(api, { labelsWaiting: async () => [...files].filter(([, f]) => f.view.state === 'REVIEW' && f.view.labelDraft?.status === 'DRAFT').map(([id]) => id) });
  return { api, files, log, fail, most: () => most };
}

let n = 0;
function walkOn(s: ReturnType<typeof server>, over: Partial<WalkDeps> = {}) {
  const removed: string[] = [];
  const pending = { save: jest.fn(async () => 'saved' as const), remove: jest.fn(async () => undefined), release: jest.fn() };
  const haptics = { tap: jest.fn(), done: jest.fn(), failed: jest.fn() };
  const walk = new LabelWalk({
    api: s.api as unknown as WalkDeps['api'], pending, haptics, newId: () => 'n' + ++n,
    media: { toJpeg: async uri => uri + '.out', sizeOf: async () => 100, remove: async uri => { removed.push(uri); } }, ...over,
  }, 'p1', 'u1');
  return { walk, removed, pending, haptics };
}
const photo = (uri: string) => ({ uri, mimeType: 'image/heic', name: uri + '.heic', size: 10 });
const until = (check: () => void) => waitFor(check);
const stages = (walk: LabelWalk) => walk.snapshot().items.map(i => i.stage);
const network = () => new ApiError('offline', 'NETWORK');

const RHEEM = { manufacturer: 'Rheem', modelNumber: 'XE50', serialNumber: 'S1' };
const BOSCH = { manufacturer: 'Bosch', modelNumber: 'SHP78', serialNumber: 'S2' };

test('photos are kept and read one at a time, each in the room it was taken in, and nothing is added yet', async () => {
  const s = server([RHEEM, BOSCH]);
  const { walk } = walkOn(s);
  walk.setRoom('basement'); walk.add([photo('a')]);
  walk.setRoom('kitchen'); walk.add([photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['ready', 'ready']));
  expect(walk.snapshot().items.map(i => i.roomId)).toEqual(['basement', 'kitchen']);
  expect(s.log).toEqual(['upload', 'analyze rec1', 'upload', 'analyze rec2']);
  expect(s.most()).toBe(1);
});

test('adding saves what was changed first, and only what was changed; then the photo leaves the phone', async () => {
  const s = server([RHEEM, BOSCH]);
  const { walk, removed, haptics } = walkOn(s);
  walk.setRoom('kitchen'); walk.add([photo('a')]); walk.setRoom(null); walk.add([photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['ready', 'ready']));
  walk.edit(walk.snapshot().items[0].id, 'modelNumber', ' XE55 ');
  s.log.length = 0;
  await walk.addAll();
  expect(stages(walk)).toEqual(['added', 'added']);
  expect(s.log).toEqual(['label rec1', 'label/confirm rec1', 'label/confirm rec2']);
  const draft = s.files.get('rec1')!.view.labelDraft!;
  expect([draft.roomId, draft.fields.find(f => f.key === 'modelNumber')!.value]).toEqual(['kitchen', 'XE55']);
  expect(removed).toEqual(expect.arrayContaining(['a.out', 'b.out']));
  expect(haptics.done).toHaveBeenCalledTimes(1);
});

test('pressing add while another photo is still being read adds what was on screen, once', async () => {
  const s = server([RHEEM, BOSCH]);
  const { walk } = walkOn(s);
  walk.add([photo('a')]);
  await until(() => expect(stages(walk)).toEqual(['ready']));
  walk.add([photo('b')]);
  await Promise.all([walk.addAll(), walk.addAll()]);
  await until(() => expect(stages(walk)).toEqual(['added', 'ready']));
  expect(s.log.filter(l => l === 'label/confirm rec1')).toHaveLength(1);
  expect(s.log).not.toContain('label/confirm rec2');
});

test('an item already in the inventory stays with the reason, and the others are still added', async () => {
  const s = server([RHEEM, BOSCH]);
  const { walk } = walkOn(s);
  walk.add([photo('a'), photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['ready', 'ready']));
  s.fail.push({ on: 'label/confirm rec1', error: new ApiError('“Water heater” already has this serial number, so nothing was added.', 409, 'INVENTORY_ITEM_DUPLICATE_SERIAL') });
  await walk.addAll();
  expect(stages(walk)).toEqual(['ready', 'added']);
  expect(walk.snapshot().items[0].message).toMatch(/already has this serial number/);
});

test('a lost upload is looked up, never sent twice, and holds back later uploads until it is known', async () => {
  const s = server([RHEEM, BOSCH]);
  const { walk } = walkOn(s);
  s.fail.push({ on: 'upload', error: network(), after: true });
  walk.add([photo('a'), photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['ready', 'ready']));
  expect(s.log.filter(l => l === 'upload')).toHaveLength(2);
  expect(s.files.size).toBe(2);
});

test('an upload nobody can account for waits for the person, and trying again keeps its ID', async () => {
  const s = server([RHEEM, BOSCH]);
  const { walk, pending } = walkOn(s);
  s.fail.push({ on: 'upload', error: network() });
  walk.add([photo('a'), photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['unsure', 'waiting']));
  expect(s.log).toEqual(['upload']);
  await walk.resend(walk.snapshot().items[0].id);
  await until(() => expect(stages(walk)).toEqual(['ready', 'ready']));
  const saved = pending.save.mock.calls as unknown as Array<[{ operationId: string; kind: string }]>;
  expect(saved.filter(([e]) => e.kind === 'upload')).toHaveLength(2);
});

test('a photo changed elsewhere is shown again instead of being added unseen', async () => {
  const s = server([RHEEM]);
  const { walk } = walkOn(s);
  walk.add([photo('a')]);
  await until(() => expect(stages(walk)).toEqual(['ready']));
  s.files.get('rec1')!.revision += 1;
  await walk.addAll();
  expect(stages(walk)).toEqual(['ready']);
  expect(walk.snapshot().items[0].message).toMatch(/changed/);
  await walk.addAll();
  expect(stages(walk)).toEqual(['added']);
});

test('an unreadable label is not added until something is typed; removing one puts its photo in the trash', async () => {
  const s = server([{}, BOSCH]);
  const { walk } = walkOn(s);
  walk.add([photo('a'), photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['ready', 'ready']));
  const [first, second] = walk.snapshot().items;
  expect([addable(first), addable(second)]).toEqual([false, true]);
  await walk.remove(second.id);
  expect(s.files.get('rec2')!.view.state).toBe('DISCARDED');
  await walk.addAll();
  expect(s.log).not.toContain('label/confirm rec1');
  walk.edit(first.id, 'name', 'Freezer');
  await walk.addAll();
  expect(s.files.get('rec1')!.view.labelDraft!.name).toBe('Freezer');
  expect(stages(walk)).toEqual(['added']);
});

test('offline, photos wait and go once the connection is back; ten is the most at a time', async () => {
  const s = server([]);
  const { walk } = walkOn(s);
  walk.setOnline(false);
  walk.add(Array.from({ length: 12 }, (_, i) => photo('p' + i)));
  expect(walk.snapshot().items).toHaveLength(10);
  expect(walk.spaces()).toBe(0);
  await Promise.resolve();
  expect(s.log).toEqual([]);
  walk.setOnline(true);
  await until(() => expect(stages(walk).every(x => x === 'ready')).toBe(true));
});

test('changing home stops the walk: unsettled requests go to recovery and unsent photos are let go', async () => {
  const s = server([RHEEM]);
  const { walk, removed, pending } = walkOn(s);
  s.fail.push({ on: 'upload', error: network() });
  walk.add([photo('a'), photo('b')]);
  await until(() => expect(stages(walk)).toEqual(['unsure', 'waiting']));
  walk.dispose();
  await until(() => expect(removed).toEqual(expect.arrayContaining(['a.out', 'b'])));
  expect(pending.release).toHaveBeenCalledTimes(1);
  expect(s.log).toEqual(['upload']);
});

describe('the sheet', () => {
  const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
  function Host({ walk, ...props }: { walk: LabelWalk; startIn?: string | null; onAsk?: jest.Mock; onClose?: jest.Mock }) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const state = require('react').useSyncExternalStore(walk.subscribe, walk.snapshot, walk.snapshot);
    return <WalkSheet open propertyId="p1" startIn={null} onAsk={jest.fn()} onClose={jest.fn()} {...props} walk={walk} state={state} />;
  }

  test('the camera comes back until it is cancelled; then the labels are checked and added together', async () => {
    mockRooms.mockResolvedValue([{ id: 'kitchen', name: 'Kitchen' }, { id: 'garage', name: 'Garage' }]);
    mockPick.mockResolvedValueOnce({ file: photo('a') }).mockResolvedValueOnce({ file: photo('b') }).mockResolvedValue({});
    const s = server([RHEEM, BOSCH]);
    const { walk } = walkOn(s);
    const onAsk = jest.fn();
    await render(<Host walk={walk} startIn="kitchen" onAsk={onAsk} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'You’re in: Kitchen' })).toBeTruthy());
    await press('Photograph labels');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add 2 items to my inventory' })).toBeTruthy(), { timeout: 4000 });
    await waitFor(() => expect(mockPick).toHaveBeenCalledTimes(3));
    await fireEvent.changeText(screen.getByLabelText('Name, label 1'), 'Water heater');
    await act(async () => { await press('Add 2 items to my inventory'); });
    await waitFor(() => expect(screen.getAllByText('Added to your inventory')).toHaveLength(2));
    expect(s.files.get('rec1')!.view.labelDraft).toMatchObject({ name: 'Water heater', roomId: 'kitchen' });
    await press('Show my rooms');
    expect(onAsk).toHaveBeenCalledWith('Show my rooms');
  });

  test('says why the camera did not open', async () => {
    mockRooms.mockRejectedValue(new Error('x'));
    mockPick.mockReset().mockResolvedValue({ problem: 'Allow camera access in Settings to take a photo.', settings: true });
    const { walk } = walkOn(server([]));
    await render(<Host walk={walk} />);
    await press('Photograph labels');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Settings' })).toBeTruthy());
  });
});

test('labels read before the app was closed come back to be checked, and can be added', async () => {
  const s = server([RHEEM, BOSCH]);
  const before = walkOn(s).walk;
  before.setRoom('basement'); before.add([photo('a'), photo('b')]);
  await until(() => expect(stages(before)).toEqual(['ready', 'ready']));
  before.dispose();
  const { walk } = walkOn(s);
  expect(walk.snapshot().checked).toBe(false);
  walk.setOnline(true);
  await until(() => expect(walk.snapshot().checked).toBe(true));
  expect(walk.snapshot().items.map(i => [i.stage, i.view?.recordId, i.photo])).toEqual([['ready', 'rec1', null], ['ready', 'rec2', null]]);
  const reads = s.log.length;
  await walk.reopen();
  expect(walk.snapshot().items).toHaveLength(2);
  expect(s.log).toHaveLength(reads);
  await walk.addAll();
  expect(stages(walk)).toEqual(['added', 'added']);
  walk.tidy(); await walk.reopen();
  expect(walk.snapshot().items).toEqual([]);
});

test('a label settled somewhere else stops waiting here, unless it was being changed', async () => {
  const s = server([RHEEM, BOSCH]);
  const before = walkOn(s).walk;
  before.add([photo('a'), photo('b')]);
  await until(() => expect(stages(before)).toEqual(['ready', 'ready']));
  before.dispose();
  const { walk } = walkOn(s);
  await walk.reopen();
  walk.edit(walk.snapshot().items[1].id, 'name', 'Dishwasher');
  for (const f of s.files.values()) f.view = { ...f.view, state: 'DISCARDED' } as AskIntakeView;
  await walk.reopen();
  expect(walk.snapshot().items.map(i => i.view?.recordId)).toEqual(['rec2']);
});

test('not being able to look for earlier labels is silent and holds nothing up', async () => {
  const s = server([RHEEM]);
  (s.api as unknown as { labelsWaiting: unknown }).labelsWaiting = async () => { throw new ApiError('none', 404); };
  const { walk } = walkOn(s);
  walk.setOnline(true);
  walk.add([photo('a')]);
  await until(() => expect(stages(walk)).toEqual(['ready']));
  expect(walk.snapshot().checked).toBe(true);
});
