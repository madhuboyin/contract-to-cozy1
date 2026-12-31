import type { SupportedBlock } from './decode';

const COUNTS = /\d+ confirmed missing or expired, \d+ unclear, and \d+ missing supporting evidence(?: among the items shown)?\.\s*/i;
const SEPARATE = /\s*Unknown records remain separate from confirmed gaps\.?/i;
/** Beside a heading that says nothing is recorded, these say it again. */
const NO_POLICY = /^No linked policy or warranty$/i;
const isCost = (fact: string) => /^[^\d]*[\d,]+ to replace\b/.test(fact);

/**
 * The missing-coverage answer, as a phone reads it. The server's sentence of counts feeds the website's tiles; here the
 * headline and the list's own counts already say it, so what is left is the one thing they do not. What it would cost
 * to replace an item comes first in its row, and a state its heading names is not said again.
 */
export function plainCoverage(block: SupportedBlock): SupportedBlock {
  if (block.type === 'SUMMARY' && block.id === 'coverage-summary' && COUNTS.test(block.body)) {
    const rest = block.body.replace(COUNTS, '').replace(SEPARATE, '').trim();
    return { ...block, body: rest || 'This is what your records show. If you do have cover for an item, add it.' };
  }
  if (block.type !== 'GROUPED_LIST' || block.id !== 'coverage-groups') return block;
  return {
    ...block,
    description: /Managed-elsewhere/i.test(block.description ?? '') ? 'Items someone else looks after, or that need no coverage, are left out.' : block.description,
    sections: block.sections.map(section => ({
      ...section,
      items: section.items.map(item => {
        const named = section.id === item.status?.toLowerCase().replace(/_/g, '-');
        const facts = named ? item.meta.filter(fact => !NO_POLICY.test(fact)) : item.meta;
        return { ...item, status: named ? null : item.status, meta: [...facts.filter(isCost), ...facts.filter(fact => !isCost(fact))] };
      }),
    })),
  };
}
