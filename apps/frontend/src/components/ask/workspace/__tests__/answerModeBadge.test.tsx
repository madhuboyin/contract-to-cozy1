import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AnswerModeBadge, CompositeFreshnessRange } from '../AnswerModeBadge';

// BICC-ANS-001/007: the badge words the declared mode for sighted and assistive-technology users, and is absent when there is nothing to say.
describe('AnswerModeBadge', () => {
  it('shows the label and an assistive description for an estimate', () => {
    const { container } = render(<AnswerModeBadge mode="ESTIMATE" />);
    expect(screen.getByText('Estimate')).toBeInTheDocument();
    expect(container.querySelector('[data-ask-answer-mode="ESTIMATE"]')).not.toBeNull();
    expect(screen.getByText(/Answer type:/)).toHaveClass('sr-only');
    expect(container.textContent).toMatch(/planning estimate, not a quote/);
  });

  it('says plainly that general guidance is not from the home record', () => {
    render(<AnswerModeBadge mode="GENERAL_GUIDANCE" />);
    expect(screen.getByText(/not from your home record/i)).toBeInTheDocument();
  });

  it('renders nothing for an unavailable answer, no mode, or an unknown mode', () => {
    const modes: Array<Parameters<typeof AnswerModeBadge>[0]['mode']> = ['UNAVAILABLE', null, undefined, 'SOMETHING_NEW' as never];
    for (const mode of modes) {
      const { container, unmount } = render(<AnswerModeBadge mode={mode} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});

describe('AnswerModeBadge for one part of a composed answer', () => {
  it('names the part it labels for assistive technology', () => {
    const { container } = render(<AnswerModeBadge mode="ESTIMATE" facetLabel="what would a new one cost" />);
    expect(container.textContent).toContain('Answer type for “what would a new one cost”: ');
    expect(screen.getByText('Estimate')).toBeInTheDocument();
  });
});

describe('AnswerModeBadge freshness', () => {
  it('labels the part’s date as its oldest fact, in the trust line’s date format, and says so to assistive technology', () => {
    const { container } = render(<AnswerModeBadge mode="HOME_RECORD" asOf="2026-10-02T10:00:00.000Z" />);
    expect(container.textContent).toContain('From your home record · oldest fact Oct 2, 2026');
    expect(container.textContent).toContain('The oldest evidence for this part is from Oct 2, 2026.');
  });

  it('reads a timestamp in the browser\'s time zone, so an evening fact is not shown on the next UTC day', () => {
    const asOf = '2026-12-18T02:00:00.000Z';
    const local = new Date(asOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const { container } = render(<AnswerModeBadge mode="HOME_RECORD" asOf={asOf} />);
    expect(container.textContent).toContain(`oldest fact ${local}`);
  });

  it('shows no date when none is known, never substituting another time', () => {
    for (const asOf of [null, undefined, 'not a date']) {
      const { container, unmount } = render(<AnswerModeBadge mode="ESTIMATE" asOf={asOf} />);
      expect(container.textContent).not.toMatch(/as of|oldest fact/);
      unmount();
    }
  });
});

describe('CompositeFreshnessRange', () => {
  it('shows the oldest-to-newest known evidence range with an accessible explanation', () => {
    const { container } = render(<CompositeFreshnessRange freshness={{ stalestAt: '2026-10-02T10:00:00.000Z', freshestAt: '2026-11-20T10:00:00.000Z' }} />);
    expect(container.querySelector('[data-ask-composite-freshness]')).not.toBeNull();
    expect(container.textContent).toContain('Evidence dates');
    expect(container.textContent).toContain('ranges from');
    expect(container.textContent).toContain('Evidence without a known date is not included');
  });

  it('renders nothing for a missing or invalid range', () => {
    for (const freshness of [undefined, { stalestAt: 'bad', freshestAt: '2026-11-20T10:00:00.000Z' }]) {
      const { container, unmount } = render(<CompositeFreshnessRange freshness={freshness} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
