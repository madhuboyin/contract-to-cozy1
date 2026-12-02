// BICC-1D.n (HOME_HABIT_UPDATE write family): typed text for acting on a Home Habit Coach habit, shared by the routing rule and the handler (pure text, no imports).
// A typed request must say the word "habit" (otherwise "Mark the furnace filter done" is a maintenance task) and one of five actions; the habit is found by the words between the verb and "habit".
// A typed request only opens the same confirmation the habit's buttons open; the habit changes after that card is confirmed.

export type HabitTypedAction = 'ADOPT' | 'COMPLETE' | 'SNOOZE' | 'SKIP' | 'DISMISS';
export type HabitUpdateRequest = { action: HabitTypedAction; subject: string };

const LEAD = '^\\s*(?:please\\s+)?(?:(?:can|could|would)\\s+you\\s+(?:please\\s+)?)?(?:i\\s+(?:need|want)\\s+to\\s+)?';
const NAME = '(?:(?:the|my|our|this|that)\\s+)?((?:(?!habit\\b)[a-z0-9&\'-]+\\s+){0,5}?)habit\\b';
const TAIL = '(?!\\s+(?:coach|preferences?|settings?|reminders?)\\b)';
const rule = (verbs: string, extra = '') => new RegExp(`${LEAD}(?:${verbs})\\s+${NAME}${TAIL}${extra}`, 'i');

const RULES: ReadonlyArray<{ action: HabitTypedAction; pattern: RegExp }> = [
  { action: 'ADOPT', pattern: new RegExp(`${LEAD}(?:add|move|put|make)\\s+${NAME}.{0,20}?\\b(?:to|into|as)\\s+(?:my\\s+|the\\s+|a\\s+)?(?:maintenance\\s+)?(?:routine|tasks?|schedule|checklist)\\b`, 'i') },
  { action: 'DISMISS', pattern: new RegExp(`${LEAD}(?:stop\\s+suggesting|dismiss|hide|remove|never\\s+suggest)\\s+${NAME}`, 'i') },
  { action: 'SNOOZE', pattern: rule('snooze|postpone|delay|remind\\s+me\\s+later\\s+about') },
  { action: 'SKIP', pattern: rule('skip') },
  { action: 'COMPLETE', pattern: rule('mark|finish|complete|check\\s+off', '.{0,20}?(?:\\b(?:as\\s+)?(?:done|complete|completed|finished)\\b|$)') },
];
// "I did the smoke detector habit", "I finished the gutter habit".
const DID = new RegExp(`${LEAD}(?:i|we)\\s+(?:did|finished|completed|have\\s+done)\\s+${NAME}`, 'i');

const clean = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();

/** The action and the habit words a typed message names, or null when it is not a habit request. An empty subject means "a habit" with no name ("Mark this habit done"). */
export function habitUpdateRequestFromMessage(message: string): HabitUpdateRequest | null {
  const text = message.trim();
  for (const { action, pattern } of RULES) {
    const match = text.match(pattern);
    if (match) return { action, subject: clean(match[1] ?? '') };
  }
  const did = text.match(DID);
  return did ? { action: 'COMPLETE', subject: clean(did[1] ?? '') } : null;
}
export const isHabitUpdateRequest = (message: string): boolean => habitUpdateRequestFromMessage(message) !== null;

const STOP = new Set(['the', 'a', 'my', 'our', 'this', 'that', 'home', 'routine', 'task']);
const words = (value: string): string[] => clean(value).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((word) => word && !STOP.has(word));

/** The habits whose title contains every word the request names (singular/plural tolerant). Empty subject matches nothing: a habit is never guessed. */
export function matchHabitsBySubject<T extends { title: string }>(subject: string, habits: readonly T[]): T[] {
  const wanted = words(subject).map((word) => word.replace(/s$/, ''));
  if (wanted.length === 0) return [];
  return habits.filter((habit) => {
    const have = words(habit.title).map((word) => word.replace(/s$/, ''));
    return wanted.every((word) => have.includes(word));
  });
}
