import { fireEvent, render, screen } from '@testing-library/react';
import { PreferenceReferenceBlock } from '../blocks/DecisionBlocks';

test('a material preference disclosure offers a one-turn answer without it', () => {
  const onFilterClick = jest.fn();
  render(<PreferenceReferenceBlock {...({
    block: {
      type: 'PREFERENCE_REFERENCE', id: 'pref-1', title: 'Using your confirmed plan', preferenceKey: 'OWNERSHIP_HORIZON',
      summary: 'Using your confirmed plan to sell in about 24 months.', visibility: 'HOUSEHOLD_SUMMARY', confirmedAt: null, expiresAt: null,
      withoutPreferenceQuestion: 'Answer this again without my saved preferences.',
    },
    executionId: 'execution-1', propertyId: 'property-1', itemActionsDisabled: false,
    onItemAction: jest.fn(), onFilterClick, onCollectionPage: jest.fn(), onAccessLost: jest.fn(),
  } as React.ComponentProps<typeof PreferenceReferenceBlock>)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Answer without this preference' }));
  expect(onFilterClick).toHaveBeenCalledWith('Answer this again without my saved preferences.');
});

