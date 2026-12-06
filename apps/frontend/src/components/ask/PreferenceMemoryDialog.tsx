'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { api } from '@/lib/api/client';
import type { AskPreferenceCategory, AskPreferenceMemory, AskPreferenceMemoryItem } from '@/features/ask/types';

const CATEGORY_LABELS: Record<AskPreferenceCategory, string> = {
  DIY_HIRE: 'DIY vs. hire a pro',
  BUDGET_THRESHOLD: 'Budget threshold',
  PLANNING_HORIZON: 'Planning horizon',
  COMMUNICATION: 'Communication style',
  PREFERRED_VENDOR: 'Preferred vendor',
  ACCESSIBILITY: 'Accessibility need',
  RISK_TOLERANCE: 'Risk tolerance',
};

function formatPreferenceValue(item: AskPreferenceMemoryItem): string {
  const entries = Object.entries(item.valueJson ?? {});
  if (!entries.length) return 'Saved';
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(', ');
}

export function PreferenceMemoryDialog({
  open,
  onOpenChange,
  propertyId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propertyId?: string | null;
}) {
  const [memory, setMemory] = useState<AskPreferenceMemory>({ enabled: false, items: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<AskPreferenceCategory>('COMMUNICATION');
  const [styleValue, setStyleValue] = useState<'CONCISE' | 'STANDARD' | 'DETAILED'>('CONCISE');
  const [diyValue, setDiyValue] = useState<'DIY' | 'HIRE' | 'ASK_EACH_TIME'>('ASK_EACH_TIME');
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    void api.getAskPreferences()
      .then((res) => {
        if (!active) return;
        if (res.success && res.data) setMemory(res.data);
        else setError('Could not load saved preferences.');
      })
      .catch(() => { if (active) setError('Could not load saved preferences.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open]);

  if (!open) return null;

  async function toggleEnabled() {
    setBusy(true);
    setError(null);
    try {
      const next = !memory.enabled;
      const res = await api.setAskPreferencesEnabled(next);
      if (res.success && res.data) setMemory((prev) => ({ ...prev, enabled: res.data.enabled }));
      else setError('Could not update preference memory setting.');
    } catch {
      setError('Could not update preference memory setting.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const value: Record<string, unknown> = category === 'DIY_HIRE' ? { preference: diyValue } : { style: styleValue };
    try {
      if (editingId) {
        const res = await api.updateAskPreference(editingId, value);
        if (res.success && res.data?.item) {
          setMemory((prev) => ({
            ...prev,
            items: prev.items.map((item) => (item.id === editingId ? res.data.item : item)),
          }));
          setEditingId(null);
        } else {
          setError('Could not update preference.');
        }
      } else {
        const res = await api.saveAskPreference({ category, value, propertyId: propertyId ?? null, explicitConsent: true });
        if (res.success && res.data?.item) {
          setMemory((prev) => ({ enabled: true, items: [res.data.item, ...prev.items] }));
        } else {
          setError('Could not save preference.');
        }
      }
    } catch {
      setError('Could not save preference.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteAskPreference(id);
      if (res.success) setMemory((prev) => ({ ...prev, items: prev.items.filter((item) => item.id !== id) }));
      else setError('Could not delete preference.');
    } catch {
      setError('Could not delete preference.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAll() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteAllAskPreferences();
      if (res.success) setMemory({ enabled: false, items: [] });
      else setError('Could not clear preferences.');
    } catch {
      setError('Could not clear preferences.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="ask-preferences-title" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-teal-700" aria-hidden="true" />
            <h2 id="ask-preferences-title" className="text-base font-semibold text-slate-950">Ask Cozy preferences</h2>
          </div>
          <button type="button" aria-label="Close preferences" onClick={() => onOpenChange(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-5 text-slate-600">
          Preferences are opt-in, disclosed when used, and never overwrite your home records. You can pause, edit, or delete them at any time.
        </p>

        <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div>
            <p className="text-sm font-medium text-slate-900">Use saved preferences in Ask</p>
            <p className="text-xs text-slate-600">{memory.enabled ? 'Enabled for future answers' : 'Paused — saved items are not used'}</p>
          </div>
          <button type="button" role="switch" aria-checked={memory.enabled} disabled={busy || loading} onClick={() => void toggleEnabled()} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50">
            {memory.enabled ? 'Pause' : 'Enable'}
          </button>
        </div>

        {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

        <form onSubmit={(e) => void handleSave(e)} className="mt-4 space-y-2.5 rounded-xl border border-slate-200 p-3">
          <p className="text-xs font-semibold text-slate-700">{editingId ? 'Edit saved preference' : 'Add an explicit preference'}</p>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Preference category" value={category} disabled={Boolean(editingId) || busy} onChange={(e) => setCategory(e.target.value as AskPreferenceCategory)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
              <option value="COMMUNICATION">{CATEGORY_LABELS.COMMUNICATION}</option>
              <option value="DIY_HIRE">{CATEGORY_LABELS.DIY_HIRE}</option>
            </select>
            {category === 'COMMUNICATION' ? (
              <select aria-label="Communication style" value={styleValue} disabled={busy} onChange={(e) => setStyleValue(e.target.value as 'CONCISE' | 'STANDARD' | 'DETAILED')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
                <option value="CONCISE">Concise</option>
                <option value="STANDARD">Standard</option>
                <option value="DETAILED">Detailed</option>
              </select>
            ) : (
              <select aria-label="DIY preference" value={diyValue} disabled={busy} onChange={(e) => setDiyValue(e.target.value as 'DIY' | 'HIRE' | 'ASK_EACH_TIME')} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
                <option value="DIY">Prefer DIY</option>
                <option value="HIRE">Prefer hiring a pro</option>
                <option value="ASK_EACH_TIME">Ask each time</option>
              </select>
            )}
            <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
              {editingId ? 'Save change' : 'Save preference'}
            </button>
            {editingId && <button type="button" onClick={() => setEditingId(null)} className="rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100">Cancel</button>}
          </div>
        </form>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saved items ({memory.items.length})</h3>
            {memory.items.length > 0 && (
              <button type="button" disabled={busy} onClick={() => void handleDeleteAll()} className="text-xs font-medium text-rose-700 hover:underline disabled:opacity-50">
                Delete all
              </button>
            )}
          </div>
          {loading ? (
            <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading preferences…</p>
          ) : memory.items.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">No saved preferences yet.</p>
          ) : (
            <ul className="mt-2 max-h-48 space-y-2 overflow-y-auto">
              {memory.items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">{CATEGORY_LABELS[item.category] ?? item.category}</p>
                    <p className="truncate text-slate-600">{formatPreferenceValue(item)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(item.category === 'COMMUNICATION' || item.category === 'DIY_HIRE') && (
                      <button type="button" disabled={busy} onClick={() => { setCategory(item.category); setEditingId(item.id); }} className="rounded-md px-2 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50">
                        Edit
                      </button>
                    )}
                    <button type="button" aria-label={`Delete ${CATEGORY_LABELS[item.category] ?? item.category}`} disabled={busy} onClick={() => void handleDelete(item.id)} className="rounded-md p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-700">
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
