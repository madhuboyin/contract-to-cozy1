// apps/frontend/src/app/(dashboard)/dashboard/components/inventory/RoomScanModal.tsx
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  startRoomScanAi,
  listInventoryDraftsFiltered,
  bulkConfirmInventoryDrafts,
  bulkDismissInventoryDrafts,
  updateInventoryDraft,
} from '../../inventory/inventoryApi';
import { ROOM_SCAN_CATEGORY_OPTIONS, type RoomScanCategoryOption } from '@/lib/config/inventoryConfig';

type Props = {
  open: boolean;
  onClose: () => void;
  propertyId: string;
  roomId: string;
  roomName?: string | null;
  initialSessionId?: string | null;
  onCompleted?: (sessionId: string) => void;
};

const MAX_ROOM_PHOTOS = 10;

// What to capture depends on the room: living-room advice ("entertainment wall, seating area") in a kitchen was wrong (browser re-run 2026-12-15).
function roomSurfacesTip(roomName: string | null | undefined): string {
  const name = String(roomName || '').toLowerCase();
  if (/kitchen|pantry/.test(name)) return 'Include major surfaces: counters, the range and refrigerator, the sink, cabinets.';
  if (/bath|powder/.test(name)) return 'Include the vanity, toilet, tub or shower, and the exhaust fan.';
  if (/bed|nursery/.test(name)) return 'Include the bed wall, dressers, closet, and any window units.';
  if (/laundry|utility|mud/.test(name)) return 'Include the washer and dryer, the water heater or sink, and shelving.';
  if (/garage|shop/.test(name)) return 'Include the door opener, workbench, storage, and any freezer or water heater.';
  if (/basement|attic|mechanical/.test(name)) return 'Include the furnace, water heater, electrical panel, and storage.';
  if (/office|study|den/.test(name)) return 'Include the desk, electronics, shelving, and storage.';
  if (/dining/.test(name)) return 'Include the table, sideboard, lighting, and storage.';
  return 'Include major surfaces: entertainment wall, seating area, storage.';
}

function safeArray(v: any): any[] {
  return Array.isArray(v) ? v : [];
}

