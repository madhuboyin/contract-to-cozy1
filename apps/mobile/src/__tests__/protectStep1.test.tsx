import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

jest.mock('../media/nativeMedia', () => ({ nativeMedia: { toJpeg: async () => 'file:///tmp.jpg', sizeOf: async () => 100, remove: jest.fn(async () => undefined) } }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///warranty.pdf', mimeType: 'application/pdf', name: 'warranty.pdf', size: 2000 }] })) }));
const mockAsk = { uploadEventFile: jest.fn(async () => 'doc-9') };
jest.mock('../services', () => ({ api: { ask: mockAsk } }));
jest.mock('../state/connection', () => ({ useOnline: () => true }));
jest.mock('../ui/haptics', () => ({ haptics: { tap: () => undefined, choose: () => undefined, done: () => undefined, failed: () => undefined } }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { BlockView } = require('../ask/blocks/Blocks');
const { UploadHomeContext } = require('../ask/UploadHome');
/* eslint-enable @typescript-eslint/no-require-imports */

const action = (id: string, label: string, operationId: string) => ({ id, label, message: label, style: 'SECONDARY', interactionType: 'MUTATE_RECORD', operationId });
const show = async (entityType: string, actions: unknown[]) => {
  const onAsk = jest.fn();
  await render(<QueryClientProvider client={new QueryClient()}><UploadHomeContext.Provider value="home1">
    <BlockView executionId="e1" pendingUnsupported={false} onAsk={onAsk} block={{ type: 'GROUPED_LIST', id: 'list', title: 'Records', filters: [], actions: [],
      sections: [{ id: 's', title: 'Records', count: 1, items: [{ id: 'w1', title: 'Sears', entityType, description: null, status: null, meta: ['Expires Jan 1, 2028'], actions }] }] }} />
  </UploadHomeContext.Provider></QueryClientProvider>);
  await fireEvent.press(screen.getByRole('button', { name: /^Sears/ }));
  return onAsk;
};
const names = () => screen.getAllByRole('button').map(b => String(b.props.accessibilityLabel));

test('a warranty’s Delete is last, after everything else that can be done with it, and its paperwork can be attached', async () => {
  const onAsk = await show('WARRANTY', [action('edit-warranty', 'Edit warranty', 'WARRANTY_UPDATE'), action('delete-warranty', 'Delete warranty', 'WARRANTY_UPDATE'), action('keep-warranty', 'Keep this one', 'WARRANTY_UPDATE')]);
  const order = names();
  expect(['Edit warranty', 'Keep this one', 'Attach a document', 'Delete warranty'].map(n => order.indexOf(n))).toEqual([...['Edit warranty', 'Keep this one', 'Attach a document', 'Delete warranty'].map(n => order.indexOf(n))].sort((a, b) => a - b));
  expect(order).toContain('Attach a document');
  await fireEvent.press(screen.getByRole('button', { name: 'Attach a document' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Browse files' }));
  await waitFor(() => expect(onAsk).toHaveBeenCalledWith({ message: 'Attach this document to this warranty.',
    launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: 'e1', operationId: 'CAPTURE_EVIDENCE_CONFIRM', entityType: 'WARRANTY', entityId: 'w1', documentId: 'doc-9' } }));
});

test('a warranty someone may only read offers no file, and a policy keeps Delete last', async () => {
  await show('WARRANTY', [action('x', 'Remind me', 'REMINDER'), action('y', 'Compare', 'REMINDER')]);
  expect(names()).not.toContain('Attach a document');
  await screen.unmount();
  await show('INSURANCE_POLICY', [action('insurance-policy-delete', 'Delete policy', 'COVERAGE_COMMAND'), action('insurance-policy-edit', 'Edit policy', 'COVERAGE_COMMAND')]);
  expect(names().indexOf('Edit policy')).toBeLessThan(names().indexOf('Delete policy'));
  expect(names()).not.toContain('Attach a document');
});
