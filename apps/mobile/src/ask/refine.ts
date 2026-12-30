import type { DecodedAnswer } from './decode';
import type { Turn } from './useConversation';

// A filter or an order chosen on a list answers in place: the answer holding the list is replaced, and nothing is added below it.

/** The lists in an answer that carry filters, each with what its filters ask. */
const filtered = (answer: DecodedAnswer) => answer.blocks.flatMap(b =>
  ((b.type === 'GROUPED_LIST' || b.type === 'PRIORITY_LIST') && b.filters?.length ? [{ key: `${b.type}:${b.id}`, asks: b.filters.map(f => f.message) }] : []));

/** Whether `after` is `before`'s list seen another way. An answer without that list, or without its filters, would leave no way back, so it is shown on its own. */
export const sameList = (before: DecodedAnswer, after: DecodedAnswer) => {
  const lists = new Set(filtered(before).map(l => l.key));
  return filtered(after).some(l => lists.has(l.key));
};

/** A conversation read back holds every filter as its own question; each goes back into the answer it was chosen on. */
export function foldFilters(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const turn of turns) {
    const at = turn.state === 'answer' ? out.findLastIndex(t => t.state === 'answer' && t.answer.property?.id === turn.answer.property?.id
      && filtered(t.answer).some(l => l.asks.includes(turn.question)) && sameList(t.answer, turn.answer)) : -1;
    const held = out[at];
    if (turn.state === 'answer' && held?.state === 'answer') out[at] = { ...held, answer: turn.answer };
    else out.push(turn);
  }
  return out;
}
