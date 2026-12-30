import { fireEvent, render, screen } from '@testing-library/react-native';
import { EvidenceBlock } from '../ask/blocks/Blocks';
import { formatBytes } from '../intake/intakeFlow';

test('a whole number of megabytes has no decimal', () => {
  expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB');
  expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.5 MB');
});

test('the same evidence is one row with a count, and a long list opens on request', async () => {
  const items = [
    ...Array.from({ length: 3 }, (_, i) => ({ id: `w${i}`, label: 'Accepted work', source: 'Work item', observedAt: `2026-12-0${i + 1}` })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: `d${i}`, label: `Document ${i}`, source: 'Home Record', observedAt: null })),
  ];
  const props = { block: { type: 'EVIDENCE', id: 'e', title: 'Based on', items } } as unknown as Parameters<typeof EvidenceBlock>[0];
  await render(<EvidenceBlock {...props} />);
  expect(screen.getAllByText('Accepted work')).toHaveLength(1);
  expect(screen.getByText('Work item · 3 records · as of Dec 3, 2026')).toBeTruthy();
  expect(screen.queryByText('Document 3')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Show all 5' }));
  expect(screen.getByText('Document 3')).toBeTruthy();
});
