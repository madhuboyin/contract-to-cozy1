import { fireEvent, render, screen } from '@testing-library/react-native';
import { CaptureCard } from '../ask/CaptureForms';
import { decodeCaptureRequest, inUSD } from '../ask/capture';
import forms from './fixtures/moneyForms.json';

// The server's own expense and recurring bill forms (kept current by apps/backend/tests/unit/mobileAskFixtures.test.js).
test.each([['expense', 'Amount ($)', '1199.50', '1,199.50'], ['recurring', 'Amount per billing period ($)', '1200', '1,200']] as const)('the %s form shows its amount with commas, and edits it without them', async (which, label, typed, shown) => {
  const form = decodeCaptureRequest(forms[which])!;
  expect(form).toBeTruthy();
  const onAct = jest.fn();
  await render(<CaptureCard form={form} sheet="closed" onAct={onAct} onCheckAgain={jest.fn()} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Open the form' }));
  const amount = () => screen.getByLabelText(label);
  await fireEvent(amount(), 'focus');
  await fireEvent.changeText(amount(), typed);
  expect(amount().props.value).toBe(typed);
  await fireEvent(amount(), 'blur');
  expect(amount().props.value).toBe(shown);
  await fireEvent(amount(), 'focus');
  expect(amount().props.value).toBe(typed);
});

test('a number is in dollars when its unit or its name says so, and not when it has another unit', () => {
  const is = (label: string, inputSchema: object) => inUSD({ label, inputSchema } as never);
  expect(is('Dues ($)', { type: 'NUMBER' })).toBe(true);
  expect(is('Annual adjustment $', { type: 'NUMBER' })).toBe(true);
  expect(is('Closing costs', { type: 'DECIMAL', unit: 'USD' })).toBe(true);
  expect(is('Monthly usage (kWh)', { type: 'NUMBER' })).toBe(false);
  expect(is('Share of $ paid', { type: 'NUMBER', unit: '%' })).toBe(false);
  expect(is('Notes ($)', { type: 'SHORT_TEXT' })).toBe(false);
});
