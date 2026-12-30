import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { WhatIfOutcome, WhatIfPreview } from '../api/endpoints';
import { api } from '../services';
import { HEADING, useTheme } from '../ui/theme';
import { useUploadHome } from './UploadHome';

/** Long enough that typing "450" asks once. */
const SETTLE_MS = 500;
const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const span = (months: number) => {
  if (months < 24) return `${months} month${months === 1 ? '' : 's'}`;
  const years = Math.round(months / 6) / 2;
  return `${years} years`;
};
const risk = (o: WhatIfOutcome) => (o.annualRepairRiskCents === null ? null : `${dollars(o.annualRepairRiskCents)} a year`);
const back = (o: WhatIfOutcome) => (o.breakEvenMonths === null ? null : span(o.breakEvenMonths));

/** A sensible amount to try next, up or down, on the round numbers people think in. */
export function nudged(text: string, up: boolean, limits: { min?: number; max?: number }): string {
  const now = Number(text) || 0;
  // A small range is counted in ones (years of life left); money moves by about a tenth.
  const step = (limits.max ?? Infinity) <= 100 ? 1 : now + (up ? 0 : -1) < 1000 ? 50 : now + (up ? 0 : -1) < 10_000 ? 250 : 1000;
  const next = up ? Math.floor(now / step) * step + step : Math.ceil(now / step) * step - step;
  return String(Math.min(limits.max ?? Infinity, Math.max(limits.min ?? 0, next)));
}

/** What the numbers in the form come to, worked out by the server as they change. Nothing is saved. An older server has no live result, and then nothing shows. */
export function WhatIfResult({ itemId, answer }: { itemId: string; /** Null while something typed cannot be used. */ answer: Record<string, unknown> | null }) {
  const theme = useTheme();
  const propertyId = useUploadHome();
  const [shown, setShown] = useState<WhatIfPreview | null>(null);
  const [state, setState] = useState<'working' | 'ready' | 'failed'>('working');
  const key = answer && JSON.stringify(answer);
  useEffect(() => {
    if (!propertyId || key === null) return;
    const stop = new AbortController();
    setState('working');
    const timer = setTimeout(() => {
      api.ask.repairWhatIf(propertyId, itemId, JSON.parse(key) as Record<string, unknown>, stop.signal)
        .then(next => { if (!stop.signal.aborted) { setShown(next); setState('ready'); } }, () => { if (!stop.signal.aborted) setState('failed'); });
    }, SETTLE_MS);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [propertyId, itemId, key]);

  if (!propertyId || !shown) return null;
  const { from, result } = shown;
  const now = result ?? from;
  const was = shown.recorded ? 'was' : 'without your numbers';
  const line = (label: string, say: (o: WhatIfOutcome) => string | null) => {
    const value = say(now);
    if (!value) return null;
    const before = result ? say(from) : null;
    return <Text maxFontSizeMultiplier={1.4} style={[styles.line, { color: theme.text }]}>{label}: <Text style={styles.strong}>{value}</Text>{before && before !== value ? ` (${was} ${before})` : ''}</Text>;
  };
  const note = answer === null ? 'Fix the marked number to update this.' : state === 'failed' ? 'This could not be updated just now. Your numbers are kept.' : state === 'working' ? 'Updating…' : null;
  return (
    <View style={[styles.panel, { backgroundColor: theme.tint, borderColor: theme.border, opacity: answer !== null && state === 'ready' ? 1 : 0.75 }]}>
      <Text maxFontSizeMultiplier={1.4} style={[styles.note, { color: theme.text }]}>{note ?? (result ? 'With your numbers' : shown.recorded ? 'Recorded now' : 'With the usual numbers for this item')}</Text>
      <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.4} style={[styles.verdict, { color: theme.onTint }]}>{now.verdict}</Text>
      {result && from.verdict !== result.verdict ? <Text maxFontSizeMultiplier={1.4} style={[styles.line, { color: theme.text }]}>Changed from: {from.verdict}</Text> : null}
      {line('Likely repairs', risk)}
      {line('Replacing pays back in', back)}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 2, paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  note: { fontSize: 13, lineHeight: 18 },
  verdict: { ...HEADING, fontSize: 20, lineHeight: 26 },
  line: { fontSize: 15, lineHeight: 21 },
  strong: { fontWeight: '700' },
});
