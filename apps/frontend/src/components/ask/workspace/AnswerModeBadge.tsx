import { answerModeLabel } from '@/features/ask/answerModeLabel';
import type { AskExecutionResponse } from '@/features/ask/types';
import { formatAskDateOnly } from '@/features/ask/dateFormatting';

/** BICC-ANS-001/007: the kind of answer, in words. Renders nothing when the server declared no mode or the answer is unavailable (it states its own reason). */
export function AnswerModeBadge({ mode, facetLabel = null, asOf = null }: { mode: AskExecutionResponse['answerMode']; /** For one part of a composed answer: the part of the question it answers. */ facetLabel?: string | null; /** That part's own oldest known observation time (ANS-002). */ asOf?: string | null }) {
  const label = answerModeLabel(mode);
  // ANS-002 reports the OLDEST observation; the trust line below reports the latest source. Say which is which, in the same date format
  // ("oldest fact Oct 6, 2026" … "latest Dec 15, 2026"), so the two never read as contradictory answer dates (review 2026-12-16).
  const observed = asOf && formatAskDateOnly(asOf) ? new Date(asOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null;
  if (!label) return null;
  return (
    <p data-ask-answer-mode={mode ?? undefined} title={label.description} className="text-[11px] font-medium text-slate-500">
      <span className="sr-only">{facetLabel ? `Answer type for “${facetLabel}”: ` : 'Answer type: '}</span>{label.text}{observed ? ` · oldest fact ${observed}` : ''}<span className="sr-only">. {label.description}{observed ? ` The oldest evidence for this part is from ${observed}.` : ''}</span>
    </p>
  );
}

/** BICC-ANS-002: one honest range for the combined answer, in addition to each facet's own as-of label. */
export function CompositeFreshnessRange({ freshness }: { freshness?: AskExecutionResponse['compositeFreshness'] }) {
  const freshest = formatAskDateOnly(freshness?.freshestAt);
  const stalest = formatAskDateOnly(freshness?.stalestAt);
  if (!freshest || !stalest) return null;
  const same = freshest === stalest;
  return (
    <p data-ask-composite-freshness="" className="text-[11px] font-medium text-slate-500">
      Evidence dates · {same ? freshest : `${stalest} to ${freshest}`}
      <span className="sr-only">. {same ? `All dated evidence in this combined answer is from ${freshest}.` : `The dated evidence in this combined answer ranges from ${stalest} through ${freshest}.`} Evidence without a known date is not included.</span>
    </p>
  );
}
