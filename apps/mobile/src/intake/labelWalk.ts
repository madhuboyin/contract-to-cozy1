import type { Endpoints, IntakeStep } from '../api/endpoints';
import type { AskIntakeView } from '../ask/contracts';
import { prepareUpload, UploadRejected, type MediaDeps, type PickedFile, type PreparedUpload } from '../media/prepareUpload';
import { NOT_SAVED, STILL_OUTSTANDING, type PendingOperation, type SaveResult } from '../state/pendingOperations';
import {
  bindIntakeOutcome, bindView, checkStep, checkUpload, resendStep, resendUpload, runIntakeStep, uploadIntake,
  type IntakeOutcome, type StepInput, type UploadInput,
} from './intakeFlow';

/**
 * Several appliance labels, one after another. Every photo goes through the same steps as a single label (kept in Home
 * Records, read on our own server, a draft to check, then "Add to inventory"), with the same recovery: an operation
 * is written to the device before it is sent, a lost response is looked up, and nothing is sent again on its own.
 *
 * One request at a time: the server takes one unsettled upload per home, and the reader is slow enough that two would
 * only wait on each other. It keeps going while the camera is open or the sheet is closed. Nothing reaches the
 * inventory except by `addAll`, which the person presses after seeing the details.
 */
export type WalkStage = 'waiting' | 'saving' | 'reading' | 'ready' | 'adding' | 'added' | 'removing' | 'unsure' | 'failed';
type Pending = { type: 'upload'; input: UploadInput } | { type: 'step'; input: StepInput; done: 'ready' | 'added' | 'removed' };

export interface WalkItem {
  id: string;
  stage: WalkStage;
  /** The photo, on this device until its item is added or removed. */
  photo: string | null;
  roomId: string | null;
  view: AskIntakeView | null;
  /** What the person typed over the reading, by field; `name` is theirs alone. */
  edits: Record<string, string>;
  message: string | null;
  /** A lookup could not settle it either, so the person may send the same request again. */
  canResend: boolean;
  /** Trying again cannot help (the photo could not be used); it can only be removed. */
  final: boolean;
}

export interface WalkState {
  items: WalkItem[];
  roomId: string | null;
  adding: boolean;
  /** Whether labels left from before have been looked for, found or not. */
  checked: boolean;
}

export interface WalkDeps {
  api: Endpoints['intake'] & Pick<Endpoints['ask'], 'operation'>;
  media: MediaDeps;
  pending: { save(entry: PendingOperation): Promise<SaveResult>; remove(id: string): Promise<void>; release(id: string): void };
  newId(): string;
  haptics: { tap(): void; done(): void; failed(): void };
}

/** The server takes 10 uploads a minute. */
export const WALK_LIMIT = 10;

/** How long the home screen waits to hear about labels from before; they still appear after that. */
const LOOK_MS = 4_000;

const PENDING_MESSAGE = 'We lost the connection before hearing back. Checking picks up the result and won’t do it twice.';
const UNRESOLVED_MESSAGE = 'We couldn’t confirm whether that went through. Check again, or try again: it reuses the same request, so it can’t happen twice.';
const CHANGED_MESSAGE = 'This changed since it was shown. Check it, then add it again.';

interface Work { retry: Pending | null; revision: string | null; file: PreparedUpload | null; picked: PickedFile | null }

export class LabelWalk {
  private state: WalkState = { items: [], roomId: null, adding: false, checked: false };
  private listeners = new Set<() => void>();
  private work = new Map<string, Work>();
  private online = true;
  private lane: Promise<void> = Promise.resolve();
  private pumping = false;
  private gone = false;
  private flying: string | null = null;

  constructor(private deps: WalkDeps, private propertyId: string, private accountId: string | null) {}

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;

  private set(next: Partial<WalkState>) { this.state = { ...this.state, ...next }; for (const l of this.listeners) l(); }
  private patch(id: string, next: Partial<WalkItem>) { this.set({ items: this.state.items.map(i => (i.id === id ? { ...i, ...next } : i)) }); }
  private item(id: string) { return this.state.items.find(i => i.id === id); }

