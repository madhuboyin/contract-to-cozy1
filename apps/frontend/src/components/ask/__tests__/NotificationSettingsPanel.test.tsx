import { fireEvent, render, screen } from '@testing-library/react';
import { GenericGroupedListBlock } from '../blocks/GroupedListBlock';
import { AskBlockActionContext } from '../blocks/context';
import type { AskPresentationBlock } from '@/features/ask/types';

function renderSettings(
  block: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>,
  onItemAction = jest.fn(),
) {
  return render(
    <AskBlockActionContext.Provider value={{ disabled: false, invoke: jest.fn() }}>
      <GenericGroupedListBlock
        block={block}
        executionId="exec-notif-1"
        propertyId="prop-1"
        onAccessLost={jest.fn()}
        onItemAction={onItemAction}
        itemActionsDisabled={false}
        onFilterClick={jest.fn()}
        onCollectionPage={jest.fn()}
      />
    </AskBlockActionContext.Provider>,
  );
}

const sampleBlock: Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }> = {
  type: 'GROUPED_LIST',
  id: 'notification-settings-list',
  title: 'Settings',
  filters: [],
  actions: [],
  sections: [
    {
      id: 'quiet',
      title: 'Quiet hours',
      count: 1,
      items: [
        {
          id: 'quiet-hours',
          title: 'Quiet hours',
          description: 'Email, other than safety and active-damage notices, waits until quiet hours end.',
          status: 'Off',
          entityType: null,
          meta: ['No quiet hours set'],
          actions: [],
        },
      ],
    },
    {
      id: 'categories',
      title: 'Email by category',
      count: 3,
      items: [
        {
          id: 'SAFETY',
          title: 'Safety',
          description: 'Something that may affect safety was detected for your home.',
          status: 'Always sent',
          entityType: null,
          meta: ['Always sent'],
          actions: [],
        },
        {
          id: 'MAINTENANCE',
          title: 'Maintenance',
          description: 'Upcoming and overdue upkeep reminders.',
          status: 'Email on',
          entityType: null,
          meta: ['Email on'],
          actions: [
            {
              id: 'notification-setting-mute',
              label: 'Mute email · updates a home record after confirmation',
              message: 'Mute maintenance email',
              operationId: 'NOTIFICATION_SETTINGS_COMMAND',
              interactionType: 'MUTATE_RECORD',
              entityType: 'NOTIFICATION_SETTING',
              entityId: 'MAINTENANCE',
              style: 'QUIET',
            },
            {
              id: 'notification-setting-snooze',
              label: 'Snooze a week · updates a home record after confirmation',
              message: 'Snooze maintenance email for 7 days',
              operationId: 'NOTIFICATION_SETTINGS_COMMAND',
              interactionType: 'MUTATE_RECORD',
              entityType: 'NOTIFICATION_SETTING',
              entityId: 'MAINTENANCE',
              style: 'QUIET',
            },
          ],
        },
        {
          id: 'REFINANCE',
          title: 'Refinance',
          description: 'Mortgage rate opportunities.',
          status: 'Email off',
          entityType: null,
          meta: ['Email off'],
          actions: [
            {
              id: 'notification-setting-consent-grant',
              label: 'Turn on email · updates a home record after confirmation',
              message: 'Turn on refinance email',
              operationId: 'NOTIFICATION_SETTINGS_COMMAND',
              interactionType: 'MUTATE_RECORD',
              entityType: 'NOTIFICATION_SETTING',
              entityId: 'REFINANCE',
              style: 'PRIMARY',
            },
          ],
        },
      ],
    },
  ],
};

describe('NotificationSettingsPanel', () => {
  it('renders dedicated quiet-hours and 2-column category grid without generic list/card toggle or duplicated status text', () => {
    const { container } = renderSettings(sampleBlock);
    expect(container.querySelector('[data-notification-settings-panel]')).toBeInTheDocument();
    expect(container.querySelector('[data-notification-quiet-hours]')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cards' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'List' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Always sent')).toHaveLength(1);
    expect(screen.getByText('1 always sent')).toBeVisible();
    expect(screen.getByText('1 on')).toBeVisible();
    expect(screen.getByText('1 paused')).toBeVisible();
  });

  it('keeps category action buttons concise, preserves BICC-ANS-009 disclosure, and dispatches exact actions', () => {
    const onItemAction = jest.fn();
    const { container } = renderSettings(sampleBlock, onItemAction);

    const muteBtn = screen.getByRole('button', { name: 'Mute email · updates a home record after confirmation' });
    expect(muteBtn).toHaveAttribute('title', 'updates a home record after confirmation');
    fireEvent.click(muteBtn);

    expect(onItemAction).toHaveBeenCalledWith(
      'NOTIFICATION_SETTING',
      'MAINTENANCE',
      'Mute maintenance email',
      'NOTIFICATION_SETTINGS_COMMAND',
      'MUTATE_RECORD',
    );
    const legend = container.querySelector('[data-ask-action-effect-legend]');
    expect(legend).toHaveTextContent('Mute email updates a home record after confirmation');
    expect(legend).toHaveTextContent('Turn on email updates a home record after confirmation');
  });
});
