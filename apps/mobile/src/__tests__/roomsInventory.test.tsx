import { fireEvent, render, screen } from '@testing-library/react-native';
import { decodeCaptureRequest, editorState, activeFields, formProblems, normalizeEditorValue, type EditorField } from '../ask/capture';
import { ideaRequest, searchable, searchIdeas } from '../ask/exploreIdeas';
import { DateField } from '../ui/DateField';

const WHY = 'Appliances and belongings need a room.';
const rooms = [{ label: 'No room (whole home)', value: 'NONE', notFor: { field: 'category', values: ['APPLIANCE'], why: WHY } }, { label: 'Laundry', value: 'r1' }];
const categories = [{ label: 'Appliance', value: 'APPLIANCE' }, { label: 'HVAC', value: 'HVAC' }];
const base = { requirementId: 'r', captureKey: 'K', title: 'Add an item', question: 'Which?', expectedContextVersion: 'v', allowNotSure: false };

test('a choice that cannot go with the category is not offered, and says why when it was already chosen', () => {
  const form = decodeCaptureRequest({ ...base, inputSchema: { type: 'GROUP', fields: [
    { key: 'category', label: 'Category', required: true, inputSchema: { type: 'SINGLE_SELECT', options: categories } },
    { key: 'roomId', label: 'Room', required: true, inputSchema: { type: 'SINGLE_SELECT', options: rooms } },
  ] } })!;
  if (form.kind !== 'fields') throw new Error('fields expected');
  const offered = (category?: string) => (activeFields(form.fields, { category })[1].inputSchema as { options: Array<{ value: string }> }).options.map(o => o.value);
  expect(offered()).toEqual(['NONE', 'r1']);
  expect(offered('HVAC')).toEqual(['NONE', 'r1']);
  expect(offered('APPLIANCE')).toEqual(['r1']);
  expect(formProblems(form.fields, { category: 'APPLIANCE', roomId: 'NONE' }, false)).toEqual({ roomId: WHY });
  expect(formProblems(form.fields, { category: 'HVAC', roomId: 'NONE' }, false)).toEqual({});
});

test('the edit form holds to the same rule', () => {
  const field = (key: string, options: EditorField['options']) => ({ key, label: key, kind: 'SELECT', section: 's', required: true, options });
  const form = decodeCaptureRequest({ ...base, inputSchema: { type: 'GROUP', fields: [] }, editor: {
    recordLabel: 'Fan', sections: [{ id: 's', title: 'S' }], fields: [field('category', categories), field('roomId', rooms)], original: { category: 'HVAC', roomId: 'NONE' },
  } })!;
  if (form.kind !== 'editor') throw new Error('editor expected');
  expect(editorState(form, { category: 'APPLIANCE', roomId: 'NONE' }).problems).toEqual({ roomId: WHY });
  expect(editorState(form, { category: 'APPLIANCE', roomId: 'r1' }).problems).toEqual({});
});

test('an amount can be typed the way it is written', () => {
  const money = { key: 'c', label: 'Cost', kind: 'MONEY', section: 's', required: false } as EditorField;
  expect(['1,199', '$1,199.50', '850', '1,19', 'about 5'].map(v => normalizeEditorValue(money, v))).toEqual(['1199.00', '1199.50', '850.00', '1,19', 'about 5']);
});

test('searching for a room or an item finds the list and how to add one, even when the server lists neither', () => {
  const found = (typed: string) => searchIdeas(searchable([]), typed).map(f => f.idea.id);
  expect(found('room')[0]).toBe('understand-rooms');
  expect(found('add room')[0]).toBe('add-room');
  expect(found('add item')[0]).toBe('add-item');
  const add = searchIdeas(searchable([]), 'add room')[0].idea;
  expect(ideaRequest(add)).toEqual({ message: 'Add a room to my home record.', launchContext: { surface: 'MOBILE_ASK', operationId: 'ROOM_CREATE' } });
});

test('the shortcuts are found by searching, by their name and by other words', () => {
  const first = (typed: string) => searchIdeas(searchable([]), typed)[0]?.idea;
  for (const typed of ['documents', 'find a document', 'document', 'receipt', 'files']) expect(first(typed)?.question).toBe('Show my documents');
  expect(first('export')?.question).toBe('Export my home record');
  expect(first('saved')?.question).toBe('Show my saved results');
  expect(ideaRequest(first('documents')!)).toEqual({ message: 'Show my documents' });
});

test('a purchase date starts at the year, since it is usually years back', async () => {
  const year = new Date().getFullYear();
  await render(<DateField label="Purchase date" value="" onChange={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Purchase date' }));
  expect(screen.getByRole('button', { name: String(year - 11) })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: String(year - 3) }));
  expect(screen.getByRole('button', { name: `May ${year - 3}` })).toBeTruthy();
});
