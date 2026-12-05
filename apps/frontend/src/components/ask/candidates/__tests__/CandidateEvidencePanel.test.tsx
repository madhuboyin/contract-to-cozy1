import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CandidateEvidencePanel } from '../CandidateEvidencePanel';
import { api } from '@/lib/api/client';

jest.mock('@/lib/api/client', () => ({ api: {
  listAskCandidateScenarios: jest.fn(), createAskCandidateScenario: jest.fn(), deleteAskCandidateScenario: jest.fn(),
  listAskCandidateFindings: jest.fn(), createAskCandidateFinding: jest.fn(), updateAskCandidateFinding: jest.fn(), deleteAskCandidateFinding: jest.fn(),
} }));
const mocked = api as unknown as Record<string, jest.Mock>;
const home = { id: 'candidate-1', label: 'Maple Street' };

beforeEach(() => {
  Object.values(mocked).forEach((fn) => fn.mockReset());
  mocked.listAskCandidateScenarios.mockResolvedValue({ success: true, data: { scenarios: [] } });
  mocked.listAskCandidateFindings.mockResolvedValue({ success: true, data: { findings: [] } });
});

it('creates structured scenarios and findings only after explicit actions', async () => {
  mocked.createAskCandidateScenario.mockResolvedValue({ success: true, data: { id: 's1' } });
  mocked.createAskCandidateFinding.mockResolvedValue({ success: true, data: { id: 'f1' } });
  render(<CandidateEvidencePanel home={home} onBack={jest.fn()} />);
  expect(await screen.findByText('No scenarios saved.')).toBeInTheDocument();
  expect(mocked.createAskCandidateScenario).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Scenario name'), { target: { value: 'Higher mortgage rate' } });
  fireEvent.change(screen.getByLabelText('Assumptions or notes'), { target: { value: 'Compare at 7.25%.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add scenario' }));
  await waitFor(() => expect(mocked.createAskCandidateScenario).toHaveBeenCalledWith('candidate-1', { label: 'Higher mortgage rate', inputs: {}, notes: 'Compare at 7.25%.' }));
  fireEvent.change(screen.getByLabelText('Finding title'), { target: { value: 'Roof age unclear' } });
  fireEvent.change(screen.getByLabelText('Source page (optional)'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add finding' }));
  await waitFor(() => expect(mocked.createAskCandidateFinding).toHaveBeenCalledWith('candidate-1', { title: 'Roof age unclear', sourcePage: 12, notes: null }));
});

it('shows source/status and requires explicit resolution or deletion', async () => {
  mocked.listAskCandidateScenarios.mockResolvedValue({ success: true, data: { scenarios: [{ id: 's1', candidateId: home.id, label: 'Repair budget', inputs: {}, notes: 'Use $20,000.' }] } });
  mocked.listAskCandidateFindings.mockResolvedValue({ success: true, data: { findings: [{ id: 'f1', candidateId: home.id, title: 'Foundation note', status: 'OPEN', sourcePage: 4, notes: null }] } });
  mocked.updateAskCandidateFinding.mockResolvedValue({ success: true, data: {} });
  mocked.deleteAskCandidateScenario.mockResolvedValue({ success: true, data: { deleted: true } });
  render(<CandidateEvidencePanel home={home} onBack={jest.fn()} />);
  expect(await screen.findByText('Repair budget')).toBeInTheDocument();
  expect(screen.getByText('Source page 4')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }));
  await waitFor(() => expect(mocked.updateAskCandidateFinding).toHaveBeenCalledWith('candidate-1', 'f1', expect.objectContaining({ status: 'RESOLVED', title: 'Foundation note' })));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Delete scenario' })).not.toBeDisabled());
  fireEvent.click(screen.getByRole('button', { name: 'Delete scenario' }));
  await waitFor(() => expect(mocked.deleteAskCandidateScenario).toHaveBeenCalledWith('candidate-1', 's1'));
});

it('saves structured financing inputs on a scenario when entered', async () => {
  mocked.createAskCandidateScenario.mockResolvedValue({ success: true, data: { id: 's2' } });
  render(<CandidateEvidencePanel home={home} onBack={jest.fn()} />);
  expect(await screen.findByText('No scenarios saved.')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Scenario name'), { target: { value: '20% down at 6.5%' } });
  fireEvent.change(screen.getByLabelText('Offer price (USD, optional)'), { target: { value: '525000' } });
  fireEvent.change(screen.getByLabelText('Down payment % (optional)'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Interest rate % (optional)'), { target: { value: '6.5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add scenario' }));
  await waitFor(() => expect(mocked.createAskCandidateScenario).toHaveBeenCalledWith('candidate-1', {
    label: '20% down at 6.5%',
    inputs: { offerPriceUsd: 525000, downPaymentPercent: 20, interestRatePercent: 6.5 },
    notes: null,
  }));
});
