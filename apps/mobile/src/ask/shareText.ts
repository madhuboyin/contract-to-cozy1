import { rowDetails } from './rowDetails';
import { displayTitle } from './rowText';
import type { DecodedAnswer, SupportedBlock } from './decode';

const line = (...parts: Array<string | null | undefined>) => parts.map(p => p?.trim()).filter(Boolean).join(' — ');

function blockText(block: SupportedBlock): string[] {
  switch (block.type) {
    case 'SUMMARY': return [block.headline?.trim() || block.title, block.supportLine?.trim() || block.body, ...(block.bullets ?? []).map(b => '• ' + [b.label, b.body].filter(Boolean).join(': '))];
    case 'GROUPED_LIST': return [block.title, ...block.sections.flatMap(s => [
      ...(block.sections.length > 1 && s.items.length ? [s.title + ':'] : []),
      ...s.items.map(i => '• ' + line(displayTitle(i.title), i.description, rowDetails(i, [s.title, block.title]).join(', '))),
    ])];
    case 'PRIORITY_LIST': return [block.title, ...block.items.map(i => '• ' + line(i.title, i.presentation?.summary ?? i.whyThisAppeared))];
    case 'TABLE': { const [lead, ...rest] = block.columns; return [block.title, ...block.rows.map(r => '• ' + line(r.values[lead.key], rest.filter(c => r.values[c.key]).map(c => `${c.label}: ${r.values[c.key]}`).join('; ')))]; }
    case 'METRIC_ROW': return [block.title, ...block.metrics.map(m => `• ${m.label}: ${line(m.value, m.detail)}`)];
    case 'COMPARISON': return [block.title, ...block.options.map(o => '• ' + line(o.label, o.attributes.map(a => `${a.label}: ${a.value}`).join('; '), o.summary))];
    case 'TIMELINE': return [block.title, ...block.items.map(i => '• ' + line(i.date?.slice(0, 10), i.label, i.description))];
    case 'BOUNDARY': return [block.title, block.body, ...block.suggestions.map(s => '• ' + s)];
    case 'LIMITATION': case 'EMPTY_STATE': return [line(block.title, block.body)];
    case 'WORKFLOW_PROGRESS': return [block.title, block.description, ...block.details.map(d => `• ${d.label}: ${d.value}`)];
    case 'ENVIRONMENT_REPORT': return [block.title, block.summary, ...(block.insights ?? []).map(i => '• ' + line(i.title, i.homeImplication || i.summary))];
    case 'LIFESPAN': return [block.title, ...block.items.map(i => `• ${line(i.label, i.statusLabel)}`)];
    // Sources and forms are about the answer; anything else says at least what it is.
    case 'EVIDENCE': case 'ASSUMPTIONS': case 'CAPABILITY_LIST': case 'ERROR_STATE': return [];
    default: return 'title' in block && typeof block.title === 'string' ? [block.title] : [];
  }
}

/**
 * An answer as plain words, for the phone's share sheet (which also copies). Its cautions go with it, so a planning
 * figure is never passed on without what limits it. Null while the answer is still asking for something, or has nothing to say.
 */
export function shareText(answer: DecodedAnswer): string | null {
  if (answer.confirmation || answer.clarification || answer.captures.length) return null;
  const parts = answer.blocks.map(b => blockText(b).map(t => t.trim()).filter((t, i, all) => t && all.indexOf(t) === i).join('\n')).filter(Boolean);
  return parts.length ? [answer.question, ...parts, 'From Ask Cozy'].join('\n\n') : null;
}
