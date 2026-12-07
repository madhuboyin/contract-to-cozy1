import { render, screen } from '@testing-library/react';
import { BodyText, splitSentences } from '../blocks/BodyText';

const LONG = '1 critical and 1 high risk. Replacing those would cost an estimated $1,100. This risk is estimated from each appliance’s age alone; the Status Board also weighs warranty and maintenance, so the two can differ. Replacement model suggestions are not currently available in Ask.';

describe('BodyText', () => {
  it('shows a long multi-sentence body as one bullet per sentence, with the same words', () => {
    render(<BodyText body={LONG} className="text-sm" />);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toHaveLength(4);
    expect(items.join(' ')).toBe(LONG);
  });

  it('keeps a short body, a two-sentence body and a body already broken into lines as they are', () => {
    const { container, rerender } = render(<BodyText body="One short sentence. Another one." className="text-sm" />);
    expect(container.querySelector('ul')).toBeNull();
    rerender(<BodyText body={'A line.\nAnother line.\nA third line that makes this body long enough to count as such a thing, truly, honestly. And more words to pass two hundred characters in total for the guard.'} className="text-sm" />);
    expect(container.querySelector('ul')).toBeNull();
    rerender(<BodyText body={`${'Word '.repeat(30)}one. Second sentence here.`} className="text-sm" />);
    expect(container.querySelector('ul')).toBeNull();
  });

  it('does not split after an abbreviation or inside a number', () => {
    expect(splitSentences('Ask the U.S. Department of Energy. It costs $1.5 million, e.g. a large roof. Done.')).toEqual(['Ask the U.S. Department of Energy.', 'It costs $1.5 million, e.g. a large roof.', 'Done.']);
  });
});

describe('calm footnote', () => {
  const renderNote = async (body: string) => {
    const { BoundaryBlock } = await import('../blocks/CoreBlocks');
    const Block = BoundaryBlock as unknown as (props: { block: unknown }) => JSX.Element;
    const { CalmChromeContext } = await import('../blocks/calmContext');
    return render(<CalmChromeContext.Provider value><Block block={{ type: 'BOUNDARY', id: 'note', title: 'Planning figure—not a quote', body, severity: 'INFO', suggestions: [] }} /></CalmChromeContext.Provider>);
  };

  it('lists a footnote of two or more sentences under its lead, and keeps one sentence on one line', async () => {
    const { container, unmount } = await renderNote('Actual prices depend on materials, labor, permits and when you do the work. The reserve ledger is self-reported and is not connected to a bank.');
    const note = container.querySelector('[data-calm-footnote]');
    expect(note?.querySelectorAll('li')).toHaveLength(2);
    expect(note).toHaveTextContent('Planning figure—not a quote.');
    expect(note).toHaveTextContent('not connected to a bank.');
    unmount();
    const single = await renderNote('Actual prices depend on materials and labor.');
    expect(single.container.querySelector('[data-calm-footnote] li')).toBeNull();
  });
});

describe('BodyText sentence ends', () => {
  it('splits before a dollar amount or a number, as in "…lens. $1,200 is supported… estimated. 4 included categories…"', () => {
    expect(splitSentences('$5,856 per year is included in the operating expense lens. $1,200 is supported by confirmed records and $4,656 is estimated. 4 included categories are still missing and not counted as zero.')).toHaveLength(3);
  });
});
