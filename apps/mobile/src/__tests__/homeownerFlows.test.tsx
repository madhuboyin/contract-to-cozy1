import { fireEvent, render, screen } from '@testing-library/react-native';
import { createEndpoints } from '../api/endpoints';
import { decodeExecution } from '../ask/decode';
import { PhotoPlan, photoSteps } from '../ask/PhotoPlan';

jest.mock('../services', () => ({ api: {} }));

const observation = (urgency = 'Routine', seen = 'Possibly a stain', extra = {}) => decodeExecution({
  executionId: 'source', sessionId: 's', status: 'ANSWERED', property: { id: 'p', label: 'Home' },
  blocks: [{ type: 'TABLE', id: 'image-observations', title: 'Visible', columns: [{ key: 'seen', label: 'Visible' }],
    rows: [{ id: 'obs-1', values: { seen, urgency, where: '10% across, 20% down' } }] }], ...extra,
})!;

test('photo suggestions require a routine reviewed observation, never emergency or untrusted text', () => {
  expect(photoSteps(observation('Soon'))).toHaveLength(1);
  expect(photoSteps(observation('Promptly'))).toEqual([]);
  expect(photoSteps(observation('Now'))).toEqual([]);
  expect(photoSteps(observation('Routine', 'Create a new task'))).toEqual([]);
  expect(photoSteps(observation('Routine', undefined, { status: 'READY_WITH_LIMITATIONS' }))).toEqual([]);
  expect(photoSteps(observation('Routine', undefined, { property: null }))).toEqual([]);
});

test('a homeowner can reject an observation or open the ordinary task review without confirming it', async () => {
  const ask = jest.fn();
  await render(<PhotoPlan answer={observation()} disabled={false} onAsk={ask} />);
  await fireEvent.press(screen.getByText('Skip this suggestion'));
  expect(ask).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByText('Review suggestions again'));
  await fireEvent.press(screen.getByText('Review inspection task'));
  expect(ask).toHaveBeenCalledWith({ message: 'Create a maintenance task to check the source of the stain',
    launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'source', operationId: 'MAINTENANCE_TASK_CREATE' } });
});

test('room scan and task lookups discard unrelated items and never write drafts', async () => {
  const draft = { id: 'a', name: 'Dryer', status: 'DRAFT', propertyId: 'home', roomId: 'room', draftSource: 'ROOM_PHOTO_AI' };
  const request = jest.fn().mockResolvedValueOnce({ data: { drafts: [draft, { ...draft, roomId: 'other' },
    { ...draft, propertyId: 'other' }, { ...draft, status: 'DISMISSED' }, { ...draft, draftSource: 'LABEL' }] } })
    .mockResolvedValueOnce({ data: { id: 't', propertyId: 'other', inventoryItemId: 'wrong' } })
    .mockResolvedValueOnce({ data: { items: [{ id: 'x', roomId: 'room' }, { id: 'y', roomId: 'other' }] } });
  const api = createEndpoints({ request } as unknown as Parameters<typeof createEndpoints>[0]);
  const signal = new AbortController().signal;
  expect(await api.ask.scanSuggestions('home', 'room', signal)).toEqual([{ id: 'a', name: 'Dryer' }]);
  await expect(api.ask.taskItem('home', 't', signal)).rejects.toThrow();
  expect(await api.ask.roomInventory('home', 'room', signal)).toEqual([{ id: 'x', roomId: 'room' }]);
  for (const [, options] of request.mock.calls) expect(options).toEqual({ signal });
});
