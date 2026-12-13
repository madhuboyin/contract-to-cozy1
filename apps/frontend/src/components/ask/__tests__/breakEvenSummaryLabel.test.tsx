import { render, screen } from '@testing-library/react';
import { BlockView } from '../blocks/registry';
import { AskBlockActionContext } from '../blocks/context';
import type { AskPresentationBlock } from '@/features/ask/types';

// Browser run 2026-12-13: "CROSSOVER PROJECTED" was shown over "This home has already broken even".
const view = (title: string, tone: 'DEFAULT' | 'CAUTION' = 'DEFAULT') => render(
  <AskBlockActionContext.Provider value={{ disabled: false, invoke: jest.fn() }}>
    <BlockView block={{ type: 'SUMMARY', id: 'break-even-summary', title, body: 'Body.', tone, actions: [] } as unknown as AskPresentationBlock} executionId="e" propertyId="home" itemActionsDisabled={false} onItemAction={() => undefined} onFilterClick={() => undefined} onCollectionPage={() => undefined} onAccessLost={() => undefined} />
  </AskBlockActionContext.Provider>,
);

describe('break-even summary label', () => {
  it('says "Already broken even" when the headline does', () => {
    view('This home has already broken even');
    expect(screen.getByText('Already Broken Even')).toBeInTheDocument();
    expect(screen.queryByText('Crossover Projected')).toBeNull();
  });
  it('keeps "Crossover projected" for a projected year and "Beyond horizon" for not reached', () => {
    view('Projected to break even in 2031 (year 5 of 10)');
    expect(screen.getByText('Crossover Projected')).toBeInTheDocument();
    view('Not projected to break even within 10 years', 'CAUTION');
    expect(screen.getByText('Beyond Horizon')).toBeInTheDocument();
  });
});
