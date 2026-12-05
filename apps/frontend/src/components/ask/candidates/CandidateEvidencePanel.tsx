'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { CandidateFinding, CandidateHome, CandidateScenario } from '@/features/ask/candidateHomes';

const BUTTON = 'inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50';
const PRIMARY = 'inline-flex min-h-10 items-center rounded-xl bg-emerald-950 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50';
const INPUT = 'min-h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600';

/** Buyer-authored scenarios and findings stay attached to this candidate; they are assumptions/observations, never canonical home facts. */
export function CandidateEvidencePanel({ home, onBack }: { home: CandidateHome; onBack: () => void }) {
  const [scenarios, setScenarios] = useState<CandidateScenario[]>([]); const [findings, setFindings] = useState<CandidateFinding[]>([]);
  const [scenarioLabel, setScenarioLabel] = useState(''); const [scenarioNotes, setScenarioNotes] = useState('');
  const [offerPrice, setOfferPrice] = useState(''); const [downPaymentPct, setDownPaymentPct] = useState(''); const [interestRatePct, setInterestRatePct] = useState('');
  const [findingTitle, setFindingTitle] = useState(''); const [findingPage, setFindingPage] = useState(''); const [findingNotes, setFindingNotes] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const load = async () => {
    const [scenarioResponse, findingResponse] = await Promise.all([api.listAskCandidateScenarios(home.id), api.listAskCandidateFindings(home.id)]);
    if (!scenarioResponse.success || !findingResponse.success) throw new Error(scenarioResponse.message || findingResponse.message || 'Scenarios and findings could not be loaded.');
    setScenarios(scenarioResponse.data?.scenarios ?? []); setFindings(findingResponse.data?.findings ?? []);
  };
  useEffect(() => { load().catch((caught) => setError(caught instanceof Error ? caught.message : 'Scenarios and findings could not be loaded.')); }, [home.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (work: () => Promise<{ success: boolean; message?: string }>, clear?: () => void) => { if (busy) return; setBusy(true); setError(null); try { const response = await work(); if (!response.success) throw new Error(response.message || 'That change could not be saved.'); clear?.(); await load(); } catch (caught) { setError(caught instanceof Error ? caught.message : 'That change could not be saved.'); } finally { setBusy(false); } };
  const addScenario = () => {
    const label = scenarioLabel.trim();
    if (!label) { setError('Give the scenario a name.'); return; }
    const inputs: Record<string, number> = {};
    const parseOpt = (raw: string, field: string, key: string, max?: number): boolean => {
      if (!raw.trim()) return true;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || (max !== undefined && n > max)) { setError(`${field} must be a valid non-negative number${max !== undefined ? ` up to ${max}` : ''}.`); return false; }
      inputs[key] = n;
      return true;
    };
    if (!parseOpt(offerPrice, 'Offer price', 'offerPriceUsd')) return;
    if (!parseOpt(downPaymentPct, 'Down payment %', 'downPaymentPercent', 100)) return;
    if (!parseOpt(interestRatePct, 'Interest rate %', 'interestRatePercent', 30)) return;
    void act(
      () => api.createAskCandidateScenario(home.id, { label, inputs, notes: scenarioNotes.trim() || null }),
      () => { setScenarioLabel(''); setScenarioNotes(''); setOfferPrice(''); setDownPaymentPct(''); setInterestRatePct(''); },
    );
  };
  const addFinding = () => { const title = findingTitle.trim(); const page = findingPage.trim() ? Number(findingPage) : null; if (!title) { setError('Give the finding a title.'); return; } if (page !== null && (!Number.isInteger(page) || page < 1)) { setError('The source page must be a positive whole number.'); return; } void act(() => api.createAskCandidateFinding(home.id, { title, sourcePage: page, notes: findingNotes.trim() || null }), () => { setFindingTitle(''); setFindingPage(''); setFindingNotes(''); }); };
  return <div className="space-y-5">
    <p className="text-sm text-slate-700">Assumptions and observations for <strong>{home.label}</strong>. They stay separate from verified home facts.</p>
    {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    <section className="space-y-2" aria-labelledby="candidate-scenarios-heading"><h3 id="candidate-scenarios-heading" className="font-semibold text-slate-950">Scenarios</h3>
      {!scenarios.length && <p className="text-sm text-slate-600">No scenarios saved.</p>}
      <ul className="space-y-2">{scenarios.map((item) => {
        const parts: string[] = [];
        if (typeof item.inputs?.offerPriceUsd === 'number') parts.push(`Offer $${item.inputs.offerPriceUsd.toLocaleString()}`);
        if (typeof item.inputs?.downPaymentPercent === 'number') parts.push(`${item.inputs.downPaymentPercent}% down`);
        if (typeof item.inputs?.interestRatePercent === 'number') parts.push(`${item.inputs.interestRatePercent}% APR`);
        return <li key={item.id} className="rounded-xl border border-slate-200 p-3 text-sm"><strong>{item.label}</strong>{parts.length > 0 && <p className="text-xs text-slate-600">{parts.join(' · ')}</p>}{item.notes && <p className="text-slate-600">{item.notes}</p>}<button className={`${BUTTON} mt-2`} disabled={busy} onClick={() => void act(() => api.deleteAskCandidateScenario(home.id, item.id))}>Delete scenario</button></li>;
      })}</ul>
      <label className="block text-xs font-medium text-slate-700" htmlFor="candidate-scenario-name">Scenario name</label><input id="candidate-scenario-name" className={INPUT} value={scenarioLabel} onChange={(e) => setScenarioLabel(e.target.value)} />
      <div className="grid gap-2 sm:grid-cols-3">
        <div><label className="block text-xs font-medium text-slate-700" htmlFor="candidate-scenario-offer">Offer price (USD, optional)</label><input id="candidate-scenario-offer" inputMode="decimal" className={INPUT} value={offerPrice} onChange={(e) => setOfferPrice(e.target.value)} /></div>
        <div><label className="block text-xs font-medium text-slate-700" htmlFor="candidate-scenario-down">Down payment % (optional)</label><input id="candidate-scenario-down" inputMode="decimal" className={INPUT} value={downPaymentPct} onChange={(e) => setDownPaymentPct(e.target.value)} /></div>
        <div><label className="block text-xs font-medium text-slate-700" htmlFor="candidate-scenario-rate">Interest rate % (optional)</label><input id="candidate-scenario-rate" inputMode="decimal" className={INPUT} value={interestRatePct} onChange={(e) => setInterestRatePct(e.target.value)} /></div>
      </div>
      <label className="block text-xs font-medium text-slate-700" htmlFor="candidate-scenario-notes">Assumptions or notes</label><textarea id="candidate-scenario-notes" className={`${INPUT} min-h-20 py-2`} value={scenarioNotes} onChange={(e) => setScenarioNotes(e.target.value)} />
      <button className={PRIMARY} disabled={busy} onClick={addScenario}>Add scenario</button>
    </section>
    <section className="space-y-2" aria-labelledby="candidate-findings-heading"><h3 id="candidate-findings-heading" className="font-semibold text-slate-950">Findings</h3>
      {!findings.length && <p className="text-sm text-slate-600">No findings saved.</p>}
      <ul className="space-y-2">{findings.map((item) => <li key={item.id} className="rounded-xl border border-slate-200 p-3 text-sm"><strong>{item.title}</strong><span className="ml-2 text-xs text-slate-500">{item.status}</span>{item.sourcePage && <p className="text-slate-600">Source page {item.sourcePage}</p>}{item.notes && <p className="text-slate-600">{item.notes}</p>}<div className="mt-2 flex gap-2">{item.status === 'OPEN' && <button className={BUTTON} disabled={busy} onClick={() => void act(() => api.updateAskCandidateFinding(home.id, item.id, { ...item, status: 'RESOLVED' }))}>Mark resolved</button>}<button className={BUTTON} disabled={busy} onClick={() => void act(() => api.deleteAskCandidateFinding(home.id, item.id))}>Delete finding</button></div></li>)}</ul>
      <label className="block text-xs font-medium text-slate-700" htmlFor="candidate-finding-title">Finding title</label><input id="candidate-finding-title" className={INPUT} value={findingTitle} onChange={(e) => setFindingTitle(e.target.value)} />
      <label className="block text-xs font-medium text-slate-700" htmlFor="candidate-finding-page">Source page (optional)</label><input id="candidate-finding-page" inputMode="numeric" className={INPUT} value={findingPage} onChange={(e) => setFindingPage(e.target.value)} />
      <label className="block text-xs font-medium text-slate-700" htmlFor="candidate-finding-notes">Notes</label><textarea id="candidate-finding-notes" className={`${INPUT} min-h-20 py-2`} value={findingNotes} onChange={(e) => setFindingNotes(e.target.value)} />
      <button className={PRIMARY} disabled={busy} onClick={addFinding}>Add finding</button>
    </section>
    <button className={BUTTON} disabled={busy} onClick={onBack}>Back to homes</button>
  </div>;
}