export default function RoomScanModal({
  open,
  onClose,
  propertyId,
  roomId,
  roomName,
  initialSessionId,
  onCompleted,
}: Props) {
  // ✅ ALL HOOKS MUST BE ABOVE ANY CONDITIONAL RETURNS
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Phase 2 UX toggles
  const [includeDuplicates, setIncludeDuplicates] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<RoomScanCategoryOption>('OTHER');

  // Phase 3 placeholders (safe even if not used yet)
  const [scanImages, setScanImages] = useState<any[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);

  // ✅ useMemo MUST NOT be inside conditionals
  const selectedIds = useMemo(
    () => Object.entries(selected).filter(([, v]) => v).map(([k]) => k),
    [selected]
  );

  const draftsById = useMemo(() => {
    const m: Record<string, any> = {};
    for (const d of drafts) if (d?.id) m[d.id] = d;
    return m;
  }, [drafts]);

  const effectiveSelectedIds = useMemo(() => {
    if (includeDuplicates) return selectedIds;
    return selectedIds.filter((id) => !draftsById[id]?.duplicateOfItemId);
  }, [selectedIds, includeDuplicates, draftsById]);

  const grouped = useMemo(() => {
    const groups = new Map<string, any[]>();
    for (const d of drafts) {
      const key = String(d?.groupLabel || d?.groupKey || 'Detected items');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(d);
    }
    return Array.from(groups.entries()).map(([label, items]) => ({
      label,
      items: items.sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || ''))),
    }));
  }, [drafts]);

  // ✅ effects also must not be conditional
  useEffect(() => {
    if (!open) return;
    if (!initialSessionId) return;

    if (!sessionId) {
      setSessionId(initialSessionId);
      loadDraftsForSession(initialSessionId).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialSessionId]);

  function resetAll() {
    setFiles([]);
    setBusy(false);
    setSessionId(null);
    setDrafts([]);
    setSelected({});
    setError(null);
    setIncludeDuplicates(false);
    setEditingId(null);
    setEditName('');
    setEditCategory('OTHER');

    // Phase 3
    setScanImages([]);
    setActiveDraftId(null);
  }

  function defaultSelectedForDraft(row: any): boolean {
    if (typeof row?.autoSelected === 'boolean') return row.autoSelected;
    const conf = Number(row?.confidenceJson?.name ?? 0.65);
    return conf >= 0.7;
  }

  async function loadDraftsForSession(sid: string) {
    const rows = await listInventoryDraftsFiltered(propertyId, { scanSessionId: sid });
    const list = safeArray(rows);

    setDrafts(list);

    const next: Record<string, boolean> = {};
    for (const row of list) {
      if (!row?.id) continue;

      const isDuplicate = !!row?.duplicateOfItemId;
      const auto = defaultSelectedForDraft(row);

      next[row.id] = isDuplicate ? false : auto;
    }
    setSelected(next);
  }

  async function runScan() {
    setError(null);
    if (files.length < 3 || files.length > 10) {
      setError('Choose 3–10 room photos before starting the scan.');
      return;
    }
    const unsupported = files.find((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type));
    if (unsupported) {
      setError(`“${unsupported.name}” is not a supported room photo. Use JPEG, PNG, or WEBP.`);
      return;
    }
    setBusy(true);

    try {
      const result = await startRoomScanAi(propertyId, roomId, files);

      const sid = (result as any)?.sessionId;
      if (!sid || typeof sid !== 'string') {
        throw new Error('Room scan did not return a sessionId (response shape mismatch)');
      }

      setSessionId(sid);

      // Phase 3 optional inline images
      setScanImages(safeArray((result as any)?.images));

      if ((result as any)?.status === 'FAILED') {
        const warning = (result as any)?.warning;
        setDrafts([]);
        setSelected({});
        setError(
          typeof warning?.message === 'string'
            ? warning.message
            : 'Your photos were accepted, but AI analysis is temporarily unavailable. Please try the scan again.'
        );
        return;
      }

      const inlineDrafts = safeArray((result as any)?.drafts);
      if (inlineDrafts.length > 0) {
        setDrafts(inlineDrafts);

        const next: Record<string, boolean> = {};
        for (const row of inlineDrafts) {
          if (!row?.id) continue;
          const isDuplicate = !!row?.duplicateOfItemId;
          const auto = defaultSelectedForDraft(row);
          next[row.id] = isDuplicate ? false : auto;
        }
        setSelected(next);
      } else {
        await loadDraftsForSession(sid);
      }
    } catch (e: any) {
      console.error('[room-scan] failed', e);
      setError(e?.message || 'Room scan failed');
    } finally {
      setBusy(false);
    }
  }

  async function confirmSelected() {
    setBusy(true);
    setError(null);
    try {
      await bulkConfirmInventoryDrafts(propertyId, effectiveSelectedIds);
      if (sessionId) onCompleted?.(sessionId);
      onClose();
      resetAll();
    } catch (e: any) {
      setError(e?.message || 'Bulk confirm failed');
    } finally {
      setBusy(false);
    }
  }

  async function dismissSelected() {
    setBusy(true);
    setError(null);
    try {
      await bulkDismissInventoryDrafts(propertyId, effectiveSelectedIds);

      if (!sessionId) return;
      await loadDraftsForSession(sessionId);
    } catch (e: any) {
      setError(e?.message || 'Bulk dismiss failed');
    } finally {
      setBusy(false);
    }
  }

  function beginEdit(d: any) {
    setEditingId(d.id);
    setEditName(String(d?.name || ''));
    setEditCategory(String(d?.category || 'OTHER') as RoomScanCategoryOption);
  }

  async function saveEdit(draftId: string) {
    setBusy(true);
    setError(null);
    try {
      await updateInventoryDraft(propertyId, draftId, {
        name: editName,
        category: editCategory,
      });

      if (sessionId) await loadDraftsForSession(sessionId);
      setEditingId(null);
    } catch (e: any) {
      setError(e?.message || 'Failed to update draft');
    } finally {
      setBusy(false);
    }
  }

  // ✅ CRITICAL: do NOT place this return before hooks.
  if (!open) return null;

  const dupCount = drafts.filter((d) => !!d?.duplicateOfItemId).length;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4 pt-[max(1rem,env(safe-area-inset-top))]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="room-scan-modal-title"
    >
      <div className="w-full max-w-3xl rounded-2xl bg-white shadow-xl border border-black/10">
        <div className="p-4 border-b border-black/10 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div id="room-scan-modal-title" className="text-lg font-semibold truncate">AI Scan Room</div>
            <div className="text-sm opacity-70 truncate">
              {roomName ? roomName : 'Room'} · Upload 3–10 photos from different angles.
            </div>
          </div>

          <button
            onClick={() => {
              resetAll();
              onClose();
            }}
            className="rounded-xl px-3 py-2 text-sm border border-black/10 hover:bg-black/5"
            disabled={busy}
          >
            Close
          </button>
        </div>

        <div className="p-4 space-y-3">
          {error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
          ) : null}

          {!sessionId ? (
            <>
              <div className="rounded-xl border border-black/10 bg-black/[0.02] p-3 text-sm">
                <div className="font-medium">Tips</div>
                <ul className="list-disc ml-5 mt-1 opacity-80 space-y-1">
                  <li>Stand near the doorway and capture corners.</li>
                  <li>{roomSurfacesTip(roomName)}</li>
                  <li>Avoid extreme zoom; use wide shots.</li>
                </ul>
              </div>

              <div className="flex items-center justify-between gap-3 flex-wrap">
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  capture="environment"
                  onChange={(e) => {
                    const next = Array.from(e.target.files || []);
                    const all = [...files, ...next];
                    const combined = all.slice(0, MAX_ROOM_PHOTOS);
                    // Photos past the limit used to vanish without a word.
                    setNotice(all.length > MAX_ROOM_PHOTOS ? `A scan uses up to ${MAX_ROOM_PHOTOS} photos, so ${all.length - MAX_ROOM_PHOTOS === 1 ? 'the last photo was' : `the last ${all.length - MAX_ROOM_PHOTOS} photos were`} left out.` : null);
                    const unsupported = combined.find((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type));
                    if (unsupported) {
                      setError(`“${unsupported.name}” is not a supported room photo. Use JPEG, PNG, or WEBP.`);
                      return;
                    }
                    setError(null);
                    setFiles(combined);
                  }}
                  className="text-sm"
                  disabled={busy}
                />

                <button
                  onClick={runScan}
                  disabled={busy || files.length < 3 || files.length > 10}
                  className="rounded-xl px-4 py-2 text-sm font-medium border border-black/10 hover:bg-black/5 disabled:opacity-50"
                >
                  {busy ? 'Scanning…' : `Scan (${files.length || 0} photo${files.length === 1 ? '' : 's'})`}
                </button>
              </div>
              {notice ? <p role="status" className="text-sm text-amber-800">{notice}</p> : null}
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-xs opacity-70 flex-wrap">
                <span className="rounded-full border border-black/10 px-2 py-1">
                  Session: {sessionId.slice(0, 8)}…
                </span>
                <span className="rounded-full border border-black/10 px-2 py-1">Drafts: {drafts.length}</span>

                {dupCount > 0 ? (
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-amber-800">
                    {dupCount} possible duplicate{dupCount === 1 ? '' : 's'}
                  </span>
                ) : null}

                <span className="ml-auto rounded-full border border-black/10 px-2 py-1">
                  Selected: {effectiveSelectedIds.length}
                </span>
              </div>

              {error ? (
                <button
                  type="button"
                  onClick={() => {
                    // Scans the photos already chosen in one step, rather than returning to the picker for a second click.
                    setSessionId(null);
                    setDrafts([]);
                    setSelected({});
                    setScanImages([]);
                    setError(null);
                    void runScan();
                  }}
                  disabled={busy}
                  className="rounded-xl px-4 py-2 text-sm font-medium border border-black/10 hover:bg-black/5 disabled:opacity-50"
                >
                  Try these photos again
                </button>
              ) : null}

              {dupCount > 0 ? (
                <label className="flex items-center gap-2 text-sm rounded-xl border border-black/10 p-3">
                  <input
                    type="checkbox"
                    checked={includeDuplicates}
                    onChange={(e) => setIncludeDuplicates(e.target.checked)}
                  />
                  <span className="font-medium">Include duplicates</span>
                  <span className="opacity-70">
                    (By default, possible duplicates are not selected to avoid double-adding.)
                  </span>
                </label>
              ) : null}

              <div className="max-h-[45dvh] overflow-auto overscroll-contain rounded-xl border border-black/10">
                {drafts.length === 0 ? (
                  <div className="p-4 text-sm opacity-70">No drafts created.</div>
                ) : (
                  <div className="divide-y divide-black/10">
                    {grouped.map((g) => (
                      <div key={g.label}>
                        <div className="px-3 py-2 text-xs tracking-normal opacity-60 bg-black/[0.02] border-b border-black/10">
                          {g.label} · {g.items.length}
                        </div>

                        <div className="divide-y divide-black/10">
                          {g.items.map((d: any) => {
                            const conf = Number(d?.confidenceJson?.name ?? 0.65);
                            const low = conf < 0.7;
                            const isDup = !!d?.duplicateOfItemId;

                            const checked = !!selected[d.id];
                            const disabled = busy || (!includeDuplicates && isDup);

                            const isEditing = editingId === d.id;

                            return (
                              <div
                                key={d.id}
                                className="p-3 hover:bg-black/[0.02]"
                                onClick={() => setActiveDraftId(d.id)}
                              >
                                <div className="flex items-start gap-3">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={disabled}
                                    onChange={(e) => setSelected((m) => ({ ...m, [d.id]: e.target.checked }))}
                                    className="mt-1"
                                    onClick={(e) => e.stopPropagation()}
                                  />

                                  <div className="min-w-0 flex-1">
                                    {!isEditing ? (
                                      <>
                                        <div className="font-medium truncate">
                                          {d.name || 'New item'}
                                          {isDup ? (
                                            <span className="ml-2 text-xs rounded-full px-2 py-0.5 border border-amber-200 bg-amber-50 text-amber-800">
                                              Possible duplicate
                                            </span>
                                          ) : null}
                                        </div>

                                        <div className="text-xs opacity-70 mt-0.5">
                                          Category: <span className="font-medium">{d.category || '—'}</span> · Confidence:{' '}
                                          <span className={low ? 'font-medium text-amber-700' : 'font-medium'}>
                                            {Math.round(conf * 100)}%
                                          </span>
                                          {typeof d?.autoSelected === 'boolean' ? (
                                            <span className="ml-2 opacity-70">
                                              · Auto-select: <span className="font-medium">{d.autoSelected ? 'Yes' : 'No'}</span>
                                            </span>
                                          ) : null}
                                          {isDup && d?.duplicateReason ? (
                                            <span className="ml-2 opacity-70">
                                              · Reason: <span className="font-medium">{String(d.duplicateReason)}</span>
                                            </span>
                                          ) : null}
                                        </div>
                                      </>
                                    ) : (
                                      <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                          <div className="rounded-xl border border-black/10 bg-white px-3 py-2">
                                            <div className="text-xs tracking-normal opacity-60">Name</div>
                                            <input
                                              value={editName}
                                              onChange={(e) => setEditName(e.target.value)}
                                              className="mt-1 w-full text-sm bg-transparent outline-none"
                                            />
                                          </div>

                                          <div className="rounded-xl border border-black/10 bg-white px-3 py-2">
                                            <div className="text-xs tracking-normal opacity-60">Category</div>
                                            <select
                                              value={editCategory}
                                              onChange={(e) => setEditCategory(e.target.value as RoomScanCategoryOption)}
                                              className="mt-1 w-full text-sm bg-transparent outline-none"
                                            >
                                              {ROOM_SCAN_CATEGORY_OPTIONS.map((c) => (
                                                <option key={c} value={c}>
                                                  {c}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                        </div>

                                        <div className="flex items-center gap-2">
                                          <button
                                            onClick={() => saveEdit(d.id)}
                                            disabled={busy || !editName.trim()}
                                            className="rounded-xl px-3 py-2 text-sm border border-black/10 hover:bg-black/5 disabled:opacity-50"
                                          >
                                            Save
                                          </button>
                                          <button
                                            onClick={() => setEditingId(null)}
                                            disabled={busy}
                                            className="rounded-xl px-3 py-2 text-sm border border-black/10 hover:bg-black/5 disabled:opacity-50"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>

                                  {!isEditing ? (
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        beginEdit(d);
                                      }}
                                      disabled={busy}
                                      className="rounded-xl px-3 py-2 text-sm border border-black/10 hover:bg-black/5 disabled:opacity-50"
                                    >
                                      Edit
                                    </button>
                                  ) : null}
                                </div>

                                {!includeDuplicates && isDup ? (
                                  <div className="mt-2 text-xs text-amber-800 rounded-xl border border-amber-200 bg-amber-50 p-2">
                                    This looks like an item already in this room. Turn on “Include duplicates” to select it anyway.
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  onClick={dismissSelected}
                  disabled={busy || effectiveSelectedIds.length === 0}
                  className="rounded-xl px-4 py-2 text-sm border border-black/10 hover:bg-black/5 disabled:opacity-50"
                >
                  Dismiss selected
                </button>

                <button
                  onClick={confirmSelected}
                  disabled={busy || effectiveSelectedIds.length === 0}
                  className="rounded-xl px-4 py-2 text-sm font-medium border border-black/10 hover:bg-black/5 disabled:opacity-50"
                >
                  Add selected to inventory
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
