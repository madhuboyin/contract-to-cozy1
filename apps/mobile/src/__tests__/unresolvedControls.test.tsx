import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import fixtures from './fixtures/askResponses.json';

jest.mock('../services', () => ({ api: {} }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { Composer } = require('../ask/Composer');
const { Thread } = require('../ask/Thread');
const { decodeExecution } = require('../ask/decode');
/* eslint-enable @typescript-eslint/no-require-imports */

const confirmation = Object.values(fixtures).map(raw => decodeExecution(raw)).find(a => a?.status === 'NEEDS_CONFIRMATION' && a.confirmation)!;
const button = (name: string) => screen.queryByRole('button', { name });
const thread = async (state: 'pending' | 'unresolved') => {
  const onCheck = jest.fn();
  const onAct = jest.fn();
  await render(<Thread onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} onAct={onAct} onCheckAgainAction={onCheck}
    turns={[{ id: 't1', question: 'q', state: 'answer', answer: confirmation, work: { state } }]} />);
  return { onCheck, onAct };
};

test('an unresolved action offers Check again and Try again, and nothing else on the answer', async () => {
  const { onCheck } = await thread('unresolved');
  await fireEvent.press(button('Check again')!);
  expect(onCheck).toHaveBeenLastCalledWith('t1', undefined);
  await fireEvent.press(button('Try again')!);
  expect(onCheck).toHaveBeenLastCalledWith('t1', true);
  for (const name of [confirmation.confirmation.confirmLabel, 'Cancel']) {
    const buttons = screen.getAllByRole('button', { name });
    for (const each of buttons) expect(each.props.accessibilityState.disabled).toBe(true);
  }
});

test('an action still waiting to be looked up does not offer Try again', async () => {
  await thread('pending');
  expect(button('Check again')).toBeTruthy();
  expect(button('Try again')).toBeNull();
});

test('the composer holds back another file until the last upload is settled', async () => {
  const onCheckUpload = jest.fn();
  const onRetryUpload = jest.fn();
  const props = { draft: '', onDraft: jest.fn(), onSend: jest.fn(), onAttach: jest.fn(), onDetach: jest.fn(), uploading: false, attached: [], uploadError: null, onCheckUpload, onRetryUpload };
  const { rerender } = await render(<Composer {...props} uploadState="pending" />);
  expect(button('Attach a photo or PDF')!.props.accessibilityState.disabled).toBe(true);
  expect(button('Try again')).toBeNull();
  await fireEvent.press(button('Check again')!);
  expect(onCheckUpload).toHaveBeenCalledTimes(1);
  await rerender(<Composer {...props} uploadState="unresolved" />);
  await fireEvent.press(button('Try again')!);
  expect(onRetryUpload).toHaveBeenCalledTimes(1);
  await rerender(<Composer {...props} uploadState={null} />);
  expect(button('Attach a photo or PDF')!.props.accessibilityState.disabled).toBe(false);
});

test('a held answer disables its own step and says why; other answers keep theirs', async () => {
  const other = { ...confirmation, executionId: 'other' };
  await render(<Thread onAsk={jest.fn()} onCheckAgain={jest.fn()} onRetry={jest.fn()} held={new Set(['action:' + confirmation.executionId])}
    turns={[{ id: 't1', question: 'q', state: 'answer', answer: confirmation }, { id: 't2', question: 'q', state: 'answer', answer: other }]} />);
  expect(screen.getAllByText(/hasn’t been confirmed yet/)).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'Cancel' }).map(b => b.props.accessibilityState.disabled)).toEqual([true, false]);
});

test('a held upload stops sharing files here but not adding one to the home records', async () => {
  const onAddToHome = jest.fn();
  await render(<Composer draft="" onDraft={jest.fn()} onSend={jest.fn()} onAttach={jest.fn()} onDetach={jest.fn()} uploading={false} attached={[]} uploadError={null}
    uploadHeld onAddToHome={onAddToHome} />);
  expect(screen.getByText(/shared earlier hasn’t been confirmed yet/)).toBeTruthy();
  await fireEvent.press(button('Attach a photo or PDF')!);
  expect(button('Take a photo')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /Add a file to my home records/ }));
  // Once the sheet has gone: the file screen cannot open over one that is still leaving.
  await waitFor(() => expect(onAddToHome).toHaveBeenCalledTimes(1));
});
