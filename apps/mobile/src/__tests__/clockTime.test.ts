import { clockTime, fieldProblem, wireValue, type CaptureField } from '../ask/capture';

const time = { key: 'time', label: 'Time', required: true, inputSchema: { type: 'TIME' } } as CaptureField;

test('a time is taken the way people write it, and sent as the server wants it', () => {
  const cases: Array<[string, string | null]> = [['2:30 PM', '14:30'], ['2:30pm', '14:30'], ['9 a.m.', '09:00'], ['12:15 am', '00:15'], ['12 PM', '12:00'], ['14:30', '14:30'], ['2:30', null], ['25:00', null], ['13:00 PM', null], ['soon', null]];
  for (const [typed, sent] of cases) expect([typed, clockTime(typed)]).toEqual([typed, sent]);
  expect(wireValue(time, ' 2:30 PM ')).toBe('14:30');
  expect(fieldProblem(time, '2:30 PM', false)).toBeNull();
  expect(fieldProblem(time, '2:30', false)).toMatch(/AM or PM/);
  expect(fieldProblem(time, '', false)).toBe('Enter a time.');
});
