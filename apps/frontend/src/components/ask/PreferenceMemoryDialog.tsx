'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api/client';
import type { AskPreferenceCategory, AskPreferenceMemory, AskPreferenceMemoryItem } from '@/features/ask/types';

const ALL_CATEGORIES: readonly AskPreferenceCategory[] = [
  'COMMUNICATION',
  'DIY_HIRE',
  'BUDGET_THRESHOLD',
  'PLANNING_HORIZON',
  'PREFERRED_VENDOR',
  'ACCESSIBILITY',
  'RISK_TOLERANCE',
];

const CATEGORY_LABELS: Record<AskPreferenceCategory, string> = {
  DIY_HIRE: 'DIY vs. hire a pro',
  BUDGET_THRESHOLD: 'Budget threshold',
  PLANNING_HORIZON: 'Planning horizon',
  COMMUNICATION: 'Communication style',
  PREFERRED_VENDOR: 'Preferred vendor',
  ACCESSIBILITY: 'Accessibility need',
  RISK_TOLERANCE: 'Risk tolerance',
};

type CommunicationStyle = 'CONCISE' | 'STANDARD' | 'DETAILED';
type DiyPreference = 'DIY' | 'HIRE' | 'ASK_EACH_TIME';
type AccessibilityNeed = 'LARGE_TEXT' | 'SCREEN_READER' | 'REDUCED_MOTION' | 'HIGH_CONTRAST' | 'PLAIN_LANGUAGE' | 'KEYBOARD_ONLY';
type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

const COMMUNICATION_LABELS: Record<CommunicationStyle, string> = {
  CONCISE: 'Concise',
  STANDARD: 'Standard',
  DETAILED: 'Detailed',
};

const DIY_LABELS: Record<DiyPreference, string> = {
  DIY: 'Prefer DIY',
  HIRE: 'Prefer hiring a pro',
  ASK_EACH_TIME: 'Ask each time',
};

const ACCESSIBILITY_LABELS: Record<AccessibilityNeed, string> = {
  PLAIN_LANGUAGE: 'Plain language',
  LARGE_TEXT: 'Large text',
  SCREEN_READER: 'Screen reader',
  REDUCED_MOTION: 'Reduced motion',
  HIGH_CONTRAST: 'High contrast',
  KEYBOARD_ONLY: 'Keyboard only',
};

const RISK_LABELS: Record<RiskLevel, string> = {
  LOW: 'Low (conservative)',
  MEDIUM: 'Medium (balanced)',
  HIGH: 'High',
};

