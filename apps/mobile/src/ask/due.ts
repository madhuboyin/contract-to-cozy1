/** A day already gone by "was due"; the day itself is still due. Days are compared, so it changes at midnight here and not at the recorded hour. */
export function dueWord(deadlineAt: string, now = new Date()): 'Due' | 'Was due' {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const time = Date.parse(deadlineAt);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) < today ? 'Was due' : 'Due';
}
