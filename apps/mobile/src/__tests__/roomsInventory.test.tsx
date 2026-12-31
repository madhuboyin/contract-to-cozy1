import { decodeCaptureRequest, editorState, activeFields, formProblems, normalizeEditorValue, type EditorField } from '../ask/capture';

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