  get room() { return this.state.roomId; }
  /** Where the person is standing: the photos taken from now on start in this room. */
  setRoom(roomId: string | null) { this.set({ roomId }); }
  spaces() { return Math.max(0, WALK_LIMIT - this.state.items.filter(i => i.stage !== 'added').length); }
  setOnline(online: boolean) { this.online = online; if (online && !this.state.checked) void this.reopen(); void this.pump(); }

  /**
   * Labels read before the app was closed (or added one at a time) and not dealt with since. The server keeps them; the photo stays in Home Records
   * and only the reading comes back. Reads only, in turn with the steps, so a label being added or removed is never brought back by an older list.
   */
  reopen(): Promise<void> {
    const enough = this.state.checked ? undefined : setTimeout(() => { if (!this.gone) this.set({ checked: true }); }, LOOK_MS);
    return this.inTurn(async () => {
      try {
        const waiting = await this.deps.api.labelsWaiting(this.propertyId);
        const here = new Set(this.state.items.map(i => i.view?.recordId));
        const missing = waiting.filter(id => !here.has(id)).slice(0, this.spaces());
        // Settled somewhere else since: no longer something to check here, unless the person has started changing it.
        const settled = this.state.items.filter(i => i.stage === 'ready' && !i.photo && i.view && !waiting.includes(i.view.recordId) && !Object.keys(i.edits).length);
        const views = await Promise.all([...missing, ...settled.map(i => i.view!.recordId)].map(id => this.deps.api.view(this.propertyId, id).catch(() => null)));
        if (this.gone) return;
        const over = new Set(settled.filter((_, n) => { const now = views[missing.length + n]; return now && (now.state !== 'REVIEW' || now.labelDraft?.status !== 'DRAFT'); }).map(i => i.id));
        const back = views.slice(0, missing.length).flatMap((view): WalkItem[] => {
          if (view?.state !== 'REVIEW' || view.labelDraft?.status !== 'DRAFT') return [];
          const id = this.deps.newId();
          this.work.set(id, { retry: null, revision: null, file: null, picked: null });
          return [{ id, stage: 'ready', photo: null, roomId: view.labelDraft.roomId, view, edits: {}, message: null, canResend: false, final: false }];
        });
        over.forEach(id => this.work.delete(id));
        if (back.length || over.size) this.set({ items: [...back, ...this.state.items.filter(i => !over.has(i.id))] });
      } catch { /* Not being able to look is not worth a message: nothing is lost, and it is looked for again next time. */ }
      if (!this.gone && !this.state.checked) this.set({ checked: true });
    }).finally(() => clearTimeout(enough));
  }

  add(files: PickedFile[]) {
    const items = files.slice(0, this.spaces()).map((file): WalkItem => {
      const id = this.deps.newId();
      this.work.set(id, { retry: null, revision: null, file: null, picked: file });
      return { id, stage: 'waiting', photo: file.uri, roomId: this.state.roomId, view: null, edits: {}, message: null, canResend: false, final: false };
    });
    if (!items.length) return;
    this.set({ items: [...this.state.items, ...items] });
    void this.pump();
  }

  edit(id: string, key: string, value: string) { const i = this.item(id); if (i?.stage === 'ready') this.patch(id, { edits: { ...i.edits, [key]: value } }); }
  moveTo(id: string, roomId: string | null) { const i = this.item(id); if (i && !['adding', 'added', 'removing'].includes(i.stage)) this.patch(id, { roomId }); }

  /** After a known failure. An unknown outcome is checked first (`check`). */
  retry(id: string) { const i = this.item(id); if (i?.stage === 'failed' && !i.final) { this.patch(id, { stage: 'waiting', message: null }); void this.pump(); } }

  /** Added items leave the list once the person has seen them. */
  tidy() {
    const added = this.state.items.filter(i => i.stage === 'added').map(i => i.id);
    if (added.length) { added.forEach(id => this.work.delete(id)); this.set({ items: this.state.items.filter(i => i.stage !== 'added') }); }
  }

  /** One request at a time. What the person presses waits for the photo being read, not for the ones after it. */
  private inTurn(work: () => Promise<void>): Promise<void> {
    this.lane = this.lane.then(() => (this.gone ? undefined : work())).catch(() => undefined);
    return this.lane;
  }

