/** @jest-environment jsdom */
// Owner report 2026-12-28: the Ask "Add an item" form offered no way to scan; scanning lived only in the message bar.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InlineCaptureCard } from '../workspace/CaptureCards';
import { api } from '@/lib/api/client';
import type { AskCaptureRequest } from '@/features/ask/types';

jest.mock('@/lib/api/client', () => ({ api: { cancelAskExecution: jest.fn(), recordAskCaptureEvent: jest.fn(() => Promise.resolve()) } }));
const cancel = api.cancelAskExecution as unknown as jest.Mock;

const addItemRequest = (entered: Record<string, unknown> = {}) => ({
  requirementId: 'inventory-create-inputs', captureKey: 'INVENTORY_ITEM_CREATE_INPUTS', classification: 'WORKFLOW_INPUT', state: 'UNKNOWN',
  title: 'Add an item', question: 'Which item would you like to add?', helpText: null, allowNotSure: false, sensitivity: 'STANDARD',
  destinationLabel: null, fallbackHref: null, confirmationText: null, expectedContextVersion: 'v1', presentation: 'FORM',
  inputSchema: { type: 'GROUP', fields: [
    { key: 'name', label: 'Item name', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 120 } },
    { key: 'category', label: 'Category', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [{ label: 'Appliance', value: 'APPLIANCE' }] } },
    { key: 'roomId', label: 'Room', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [{ label: 'Kitchen', value: 'room-k' }, { label: 'No room (whole-home)', value: 'NONE' }] } },
  ] },
  currentAnswer: { name: null, category: null, roomId: null, ...entered },
}) as unknown as AskCaptureRequest;

beforeEach(() => { cancel.mockReset(); cancel.mockResolvedValue({ success: true, data: { executionId: 'add-1', status: 'CANCELLED' } }); window.localStorage.clear(); });

it('offers "Scan the label instead" on the add-item form, carries the room and name, and steps the form aside', async () => {
  const onScanLabel = jest.fn();
  const onCompleted = jest.fn();
  render(<InlineCaptureCard executionId="add-1" request={addItemRequest({ roomId: 'room-k', name: '  Dishwasher ' })} onCompleted={onCompleted} onScanLabel={onScanLabel} />);
  expect(screen.getByText(/or scan the appliance label/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Scan the label instead' }));
  expect(onScanLabel).toHaveBeenCalledWith(expect.any(HTMLButtonElement), { roomId: 'room-k', name: 'Dishwasher' });
  await waitFor(() => expect(cancel).toHaveBeenCalledWith('add-1', { reason: 'SWITCHED_TO_LABEL_SCAN' }));
  await waitFor(() => expect(onCompleted).toHaveBeenCalled());
});

it('does not carry "No room (whole-home)" as a room, nor an empty name', () => {
  const onScanLabel = jest.fn();
  render(<InlineCaptureCard executionId="add-2" request={addItemRequest({ roomId: 'NONE' })} onCompleted={jest.fn()} onScanLabel={onScanLabel} />);
  fireEvent.click(screen.getByRole('button', { name: 'Scan the label instead' }));
  expect(onScanLabel).toHaveBeenCalledWith(expect.any(HTMLButtonElement), { roomId: null, name: null });
});

it('shows no scan button where scanning is not available', () => {
  render(<InlineCaptureCard executionId="add-3" request={addItemRequest()} onCompleted={jest.fn()} />);
  expect(screen.queryByRole('button', { name: 'Scan the label instead' })).toBeNull();
  expect(screen.getByText(/Enter the name, category, and room — you’ll review before saving\./)).toBeInTheDocument();
});

it('shows the new room beside the room choice, and does not carry it into a scan as a recorded room', () => {
  const onScanLabel = jest.fn();
  const request = addItemRequest({ roomId: 'NEW_ROOM' }) as unknown as { inputSchema: { fields: unknown[] } };
  const when = { fieldKey: 'roomId', operator: 'EQUALS', value: 'NEW_ROOM' };
  request.inputSchema.fields.push(
    { key: 'newRoomType', label: 'New room type', required: true, when, inputSchema: { type: 'SINGLE_SELECT', options: [{ label: 'Kitchen', value: 'KITCHEN' }] } },
    { key: 'newRoomName', label: 'New room name', required: false, when, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
    { key: 'brand', label: 'Brand', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 80 } },
  );
  render(<InlineCaptureCard executionId="add-4" request={request as unknown as AskCaptureRequest} onCompleted={jest.fn()} onScanLabel={onScanLabel} />);
  expect(screen.getByText(/New room type/)).toBeInTheDocument();
  expect(screen.getByText(/New room name/).closest('details')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Scan the label instead' }));
  expect(onScanLabel).toHaveBeenCalledWith(expect.any(HTMLButtonElement), { roomId: null, name: null });
});
