import { render, screen } from '@testing-library/react';
import { BoundaryBlock } from '../blocks/CoreBlocks';
import type { AskPresentationBlock } from '@/features/ask/types';

// The emergency answer is a list of instructions, not a paragraph. The wording is the producer's; the card only splits it at sentence ends.
const BODY = 'Leave the home right away if you can do so safely, and take everyone with you. While you are inside or near the building, do not use switches, lights, appliances or other electrical devices, do not use a flame, and do not use a phone. '
  + 'Do not start a vehicle or use a garage-door opener in an attached garage. From outside and away from the building, call 911 or your local emergency number, and your gas utility’s emergency line if you smelled gas. '
  + 'Do not try to find or fix the cause yourself, and do not go back in until responders say it is safe.';
const SUGGESTIONS = ['Follow instructions from emergency responders or the utility.', 'Do not wait for an app assessment when there may be immediate danger.'];

const block = (over: Record<string, unknown>) => ({ type: 'BOUNDARY', id: 'emergency', title: 'Treat this as an immediate safety issue', body: BODY, severity: 'EMERGENCY', suggestions: SUGGESTIONS, ...over }) as unknown as AskPresentationBlock;
const renderBlock = (b: AskPresentationBlock) => { const Block = BoundaryBlock as unknown as (props: { block: AskPresentationBlock }) => JSX.Element; return render(<Block block={b} />); };

describe('emergency boundary', () => {
  it('shows each instruction as its own bullet, then the producer suggestions, in one list', () => {
    renderBlock(block({}));
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toHaveLength(7);
    expect(items[0]).toBe('Leave the home right away if you can do so safely, and take everyone with you.');
    expect(items[3]).toMatch(/^From outside and away from the building, call 911/);
    expect(items[4]).toMatch(/^Do not try to find or fix the cause yourself/);
    expect(items.slice(5)).toEqual(SUGGESTIONS);
    expect(screen.getAllByRole('list')).toHaveLength(1);
  });

  it('leaves a short caution boundary as a paragraph, and lists a long one', () => {
    const { unmount } = renderBlock(block({ severity: 'CAUTION', suggestions: [], body: 'This is general guidance. It is not an assessment of your home.' }));
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    unmount();
    renderBlock(block({ severity: 'CAUTION', suggestions: [] }));
    expect(screen.getAllByRole('listitem').length).toBeGreaterThanOrEqual(5);
  });
});