  /** The next photo that has not been kept or read yet. An upload with an unknown outcome holds back the uploads after it, never the reads. */
  private next() {
    const held = this.state.items.some(i => i.stage === 'unsure' && this.work.get(i.id)?.retry?.type === 'upload');
    return this.state.items.find(i => i.stage === 'waiting' && (i.view || !held));
  }

  private async pump() {
    if (this.pumping || this.gone) return;
    this.pumping = true;
    try {
      while (!this.gone && this.online && this.next()) {
        await this.inTurn(async () => {
          const item = this.online ? this.next() : undefined;
          if (item) await (item.view ? this.read(item) : this.keep(item)).catch(() => this.patch(item.id, { stage: 'failed', message: 'That didn’t work. Try again.' }));
        });
      }
    } finally { this.pumping = false; }
  }

  private async keep(item: WalkItem) {
    const work = this.work.get(item.id)!;
    this.patch(item.id, { stage: 'saving', message: null });
    if (!work.file) {
      try {
        work.file = await prepareUpload(work.picked!, this.deps.media);
      } catch (error) {
        this.patch(item.id, { stage: 'failed', final: true, photo: null, message: error instanceof UploadRejected ? error.message : 'That photo could not be used.' });
        return;
      }
      if (this.gone) return this.drop(item.id);
      this.patch(item.id, { photo: work.file.uri });
    }
    const input: UploadInput = { propertyId: this.propertyId, file: work.file, sensitivity: 'STANDARD', operationId: this.deps.newId() };
    await this.send(item.id, { type: 'upload', input }, () => uploadIntake(this.deps.api, input));
  }

  private read(item: WalkItem) {
    this.patch(item.id, { stage: 'reading', message: null });
    return this.step(item.id, { path: 'analyze', method: 'POST' }, { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false }, 'ready');
  }

  private async step(id: string, step: IntakeStep, body: Record<string, unknown>, done: 'ready' | 'added' | 'removed') {
    const view = this.item(id)?.view;
    const work = this.work.get(id);
    if (!view || !work) return;
    if (!work.revision) {
      const bound = await bindView(this.deps.api, this.propertyId, view.recordId).catch(() => null);
      if (!bound) return this.stuck(id, 'We couldn’t check the latest version of this photo. Try again.');
      work.revision = bound.revision;
      // Read with a draft in between: what the person checked may not be what is there now.
      if (view.labelDraft && JSON.stringify(bound.view.labelDraft?.fields) !== JSON.stringify(view.labelDraft.fields)) {
        this.patch(id, { view: bound.view });
        return this.stuck(id, CHANGED_MESSAGE);
      }
    }
    const input: StepInput = { propertyId: this.propertyId, recordId: view.recordId, step, body, operationId: this.deps.newId(), expectedRevision: work.revision };
    await this.send(id, { type: 'step', input, done }, () => runIntakeStep(this.deps.api, input));
  }

  /** Back to where the person can act on it, saying why. */
  private stuck(id: string, message: string) {
    this.patch(id, { stage: this.item(id)?.view?.labelDraft?.status === 'DRAFT' ? 'ready' : 'failed', message });
    this.deps.haptics.failed();
  }

  private async send(id: string, retry: Pending, request: () => Promise<IntakeOutcome>) {
    const { operationId } = retry.input;
    const saved = !this.accountId ? 'failed' : await this.deps.pending.save({
      operationId, kind: retry.type, accountId: this.accountId, propertyId: this.propertyId,
      resourceId: retry.type === 'step' ? retry.input.recordId : null, operation: retry.type === 'step' ? retry.input.step.path : 'upload',
      ...(retry.type === 'step' ? { expectedRevision: retry.input.expectedRevision } : {}), createdAt: Date.now(),
    });
    if (saved !== 'saved') return this.stuck(id, saved === 'outstanding' ? STILL_OUTSTANDING : NOT_SAVED);
    await this.settle(id, retry, request);
  }

