import { Share } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Thread } from '../ask/Thread';
import { decodeExecution } from '../ask/decode';
import { shareText } from '../ask/shareText';
import { hourOf, sceneLook, seasonOf } from '../ui/sceneLook';
import { light } from '../ui/theme';
import fixtures from './fixtures/askResponses.json';

const decode = (raw: unknown) => decodeExecution(raw, Date.parse('2026-12-29T15:00:00.000Z'))!;
const show = async (raw: unknown) => {
  const answer = decode(raw);
  await render(<Thread homes={[]} onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} turns={[{ id: 't1', question: answer.question, state: 'answer', answer }]} />);
  return answer;
};

test('an answer is shared as plain words, with its figures and its question', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const answer = await show(fixtures.refinanceComparison);
  await fireEvent.press(screen.getByRole('button', { name: 'Copy or share this answer' }));
  const message = (share.mock.calls[0][0] as { message: string }).message;
  expect(message).toBe(shareText(answer));
  expect(message).toMatch(/^Should I refinance\?/);
  expect(message).toContain('Monthly payment: $1,890');
  expect(message).toContain('National benchmarks, not a lender quote.');
});

test('holding the answer shares it too', async () => {
  const share = jest.spyOn(Share, 'share').mockClear().mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  await show(fixtures.refinanceComparison);
  await fireEvent(screen.getByText('Keep or refinance'), 'longPress');
  expect(share).toHaveBeenCalledTimes(1);
});

test('an answer still asking for something is not offered for sharing', async () => {
  await show(fixtures.needsConfirmation);
  expect(screen.queryByRole('button', { name: 'Copy or share this answer' })).toBeNull();
  expect(shareText(decode(fixtures.captureEditor))).toBeNull();
  // Its own controls keep working: nothing around them is switched off.
  for (let at = screen.getAllByRole('button', { name: 'Mark done' })[0].parent; at; at = at.parent) {
    expect(at.props.accessibilityState?.disabled ?? at.props['aria-disabled'] ?? false).toBe(false);
  }
});

test('every sample answer turns into words without failing', () => {
  for (const raw of Object.values(fixtures)) {
    const text = shareText(decode(raw));
    if (text) expect(text).not.toMatch(/undefined|null|\[object/);
  }
});

test('the picture follows the hour and the season, with snow only where it is known to fall', () => {
  expect([6, 12, 18, 23, 2].map(h => hourOf(new Date(2026, 5, 1, h)))).toEqual(['dawn', 'day', 'dusk', 'night', 'night']);
  expect([0, 3, 6, 9, 11].map(m => seasonOf(new Date(2026, m, 1)))).toEqual(['winter', 'spring', 'summer', 'autumn', 'winter']);
  const winter = new Date(2026, 0, 10, 12);
  expect(sceneLook('light', light.scene, winter, 'IL').snow).toBeTruthy();
  expect(sceneLook('light', light.scene, winter, 'FL').snow).toBeNull();
  expect(sceneLook('light', light.scene, winter).snow).toBeNull();
  expect(sceneLook('light', light.scene, new Date(2026, 6, 10, 12), 'IL').snow).toBeNull();
});
