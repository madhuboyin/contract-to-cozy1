import { Linking } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SummaryBlock } from '../ask/blocks/Blocks';
import { centred, rowProgress } from '../ask/journeys';
import { countOf } from '../ask/plainIdeas';
import { noTownFeed, TOWN_SITES } from '../ask/townSite';

test('a guide row knows how far along it is, and the current step is centred', () => {
  expect(rowProgress({ entityType: 'GUIDANCE_JOURNEY', description: 'Aging System · 1 of 3 steps done' })).toEqual({ completed: 1, total: 3 });
  expect(rowProgress({ entityType: 'GUIDANCE_JOURNEY', description: 'Aging System · 0 of 0 steps done' })).toBeNull();
  expect(rowProgress({ entityType: 'MAINTENANCE_TASK', description: '1 of 3 steps done' })).toBeNull();
  expect(centred({ x: 400, width: 100 }, 300)).toBe(300);
  expect(centred({ x: 0, width: 100 }, 300)).toBe(0);
});

test('warranties, policies and open claims are counted beside their prompts, when known', () => {
  const counts = { rooms: 1, items: 1, materials: 0, warranties: 3, policies: 1, claims: 0 };
  expect(countOf('protect-warranties', counts)).toBe('3 warranties');
  expect(countOf('protect-insurance-policies', counts)).toBe('1 policy');
  expect(countOf('tool-claims', counts)).toBe('None open');
  expect(countOf('tool-claims', { rooms: 1, items: 1, materials: 0 })).toBeUndefined();
});

test('with nothing to read for the town, the official directory is one tap away', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
  const block = { type: 'SUMMARY', id: 'community-summary', title: 'Cozy has no alerts feed for Metuchen yet', body: 'Check there.', tone: 'DEFAULT', actions: [] } as never;
  await render(<SummaryBlock block={block} executionId="e" pendingUnsupported={false} onAsk={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Find my town’s website' }));
  expect(open).toHaveBeenCalledWith(TOWN_SITES);
  expect(noTownFeed('Community events near Metuchen, NJ')).toBe(false);
  open.mockRestore();
});
