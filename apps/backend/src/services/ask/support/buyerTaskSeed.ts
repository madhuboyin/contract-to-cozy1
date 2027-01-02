// BICC-1D.n (BUYER_TASK_CREATE / BUYER_TASK_COMPLETE / BUYER_TASK_UPDATE write families): typed text for closing-plan tasks, shared by the handlers (pure text, no imports).
// A typed request only ever proposes a review card for ONE task; the plan changes after that card is confirmed. A task is found by the words the person uses for it, and only when every one of those words
// is in exactly one open task's title: a task is never guessed from a partial overlap and never taken just because it is the only open one.

const POLITE_LEAD = /^\s*(?:please\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:i\s+(?:need|want)\s+to\s+)?/i;
const ORDINARY_TAIL = /[\s.!?,;:]+$/;

/** The title a typed "add a closing task ..." states, or null when it names none. A trailing ISO date ("... by 2026-12-20") belongs to the due date, not the title. */
export function buyerTaskTitleFromMessage(message: string): string | null {
  let text = message.replace(POLITE_LEAD, '').replace(ORDINARY_TAIL, '').trim();
  const named = /^(?:(?:add|create)\s+)?(?:a\s+|an\s+|another\s+)?(?:(?:new|custom)\s+)*(?:buyer|closing)(?:\s+plan)?\s+(?:task|checklist\s+item)\b\s*(?:(?:to|for|called|named|titled)\b|[:\-–])?\s*/i;
  const toPlan = /^(?:add|create)\s+(?:a\s+|an\s+|another\s+)?(?:(?:new|custom)\s+)*(?:task|item)\s+(?:to|on|in)\s+(?:my|the|our)\s+(?:buyer|closing)\s+(?:plan|checklist|list)\s*(?:(?:to|for|called|named|titled)\b|[:\-–])?\s*/i;
  if (named.test(text)) text = text.replace(named, '');
  else if (toPlan.test(text)) text = text.replace(toPlan, '');
  else {
    text = text.replace(/^(?:add|create)\s+(?:a\s+|an\s+)?/i, '');
    text = text.replace(/\s+(?:to|as|on|in)\s+(?:my|the|our)\s+(?:buyer\s+plan|closing\s+plan|closing\s+checklist|closing\s+list)(?:\s+task)?\s*$/i, '');
    text = text.replace(/\s+as\s+a\s+(?:buyer\s+plan|closing)\s+task\s*$/i, '');
  }
  text = text.replace(/\s+(?:by|due(?:\s+on)?|on|before)\s+\d{4}-\d{2}-\d{2}\s*$/i, '').replace(/^\s*the\s+/i, '').trim();
  if (text.length < 3 || text.length > 160) return null;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const STOP = new Set(['the', 'a', 'an', 'my', 'our', 'this', 'that', 'closing', 'buyer', 'plan', 'task', 'step', 'item', 'checklist', 'as', 'is', 'are', 'was', 'it', 'i', 'we', 'have', 'has', 'ive', 'please', 'can', 'could', 'would', 'you', 'now', 'again']);
const VERB = /^\s*(?:please\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:(?:i|we)(?:\s+have|'ve)?\s+(?:just\s+)?(?:completed|finished|done)|(?:mark|set|complete|finish|(?:check|tick|cross)\s+off|reschedule|move|push|postpone|delay|unassign|reassign|assign|change|update))\b/i;
const STATE_WORDS = /\b(?:as\s+)?(?:not needed|done|complete|completed|finished)\b/gi;

/** The words that say WHICH task a typed complete or update request means. Everything after the last " to " (the new date or person) is the value, not the task. */
export function buyerTaskSubjectFromMessage(message: string): string[] {
  let text = message.toLowerCase().replace(ORDINARY_TAIL, '');
  const cut = text.lastIndexOf(' to ');
  if (cut > 0 && /\b(?:reschedule|move|push|postpone|delay|assign|reassign)\b/.test(text)) text = text.slice(0, cut);
  text = text.replace(VERB, ' ').replace(STATE_WORDS, ' ').replace(/'/g, '').replace(/[^a-z0-9]+/g, ' ');
  return text.split(' ').filter((word) => word.length > 1 && !STOP.has(word));
}

const stem = (word: string): string => word.replace(/(?:ing|es|s)$/, (end) => (end === 'es' && !/(?:ch|sh|x|ss)es$/.test(word) ? 'e' : ''));

/** The one open task whose title holds every subject word, or null (no words and one open task is the one task; no words and several, or no or several matches, is null). */
export function matchBuyerTask<T extends { title: string }>(words: readonly string[], tasks: readonly T[]): T | null {
  if (words.length === 0) return tasks.length === 1 ? tasks[0] : null;
  const wanted = words.map(stem);
  const hits = tasks.filter((task) => {
    const have = new Set(task.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).map(stem));
    return wanted.every((word) => have.has(word));
  });
  return hits.length === 1 ? hits[0] : null;
}

export type BuyerTaskUpdateAction = 'RESCHEDULE' | 'ASSIGN' | 'UNASSIGN' | 'NOT_NEEDED';
/** The change a typed update asks for, or null when it states none the plan supports (delete, rename and so on are not offered here). */
export function buyerTaskUpdateActionFromMessage(message: string): BuyerTaskUpdateAction | null {
  if (/^\s*(?:please\s+)?mark\b.*\bnot needed\s*[.!]*\s*$/i.test(message)) return 'NOT_NEEDED';
  if (/\bunassign\b/i.test(message)) return 'UNASSIGN';
  if (/\b(?:re)?assign\b/i.test(message)) return 'ASSIGN';
  if (/\b(?:reschedule|move|push|postpone|delay)\b|\bdue date\b/i.test(message)) return 'RESCHEDULE';
  return null;
}
