/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { ComposerToolsMenu } from '../ComposerToolsMenu';

// UI review 2026-12-15: the label scan lived only inside "Save a file to Home Records" → "An appliance or product label".
describe('ComposerToolsMenu', () => {
  const open = () => {
    const trigger = screen.getByRole('button', { name: 'Add files or compare homes' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
  };

  it('offers "Scan an appliance label" when a home can take it, and it opens the label scan', async () => {
    const onScanLabel = jest.fn();
    render(<ComposerToolsMenu onAttachChatFile={jest.fn()} onAddHomeRecordFile={jest.fn()} onScanLabel={onScanLabel} onOpenCandidates={jest.fn()} />);
    open();
    fireEvent.click(await screen.findByText('Scan an appliance label'));
    expect(onScanLabel).toHaveBeenCalledTimes(1);
  });

  it('leaves the item out when there is no home to add an item to', async () => {
    render(<ComposerToolsMenu onAttachChatFile={jest.fn()} onAddHomeRecordFile={jest.fn()} onOpenCandidates={jest.fn()} />);
    open();
    expect(await screen.findByText('Save a file to Home Records')).toBeInTheDocument();
    expect(screen.queryByText('Scan an appliance label')).toBeNull();
  });
});