  private async settle(id: string, retry: Pending, request: () => Promise<IntakeOutcome>) {
    const { operationId } = retry.input;
    this.flying = operationId;
    const raw = await request().catch((): IntakeOutcome => ({ kind: 'unresolved' }));
    this.flying = null;
    const known = raw.kind !== 'pending' && raw.kind !== 'unresolved';
    if (known) void this.deps.pending.remove(operationId);
    if (this.gone) {
      if (!known) this.deps.pending.release(operationId);
      return this.drop(id);
    }
    const work = this.work.get(id);
    if (!work || !this.item(id)) return;
    if (!known) {
      work.retry = retry;
      this.patch(id, { stage: 'unsure', canResend: raw.kind === 'unresolved', message: raw.kind === 'unresolved' ? UNRESOLVED_MESSAGE : PENDING_MESSAGE });
      this.deps.haptics.failed();
      return;
    }
    work.retry = null;
    const outcome = await bindIntakeOutcome(this.deps.api, this.propertyId, raw);
    if (this.gone) return this.drop(id);
    if (outcome.kind === 'gone') {
      this.patch(id, { stage: 'failed', final: true, view: null, message: 'That photo is no longer available.' });
      this.deps.haptics.failed();
      return;
    }
    if (outcome.kind === 'pending' || outcome.kind === 'unresolved') return;
    if (outcome.view) { work.revision = outcome.revision ?? null; this.patch(id, { view: outcome.view }); }
    if (outcome.kind !== 'view') return this.stuck(id, outcome.kind === 'changed' ? CHANGED_MESSAGE : outcome.message);
    this.place(id, outcome.view, retry);
  }

  /** Where an accepted step leaves the photo. */
  private place(id: string, view: AskIntakeView, retry: Pending) {
    if (retry.type === 'step' && retry.done === 'removed') { void this.forget(id); return; }
    if (retry.type === 'upload' && this.state.items.some(i => i.id !== id && i.view?.recordId === view.recordId)) {
      this.patch(id, { stage: 'failed', final: true, view: null, message: 'This is the same photo as another one here.' });
      return;
    }
    if (view.result) {
      this.patch(id, { stage: 'added', message: retry.type === 'step' && retry.done === 'added' ? null : 'This label was already in your inventory.' });
      void this.dropPhoto(id);
    } else if (view.labelDraft?.status === 'DRAFT') {
      this.patch(id, { stage: 'ready', message: null, ...(view.labelDraft.roomId && !this.item(id)?.roomId ? { roomId: view.labelDraft.roomId } : {}) });
    } else if (view.state === 'UPLOADED' || view.labelDraft) {
      // Kept but not read yet, or its earlier draft was rejected. A reading that produced no draft is not asked for again on its own.
      if (retry.type === 'upload') this.patch(id, { stage: 'waiting' });
      else this.stuck(id, 'This label could not be read. Try again, or remove it.');
    } else {
      this.patch(id, { stage: 'failed', final: true, view: null, message: view.state === 'DISCARDED' ? 'This photo is in your Home Records trash. Take a new one.' : 'This photo is already kept in your Home Records as another kind of file.' });
    }
  }

  /** Look up a request whose answer was lost, under its own ID. */
  check(id: string) { return this.again(id, r => (r.type === 'upload' ? checkUpload(this.deps.api, r.input) : checkStep(this.deps.api, r.input))); }
  /** The person chose to send the same request again. */
  resend(id: string) { return this.item(id)?.canResend ? this.again(id, r => (r.type === 'upload' ? resendUpload(this.deps.api, r.input) : resendStep(this.deps.api, r.input))) : Promise.resolve(); }

  private again(id: string, request: (retry: Pending) => Promise<IntakeOutcome>) {
    const retry = this.work.get(id)?.retry;
    if (!retry || this.item(id)?.stage !== 'unsure') return Promise.resolve();
    this.patch(id, { stage: retry.type === 'upload' ? 'saving' : retry.done === 'ready' ? 'reading' : retry.done === 'added' ? 'adding' : 'removing', message: null });
    return this.inTurn(() => this.settle(id, retry, () => request(retry))).then(() => { void this.pump(); });
  }