function formatPreferenceValue(item: AskPreferenceMemoryItem): string {
  const v = item.valueJson ?? {};
  if (item.category === 'COMMUNICATION' && typeof v.style === 'string') {
    return COMMUNICATION_LABELS[v.style as CommunicationStyle] ?? v.style;
  }
  if (item.category === 'DIY_HIRE' && typeof v.preference === 'string') {
    return DIY_LABELS[v.preference as DiyPreference] ?? v.preference;
  }
  if (item.category === 'BUDGET_THRESHOLD' && typeof v.maxAmountCents === 'number') {
    return `$${Math.round(v.maxAmountCents / 100).toLocaleString('en-US')} USD`;
  }
  if (item.category === 'PLANNING_HORIZON' && typeof v.months === 'number') {
    return `${v.months} months`;
  }
  if (item.category === 'PREFERRED_VENDOR' && typeof v.name === 'string') {
    return typeof v.trade === 'string' && v.trade.trim() ? `${v.name} · ${v.trade}` : v.name;
  }
  if (item.category === 'ACCESSIBILITY' && typeof v.need === 'string') {
    return ACCESSIBILITY_LABELS[v.need as AccessibilityNeed] ?? v.need;
  }
  if (item.category === 'RISK_TOLERANCE' && typeof v.level === 'string') {
    return RISK_LABELS[v.level as RiskLevel] ?? v.level;
  }
  const entries = Object.entries(v);
  if (!entries.length) return 'Saved';
  return entries.map(([k, val]) => `${k}: ${String(val)}`).join(', ');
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
  const [styleValue, setStyleValue] = useState<CommunicationStyle>('CONCISE');
  const [diyValue, setDiyValue] = useState<DiyPreference>('ASK_EACH_TIME');
  const [budgetDollars, setBudgetDollars] = useState('1500');
  const [horizonMonths, setHorizonMonths] = useState('36');
  const [vendorName, setVendorName] = useState('');
  const [vendorTrade, setVendorTrade] = useState('');
  const [accessibilityNeed, setAccessibilityNeed] = useState<AccessibilityNeed>('PLAIN_LANGUAGE');
  const [riskLevel, setRiskLevel] = useState<RiskLevel>('MEDIUM');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  useEffect(() => {
    if (!open) { setConfirmDeleteAll(false); return; }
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

  function loadItemForEdit(item: AskPreferenceMemoryItem) {
    setCategory(item.category);
    setEditingId(item.id);
    const v = item.valueJson ?? {};
    if (item.category === 'COMMUNICATION' && typeof v.style === 'string') setStyleValue(v.style as CommunicationStyle);
    if (item.category === 'DIY_HIRE' && typeof v.preference === 'string') setDiyValue(v.preference as DiyPreference);
    if (item.category === 'BUDGET_THRESHOLD' && typeof v.maxAmountCents === 'number') setBudgetDollars(String(Math.round(v.maxAmountCents / 100)));
    if (item.category === 'PLANNING_HORIZON' && typeof v.months === 'number') setHorizonMonths(String(v.months));
    if (item.category === 'PREFERRED_VENDOR') {
      setVendorName(typeof v.name === 'string' ? v.name : '');
      setVendorTrade(typeof v.trade === 'string' ? v.trade : '');
    }
    if (item.category === 'ACCESSIBILITY' && typeof v.need === 'string') setAccessibilityNeed(v.need as AccessibilityNeed);
    if (item.category === 'RISK_TOLERANCE' && typeof v.level === 'string') setRiskLevel(v.level as RiskLevel);
  }

  function buildPayloadValue(): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } {
    switch (category) {
      case 'COMMUNICATION': return { ok: true, value: { style: styleValue } };
      case 'DIY_HIRE': return { ok: true, value: { preference: diyValue } };
      case 'BUDGET_THRESHOLD': {
        const dollars = Number(budgetDollars);
        if (!Number.isFinite(dollars) || dollars < 0 || dollars > 10_000_000) return { ok: false, message: 'Enter a valid dollar threshold.' };
        return { ok: true, value: { maxAmountCents: Math.round(dollars * 100), currency: 'USD' } };
      }
      case 'PLANNING_HORIZON': {
        const months = Number(horizonMonths);
        if (!Number.isInteger(months) || months < 1 || months > 600) return { ok: false, message: 'Enter a planning horizon between 1 and 600 months.' };
        return { ok: true, value: { months } };
      }
      case 'PREFERRED_VENDOR': {
        const name = vendorName.trim();
        if (!name) return { ok: false, message: 'Enter a vendor name.' };
        const trade = vendorTrade.trim();
        return { ok: true, value: trade ? { name, trade } : { name } };
      }
      case 'ACCESSIBILITY': return { ok: true, value: { need: accessibilityNeed } };
      case 'RISK_TOLERANCE': {
        if (!editingId && !propertyId) return { ok: false, message: 'Select a home first to save an owner-scoped risk tolerance.' };
        return { ok: true, value: { level: riskLevel } };
      }
    }
  }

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
    const built = buildPayloadValue();
    if (!built.ok) {
      setError(built.message);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editingId) {
        const res = await api.updateAskPreference(editingId, built.value);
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
        const res = await api.saveAskPreference({ category, value: built.value, propertyId: propertyId ?? null, explicitConsent: true });
        if (res.success && res.data?.item) {
          setMemory((prev) => ({ enabled: true, items: [res.data.item, ...prev.items] }));
          if (category === 'PREFERRED_VENDOR') { setVendorName(''); setVendorTrade(''); }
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
      if (res.success) { setMemory({ enabled: false, items: [] }); setConfirmDeleteAll(false); }
      else setError('Could not clear preferences.');
    } catch {
      setError('Could not clear preferences.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto rounded-2xl p-5">
        <div className="flex items-center gap-2 pr-8">
          <SlidersHorizontal className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <DialogTitle className="text-base font-semibold text-slate-950">Ask Cozy preferences</DialogTitle>
        </div>

        <DialogDescription className="text-xs leading-5 text-slate-600">
          Preferences are opt-in, disclosed only when applied to an answer, and never overwrite your home records. You can pause, edit, or delete them at any time.
        </DialogDescription>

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
              {ALL_CATEGORIES.map((cat) => <option key={cat} value={cat}>{CATEGORY_LABELS[cat]}</option>)}
            </select>

            {category === 'COMMUNICATION' && (
              <select aria-label="Communication style" value={styleValue} disabled={busy} onChange={(e) => setStyleValue(e.target.value as CommunicationStyle)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
                <option value="CONCISE">Concise</option>
                <option value="STANDARD">Standard</option>
                <option value="DETAILED">Detailed</option>
              </select>
            )}

            {category === 'DIY_HIRE' && (
              <select aria-label="DIY preference" value={diyValue} disabled={busy} onChange={(e) => setDiyValue(e.target.value as DiyPreference)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
                <option value="DIY">Prefer DIY</option>
                <option value="HIRE">Prefer hiring a pro</option>
                <option value="ASK_EACH_TIME">Ask each time</option>
              </select>
            )}

            {category === 'BUDGET_THRESHOLD' && (
              <input aria-label="Budget threshold in USD" type="number" min={0} step={50} value={budgetDollars} disabled={busy} onChange={(e) => setBudgetDollars(e.target.value)} placeholder="Max USD" className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900" />
            )}

            {category === 'PLANNING_HORIZON' && (
              <input aria-label="Planning horizon in months" type="number" min={1} max={600} value={horizonMonths} disabled={busy} onChange={(e) => setHorizonMonths(e.target.value)} placeholder="Months" className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900" />
            )}

            {category === 'PREFERRED_VENDOR' && (
              <>
                <input aria-label="Preferred vendor name" type="text" value={vendorName} disabled={busy} onChange={(e) => setVendorName(e.target.value)} placeholder="Vendor name" className="w-36 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900" />
                <input aria-label="Vendor trade" type="text" value={vendorTrade} disabled={busy} onChange={(e) => setVendorTrade(e.target.value)} placeholder="Trade (optional)" className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900" />
              </>
            )}

            {category === 'ACCESSIBILITY' && (
              <select aria-label="Accessibility need" value={accessibilityNeed} disabled={busy} onChange={(e) => setAccessibilityNeed(e.target.value as AccessibilityNeed)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
                <option value="PLAIN_LANGUAGE">Plain language</option>
                <option value="LARGE_TEXT">Large text</option>
                <option value="SCREEN_READER">Screen reader</option>
                <option value="REDUCED_MOTION">Reduced motion</option>
                <option value="HIGH_CONTRAST">High contrast</option>
                <option value="KEYBOARD_ONLY">Keyboard only</option>
              </select>
            )}

            {category === 'RISK_TOLERANCE' && (
              <select aria-label="Risk tolerance level" value={riskLevel} disabled={busy} onChange={(e) => setRiskLevel(e.target.value as RiskLevel)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900">
                <option value="LOW">Low (conservative)</option>
                <option value="MEDIUM">Medium (balanced)</option>
                <option value="HIGH">High</option>
              </select>
            )}

            <button type="submit" disabled={busy} className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50">
              {editingId ? 'Save change' : 'Save preference'}
            </button>
            {editingId && <button type="button" onClick={() => setEditingId(null)} className="rounded-lg px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-100">Cancel</button>}
          </div>
          {category === 'RISK_TOLERANCE' && !propertyId && !editingId && (
            <p className="text-[11px] text-amber-800">Risk tolerance requires a selected home with owner access.</p>
          )}
        </form>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Saved items ({memory.items.length})</h3>
            {memory.items.length > 0 && (
              confirmDeleteAll ? (
                <span className="inline-flex items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => void handleDeleteAll()} className="rounded-md bg-rose-700 px-2 py-1 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50">
                    Confirm delete all
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirmDeleteAll(false)} className="text-xs font-medium text-slate-600 hover:underline disabled:opacity-50">
                    Cancel
                  </button>
                </span>
              ) : (
                <button type="button" disabled={busy} onClick={() => setConfirmDeleteAll(true)} className="text-xs font-medium text-rose-700 hover:underline disabled:opacity-50">
                  Delete all
                </button>
              )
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
                    <button type="button" disabled={busy} onClick={() => loadItemForEdit(item)} className="rounded-md px-2 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50">
                      Edit
                    </button>
                    <button type="button" aria-label={`Delete ${CATEGORY_LABELS[item.category] ?? item.category}`} disabled={busy} onClick={() => void handleDelete(item.id)} className="rounded-md p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-700">
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
