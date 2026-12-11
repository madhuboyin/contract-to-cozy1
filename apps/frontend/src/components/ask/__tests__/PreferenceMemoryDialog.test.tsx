/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PreferenceMemoryDialog } from '../PreferenceMemoryDialog';
import { api } from '@/lib/api/client';
import type { AskPreferenceCategory, AskPreferenceMemoryItem } from '@/features/ask/types';

jest.mock('@/lib/api/client', () => ({
  api: {
    getAskPreferences: jest.fn(),
    setAskPreferencesEnabled: jest.fn(),
    saveAskPreference: jest.fn(),
    updateAskPreference: jest.fn(),
    deleteAskPreference: jest.fn(),
    deleteAllAskPreferences: jest.fn(),
  },
}));

const mocks = api as unknown as Record<string, jest.Mock>;

function makeItem(id: string, category: AskPreferenceCategory, valueJson: Record<string, unknown>, propertyId: string | null = null): AskPreferenceMemoryItem {
  const now = '2026-12-05T00:00:00.000Z';
  return { id, userId: 'u1', propertyId, category, valueJson, consentPolicyVersion: 'bicc-d05-v1', consentedAt: now, createdAt: now, updatedAt: now };
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('supports creating preferences across all seven categories, editing, toggling, and deleting', async () => {
  mocks.getAskPreferences.mockResolvedValue({ success: true, data: { enabled: false, items: [] } });
  mocks.setAskPreferencesEnabled.mockResolvedValue({ success: true, data: { enabled: true, disabledAt: null } });
  let counter = 0;
  mocks.saveAskPreference.mockImplementation(async (payload) => ({
    success: true,
    data: { item: makeItem(`pref-${++counter}`, payload.category, payload.value, payload.propertyId ?? null) },
  }));
  mocks.updateAskPreference.mockImplementation(async (id, value) => ({
    success: true,
    data: { item: makeItem(id, 'COMMUNICATION', value) },
  }));
  mocks.deleteAskPreference.mockResolvedValue({ success: true });
  mocks.deleteAllAskPreferences.mockResolvedValue({ success: true });

  render(<PreferenceMemoryDialog open onOpenChange={jest.fn()} propertyId="11111111-1111-1111-1111-111111111111" />);
  await waitFor(() => expect(mocks.getAskPreferences).toHaveBeenCalledTimes(1));

  // Toggle enabled
  fireEvent.click(screen.getByRole('switch'));
  await waitFor(() => expect(mocks.setAskPreferencesEnabled).toHaveBeenCalledWith(true));

  const categorySelect = screen.getByLabelText('Preference category');
  const saveButton = () => screen.getByRole('button', { name: /save preference/i });

  // 1. COMMUNICATION
  fireEvent.change(categorySelect, { target: { value: 'COMMUNICATION' } });
  fireEvent.change(screen.getByLabelText('Communication style'), { target: { value: 'CONCISE' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'COMMUNICATION', value: { style: 'CONCISE' }, explicitConsent: true })));

  // 2. DIY_HIRE
  fireEvent.change(categorySelect, { target: { value: 'DIY_HIRE' } });
  fireEvent.change(screen.getByLabelText('DIY preference'), { target: { value: 'DIY' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'DIY_HIRE', value: { preference: 'DIY' } })));

  // 3. BUDGET_THRESHOLD
  fireEvent.change(categorySelect, { target: { value: 'BUDGET_THRESHOLD' } });
  fireEvent.change(screen.getByLabelText('Budget threshold in USD'), { target: { value: '2000' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'BUDGET_THRESHOLD', value: { maxAmountCents: 200000, currency: 'USD' } })));

  // 4. PLANNING_HORIZON
  fireEvent.change(categorySelect, { target: { value: 'PLANNING_HORIZON' } });
  fireEvent.change(screen.getByLabelText('Planning horizon in months'), { target: { value: '48' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'PLANNING_HORIZON', value: { months: 48 } })));

  // 5. PREFERRED_VENDOR
  fireEvent.change(categorySelect, { target: { value: 'PREFERRED_VENDOR' } });
  fireEvent.change(screen.getByLabelText('Preferred vendor name'), { target: { value: 'Acme Plumbing' } });
  fireEvent.change(screen.getByLabelText('Vendor trade'), { target: { value: 'Plumbing' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'PREFERRED_VENDOR', value: { name: 'Acme Plumbing', trade: 'Plumbing' } })));

  // 6. ACCESSIBILITY
  fireEvent.change(categorySelect, { target: { value: 'ACCESSIBILITY' } });
  fireEvent.change(screen.getByLabelText('Accessibility need'), { target: { value: 'PLAIN_LANGUAGE' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'ACCESSIBILITY', value: { need: 'PLAIN_LANGUAGE' } })));

  // 7. RISK_TOLERANCE
  fireEvent.change(categorySelect, { target: { value: 'RISK_TOLERANCE' } });
  fireEvent.change(screen.getByLabelText('Risk tolerance level'), { target: { value: 'LOW' } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(mocks.saveAskPreference).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'RISK_TOLERANCE', value: { level: 'LOW' }, propertyId: '11111111-1111-1111-1111-111111111111' })));

  expect(mocks.saveAskPreference).toHaveBeenCalledTimes(7);
  expect(screen.getByText('Concise')).toBeInTheDocument();
  expect(screen.getByText('Prefer DIY')).toBeInTheDocument();
  expect(screen.getByText('Acme Plumbing · Plumbing')).toBeInTheDocument();
  expect(screen.getByText('Plain language')).toBeInTheDocument();
  expect(screen.getByText('Low (conservative)', { selector: 'p' })).toBeInTheDocument();

  // Edit an item
  const editButtons = screen.getAllByRole('button', { name: 'Edit' });
  fireEvent.click(editButtons[editButtons.length - 1]);
  fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
  await waitFor(() => expect(mocks.updateAskPreference).toHaveBeenCalledTimes(1));

  // Delete one and confirm delete all
  fireEvent.click(screen.getByLabelText('Delete Communication style'));
  await waitFor(() => expect(mocks.deleteAskPreference).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole('button', { name: 'Delete all' }));
  expect(mocks.deleteAllAskPreferences).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm delete all' }));
  await waitFor(() => expect(mocks.deleteAllAskPreferences).toHaveBeenCalledTimes(1));
});

test('requires a selected property before saving RISK_TOLERANCE', async () => {
  mocks.getAskPreferences.mockResolvedValue({ success: true, data: { enabled: true, items: [] } });
  render(<PreferenceMemoryDialog open onOpenChange={jest.fn()} propertyId={null} />);
  await waitFor(() => expect(mocks.getAskPreferences).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText('Preference category'), { target: { value: 'RISK_TOLERANCE' } });
  fireEvent.click(screen.getByRole('button', { name: /save preference/i }));

  expect(await screen.findByRole('alert')).toHaveTextContent(/Select a home first/i);
  expect(mocks.saveAskPreference).not.toHaveBeenCalled();
});