  /** Not kept yet: gone at once. Kept: moved to the Home Records trash, where it stays 30 days. */
  async remove(id: string) {
    const item = this.item(id);
    if (!item || ['saving', 'reading', 'adding', 'added', 'removing', 'unsure'].includes(item.stage)) return;
    if (!item.view) return this.forget(id);
    this.patch(id, { stage: 'removing', message: null });
    await this.inTurn(() => this.step(id, { path: 'discard', method: 'POST' }, {}, 'removed'));
  }

  /** Everything read and filled in goes into the inventory: the person's changes are saved to the draft, then it is confirmed. */
  async addAll() {
    const ids = this.state.items.filter(addable).map(i => i.id);
    if (this.state.adding || !this.online || !ids.length) return;
    // At once, for all of them: what is added is what was on screen when the button was pressed.
    this.set({ adding: true, items: this.state.items.map(i => (ids.includes(i.id) ? { ...i, stage: 'adding', message: null } : i)) });
    await this.inTurn(async () => {
      for (const id of ids) {
        if (this.gone) return;
        if (this.online) await this.addOne(id);
        else this.patch(id, { stage: 'ready' });
      }
    });
    if (this.gone) return;
    this.set({ adding: false });
    if (ids.some(id => this.item(id)?.stage === 'added')) this.deps.haptics.done();
  }

  private async addOne(id: string) {
    const item = this.item(id);
    if (!item?.view?.labelDraft) return;
    const patch = changesOf(item);
    if (patch) {
      await this.step(id, { path: 'label', method: 'PATCH' }, patch, 'ready');
      // Anything but a saved draft stops here, with its message on the card.
      const after = this.item(id);
      if (after?.stage !== 'ready' || after.message) return;
      this.patch(id, { stage: 'adding' });
    }
    await this.step(id, { path: 'label/confirm', method: 'POST' }, {}, 'added');
  }

  private async dropPhoto(id: string) {
    const work = this.work.get(id);
    const uri = work?.file?.uri ?? work?.picked?.uri;
    if (work) { work.file = null; work.picked = null; }
    if (this.item(id)) this.patch(id, { photo: null });
    if (uri) await this.deps.media.remove(uri).catch(() => undefined);
  }
  private async forget(id: string) { await this.dropPhoto(id); this.work.delete(id); this.set({ items: this.state.items.filter(i => i.id !== id) }); }
  private async drop(id: string) { await this.dropPhoto(id); this.work.delete(id); }

  /** The home or account changed. What was sent and not settled goes to launch reconciliation; photos not sent are let go. */
  dispose() {
    this.gone = true;
    this.listeners.clear();
    for (const [id, work] of [...this.work]) {
      if (work.retry && work.retry.input.operationId !== this.flying) this.deps.pending.release(work.retry.input.operationId);
      const stage = this.item(id)?.stage;
      // One on the wire still needs its file; it is dropped when that returns.
      if (stage !== 'saving') void this.drop(id);
    }
  }
}

/** A field as the person sees it: their own words, else the reading. */
export function valueOf(item: WalkItem, key: string): string {
  const draft = item.view?.labelDraft;
  return item.edits[key] ?? (key === 'name' ? draft?.name : draft?.fields.find(f => f.key === key)?.value) ?? '';
}

export const addable = (item: WalkItem) =>
  item.stage === 'ready' && ['name', ...(item.view?.labelDraft?.fields.map(f => f.key) ?? [])].some(key => valueOf(item, key).trim());

/** What to save on the draft first; null when the draft already says it. */
export function changesOf(item: WalkItem): Record<string, string | null> | null {
  const draft = item.view?.labelDraft;
  if (!draft) return null;
  const patch: Record<string, string | null> = {};
  for (const key of ['name', ...draft.fields.map(f => f.key)]) {
    const was = (key === 'name' ? draft.name : draft.fields.find(f => f.key === key)?.value) ?? '';
    const now = valueOf(item, key).trim();
    if (now !== was.trim()) patch[key] = now || null;
  }
  if ((item.roomId ?? null) !== (draft.roomId ?? null)) patch.roomId = item.roomId;
  return Object.keys(patch).length ? patch : null;
}

export const titleOf = (item: WalkItem) => valueOf(item, 'name').trim() || [valueOf(item, 'manufacturer'), valueOf(item, 'modelNumber')].map(v => v.trim()).filter(Boolean).join(' ');
