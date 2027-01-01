/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AskIntakeDialog } from '../intake/AskIntakeDialog';
import { ComposerIntakeButton } from '../intake/ComposerIntakeButton';
import { canAddToHome, intakeFailureMessage, intakeResultQuestion, pickSingleFile } from '../intake/intakePresentation';
import { AskInlineContext } from '../inline/AskInlineContext';
import { api } from '@/lib/api/client';
import type { AskIntakeCandidate, AskIntakeConfig, AskIntakeView } from '@/features/ask/types';

jest.mock('@/lib/api/client', () => ({ api: {
  getAskIntakeConfig: jest.fn(), uploadAskIntakeFile: jest.fn(), getAskIntake: jest.fn(), analyzeAskIntake: jest.fn(), reviewAskIntakeCandidate: jest.fn(), promoteAskIntake: jest.fn(),
  updateAskIntakeLabel: jest.fn(), supplyAskIntakeDetail: jest.fn(), confirmAskIntakeLabel: jest.fn(), dismissAskIntakeLabel: jest.fn(), discardAskIntake: jest.fn(),
} }));
const mocks = api as unknown as Record<string, jest.Mock>;

const DISCLOSURES = {
  retention: 'The original file is kept in your Home Records until you remove it.', sharing: 'Household members can see the file according to the sensitivity you choose.',
  modelProcessing: 'To read a warranty, receipt, insurance policy or inspection report, the file is sent to Google Gemini, an AI service. Nothing is sent until you choose to read it.',
  localProcessing: 'An appliance label photo is read on our server with text recognition. It is not sent to an AI service.', confirmation: 'Reading a file only proposes details. Nothing is added to your home until you confirm it.',
};
const config = (): AskIntakeConfig => ({
  contractVersion: 'ask-intake-v1', acceptedTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], maxBytes: 10 * 1024 * 1024, sensitivities: ['STANDARD', 'PERSONAL', 'FINANCIAL', 'INSURANCE', 'LEGAL'],
  kinds: [
    { kind: 'WARRANTY', label: 'A warranty', description: 'Provider and dates.', acceptsImages: true, readsWith: 'MODEL' },
    { kind: 'RECEIPT', label: 'A receipt or invoice', description: 'What was paid.', acceptsImages: true, readsWith: 'MODEL' },
    { kind: 'INSURANCE_POLICY', label: 'An insurance policy', description: 'Carrier and limits.', acceptsImages: true, readsWith: 'MODEL' },
    { kind: 'APPLIANCE_LABEL', label: 'An appliance or product label', description: 'Brand, model and serial.', acceptsImages: true, readsWith: 'LOCAL_OCR' },
    { kind: 'INSPECTION_REPORT', label: 'An inspection report', description: 'Each finding is proposed for you to accept or reject. Only the ones you accept become an inspection report for you to go through.', acceptsImages: false, readsWith: 'MODEL' },
  ],
  reportTypes: ['GENERAL', 'ROOF'], disclosures: DISCLOSURES,
  safetyChecks: { engine: 'NONE', statement: 'Files are checked for a mismatched type, embedded programs and active content. No antivirus engine is connected, so this is not a full malware scan.' },
});
const view = (overrides: Partial<AskIntakeView> = {}): AskIntakeView => ({
  contractVersion: 'ask-intake-v1', generatedAt: `2026-10-20T12:00:0${Math.floor(Math.random() * 9)}.000Z`, propertyId: 'home-1', recordId: 'rec-1', versionId: 'ver-1', title: 'receipt', state: 'UPLOADED', kind: null, choice: null, needsDetails: null,
  classification: null, candidates: [], missingRequired: [], labelDraft: null, inspection: null, result: null,
  provenance: {
    original: { recordId: 'rec-1', versionId: 'ver-1', fileName: 'receipt.pdf', mimeType: 'application/pdf', sizeBytes: 2048, sha256: 'abcdef', uploadedAt: '2026-10-20T12:00:00.000Z', scanStatus: 'CLEAN', contentChecks: 'Checked that the file type matches its contents.' },
    reader: { status: 'NOT_RECORDED', reason: 'This file has not been read yet.' },
    pageAndRegion: { status: 'NOT_RECORDED', reason: 'The reader did not say where in the file these details were found.' },
  },
  disclosures: DISCLOSURES, ...overrides,
});
const candidate = (overrides: Partial<AskIntakeCandidate>): AskIntakeCandidate => ({
  id: 'c1', fieldKey: 'description', label: 'What it was for', proposedValue: 'Water heater', reviewedValue: null, effectiveValue: 'Water heater', confidence: 0.9, required: true, reviewStatus: 'PENDING', citation: 'AI extraction', promoted: false, evidence: { status: 'NOT_RECORDED', reason: 'The reader did not say where in the file this was found.' }, ...overrides,
});
const ok = (data: AskIntakeView) => ({ success: true, data });
const pdf = () => new File(['%PDF'], 'receipt.pdf', { type: 'application/pdf' });

const launch = jest.fn();
// What the dialog points at is the next question of the conversation behind it, not a page.
function renderDialog() { return render(<AskInlineContext.Provider value={{ launch, openExecution: jest.fn() }}><AskIntakeDialog open onOpenChange={jest.fn()} propertyId="home-1" /></AskInlineContext.Provider>); }
async function upload(file = pdf()) {
  const input = await screen.findByLabelText('Choose a file to add');
  fireEvent.change(input, { target: { files: [file] } });
}

describe('AskIntakeDialog', () => {
  beforeEach(() => { for (const mock of Object.values(mocks)) mock.mockReset(); mocks.getAskIntakeConfig.mockResolvedValue({ success: true, data: config() }); });

  it('leads with save-before-read, keeps detailed disclosures available, and makes both save actions explicit', async () => {
    renderDialog();
    expect(await screen.findByText('Step 1 of 3 · Choose file')).toBeInTheDocument();
    expect(screen.getByText('Your file is saved to Home Records first.')).toBeInTheDocument();
    expect(screen.getByText(/won't read it until you review/)).toBeInTheDocument();
    const disclosureSummary = screen.getByText('How storage and security work');
    const disclosures = disclosureSummary.closest('details') as HTMLDetailsElement;
    expect(disclosures.open).toBe(false);
    fireEvent.click(disclosureSummary);
    expect(disclosures.open).toBe(true);
    expect(await screen.findByText(/kept in your Home Records until you remove it/)).toBeInTheDocument();
    expect(screen.getByText(/Household members can see the file/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose and save a file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take and save a photo' })).toBeInTheDocument();
    expect(screen.getByLabelText('What the file contains')).toHaveValue('STANDARD');
    expect(mocks.uploadAskIntakeFile).not.toHaveBeenCalled();
    expect(mocks.analyzeAskIntake).not.toHaveBeenCalled();
  });

  it('keeps the file first with the chosen sensitivity, and reading needs the model-processing acknowledgement', async () => {
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.analyzeAskIntake.mockResolvedValue(ok(view({ state: 'REVIEW', kind: 'RECEIPT', candidates: [candidate({})] })));
    renderDialog();
    fireEvent.change(await screen.findByLabelText('What the file contains'), { target: { value: 'FINANCIAL' } });
    await upload();
    await waitFor(() => expect(mocks.uploadAskIntakeFile).toHaveBeenCalledWith('home-1', expect.any(File), 'FINANCIAL'));
    expect(await screen.findByText(/It has not been read yet/)).toBeInTheDocument();
    const read = screen.getByRole('button', { name: 'Read this file' });
    expect(read).toBeDisabled();
    expect(mocks.analyzeAskIntake).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: /A warranty/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /appliance or product label/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/I understand this file will be sent to an AI service/));
    expect(read).toBeEnabled();
    fireEvent.click(read);
    await waitFor(() => expect(mocks.analyzeAskIntake).toHaveBeenCalledWith('home-1', 'rec-1', { kind: 'AUTO', acknowledgedProcessing: true, inspection: undefined }));
    expect(await screen.findByText(/Check each detail/)).toBeInTheDocument();
  });

  it('a button that names the kind of file preselects it, so the declarations page is read as a policy, not guessed', async () => {
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.analyzeAskIntake.mockResolvedValue(ok(view({ state: 'REVIEW', kind: 'INSURANCE_POLICY', candidates: [candidate({})] })));
    render(<AskInlineContext.Provider value={{ launch, openExecution: jest.fn() }}><AskIntakeDialog open onOpenChange={jest.fn()} propertyId="home-1" presetKind="INSURANCE_POLICY" /></AskInlineContext.Provider>);
    await upload();
    expect(await screen.findByRole('radio', { name: /An insurance policy/ })).toBeChecked();
    fireEvent.click(screen.getByLabelText(/I understand this file will be sent to an AI service/));
    fireEvent.click(screen.getByRole('button', { name: 'Read this file' }));
    await waitFor(() => expect(mocks.analyzeAskIntake).toHaveBeenCalledWith('home-1', 'rec-1', { kind: 'INSURANCE_POLICY', acknowledgedProcessing: true, inspection: undefined }));
  });

  it('a required detail the reader did not find is typed in on its own row, saved as the person\'s entry, and a detail that has a row is edited instead', async () => {
    const carrier = candidate({ id: 'c-carrier', fieldKey: 'carrierName', label: 'Carrier', proposedValue: 'State Farm', effectiveValue: 'State Farm', reviewStatus: 'CONFIRMED', required: true });
    const missing = { fieldKey: 'policyNumber', label: 'Policy number', hasRow: false };
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.analyzeAskIntake.mockResolvedValue(ok(view({ state: 'REVIEW', kind: 'INSURANCE_POLICY', candidates: [carrier], missingRequired: ['Policy number'], missingRequiredFields: [missing] })));
    mocks.supplyAskIntakeDetail.mockResolvedValue(ok(view({ state: 'REVIEW', kind: 'INSURANCE_POLICY', candidates: [carrier, candidate({ id: 'c-number', fieldKey: 'policyNumber', label: 'Policy number', proposedValue: 'SF-123456', effectiveValue: 'SF-123456', reviewStatus: 'CORRECTED', required: true })], missingRequired: [], missingRequiredFields: [] })));
    renderDialog();
    await upload();
    fireEvent.click(await screen.findByLabelText(/I understand this file will be sent to an AI service/));
    fireEvent.click(screen.getByRole('button', { name: 'Read this file' }));
    expect(await screen.findByText(/Type in what Cozy could not find above/)).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add policy number' });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Policy number'), { target: { value: '  SF-123456 ' } });
    fireEvent.click(add);
    await waitFor(() => expect(mocks.supplyAskIntakeDetail).toHaveBeenCalledWith('home-1', 'rec-1', { fieldKey: 'policyNumber', value: 'SF-123456' }));
    await waitFor(() => expect(screen.queryByText(/Type in what Cozy could not find above/)).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Add to my home' })).toBeEnabled();
  });

  it('reports once when the uploaded original becomes a Home Record', async () => {
    const onRecordChanged = jest.fn();
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    render(<AskIntakeDialog open onOpenChange={jest.fn()} propertyId="home-1" onRecordChanged={onRecordChanged} />);
    await upload();
    await waitFor(() => expect(onRecordChanged).toHaveBeenCalledTimes(1));
  });

  it('reads a label photo locally with no AI acknowledgement, and never offers an inspection for a photo', async () => {
    const photo = view({ provenance: { ...view().provenance, original: { ...view().provenance.original, fileName: 'label.png', mimeType: 'image/png' } } });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(photo));
    mocks.analyzeAskIntake.mockResolvedValue(ok(view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, fields: [{ key: 'manufacturer', label: 'Brand', value: 'Rheem', confidence: 0.8 }] } })));
    renderDialog();
    await upload(new File(['x'], 'label.png', { type: 'image/png' }));
    await screen.findByText(/It has not been read yet/);
    expect(screen.queryByRole('radio', { name: /inspection report/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /appliance or product label/ }));
    expect(screen.getByText(/read on our server with text recognition/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/I understand this file will be sent/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Read this file' }));
    await waitFor(() => expect(mocks.analyzeAskIntake).toHaveBeenCalledWith('home-1', 'rec-1', { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false, inspection: undefined }));
    expect(await screen.findByDisplayValue('Rheem')).toBeInTheDocument();
  });

  it('asks the one question the server could not answer, limited to what the file can be', async () => {
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.analyzeAskIntake.mockResolvedValue(ok(view({ choice: { reason: 'We are not sure what kind of document this is.', options: [{ kind: 'WARRANTY', label: 'A warranty', description: '' }, { kind: 'RECEIPT', label: 'A receipt or invoice', description: '' }] } })));
    renderDialog();
    await upload();
    await screen.findByText(/It has not been read yet/);
    fireEvent.click(screen.getByLabelText(/I understand this file/));
    fireEvent.click(screen.getByRole('button', { name: 'Read this file' }));
    expect(await screen.findByText('We are not sure what kind of document this is.')).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([expect.stringContaining('A warranty'), expect.stringContaining('A receipt or invoice')]);
    expect(screen.queryByText('Let Cozy decide')).not.toBeInTheDocument();
  });

  const finding = (id: string, key: string, system: string, status: AskIntakeCandidate['reviewStatus'] = 'PENDING', evidence: AskIntakeCandidate['evidence'] = { status: 'NOT_RECORDED', reason: 'The reader did not say where in the file this was found.' }): AskIntakeCandidate => candidate({
    id, fieldKey: key, label: `${system} · Major`, proposedValue: `${system} problem`, effectiveValue: `${system} problem`, required: false, reviewStatus: status, evidence,
    finding: { homeSystem: system, severity: 'Major', conditionRating: 'POOR', recommendation: 'REPAIR', interpretation: 'It needs repair.', location: 'North slope', costRangeCents: { low: 50000, high: 120000 } },
  });

  it('asks an inspection report for its type and date before reading, and proposes findings instead of creating anything', async () => {
    const proposed = view({ state: 'REVIEW', kind: 'INSPECTION_REPORT', candidates: [finding('f1', 'finding:1', 'Roof'), finding('f2', 'finding:2', 'Plumbing')] });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.analyzeAskIntake.mockResolvedValue(ok(proposed));
    renderDialog();
    await upload();
    await screen.findByText(/It has not been read yet/);
    fireEvent.click(screen.getByRole('radio', { name: /inspection report/ }));
    expect(screen.getByText(/Each finding is proposed for you to accept or reject/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/I understand this file/));
    const read = screen.getByRole('button', { name: 'Read this file' });
    expect(read).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Inspection date'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('Report type'), { target: { value: 'ROOF' } });
    fireEvent.click(read);
    await waitFor(() => expect(mocks.analyzeAskIntake).toHaveBeenCalledWith('home-1', 'rec-1', { kind: 'INSPECTION_REPORT', acknowledgedProcessing: true, inspection: { reportType: 'ROOF', inspectionDate: '2026-09-01' } }));
    expect(await screen.findByText(/Only those are added, as a new inspection report/)).toBeInTheDocument();
    expect(mocks.promoteAskIntake).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Review the findings' })).not.toBeInTheDocument();
  });

  it('inspection findings can be accepted or rejected but not edited, and the report is created only from accepted ones', async () => {
    const proposed = view({ state: 'REVIEW', kind: 'INSPECTION_REPORT', candidates: [finding('f1', 'finding:1', 'Roof'), finding('f2', 'finding:2', 'Plumbing'), finding('f3', 'finding:3', 'HVAC')] });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(proposed));
    renderDialog();
    await upload();
    expect(await screen.findByText('0 accepted · 3 undecided · 0 rejected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
    const create = screen.getByRole('button', { name: /Create the report from 0 accepted findings/ });
    expect(create).toBeDisabled();
    const row = document.querySelector('[data-intake-candidate="finding:1"]') as HTMLElement;
    expect(within(row).getByText(/North slope · Repair · Estimated \$500 to \$1,200/)).toBeInTheDocument();
    mocks.reviewAskIntakeCandidate.mockResolvedValue(ok({ ...proposed, candidates: [finding('f1', 'finding:1', 'Roof', 'CONFIRMED'), finding('f2', 'finding:2', 'Plumbing', 'REJECTED'), finding('f3', 'finding:3', 'HVAC')] }));
    fireEvent.click(within(row).getByRole('button', { name: 'Accept Roof · Major' }));
    await waitFor(() => expect(mocks.reviewAskIntakeCandidate).toHaveBeenCalledWith('home-1', 'rec-1', 'f1', { action: 'CONFIRM', value: undefined }));
    expect(await screen.findByText('1 accepted · 1 undecided · 1 rejected')).toBeInTheDocument();
    const enabled = screen.getByRole('button', { name: 'Create the report from 1 accepted finding' });
    expect(enabled).toBeEnabled();
    mocks.promoteAskIntake.mockResolvedValue(ok({ ...proposed, candidates: [], inspection: { reportId: 'rep-1', status: 'REVIEW_PENDING', findingCount: 1 } }));
    fireEvent.click(enabled);
    expect(await screen.findByText(/created with the 1 finding you accepted/)).toBeInTheDocument();
    expect(screen.getByText(/rejected or left undecided were not added/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review the findings' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review the findings' }));
    expect(launch).toHaveBeenCalledWith({ question: 'Show me my inspection reports.' });
  });

  it('says where each detail came from, how that was established, or that the reader did not say', async () => {
    const proposed = view({ state: 'REVIEW', kind: 'RECEIPT', candidates: [
      candidate({ id: 'c1', fieldKey: 'description', evidence: { status: 'AVAILABLE', value: { page: 2, box: null, excerpt: 'Paid to Acme Plumbing', basis: 'TEXT_MATCH', description: 'Page 2' } } }),
      candidate({ id: 'c2', fieldKey: 'amount', label: 'Amount', evidence: { status: 'AVAILABLE', value: { page: 1, box: [100, 50, 140, 400], excerpt: null, basis: 'MODEL_REPORTED', description: 'Page 1, upper left' } } }),
      candidate({ id: 'c3', fieldKey: 'category', label: 'Category', required: false }),
    ] });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(proposed));
    renderDialog();
    await upload();
    const checked = (await screen.findByText('Page 2')).closest('p') as HTMLElement;
    expect(checked).toHaveTextContent('found in the file’s text');
    expect(checked).toHaveTextContent('Paid to Acme Plumbing');
    const reported = screen.getByText('Page 1, upper left').closest('p') as HTMLElement;
    expect(reported).toHaveTextContent('reported by the reader, not checked');
    expect(document.querySelector('[data-intake-candidate="category"] [data-intake-evidence="none"]')).toHaveTextContent('did not say where');
  });

  it('states what the safety checks actually are, and explains a blocked or unscannable file', async () => {
    mocks.uploadAskIntakeFile.mockRejectedValueOnce(Object.assign(new Error('x'), { payload: { error: { code: 'ASK_INTAKE_MALWARE_DETECTED' } } }));
    renderDialog();
    expect(await screen.findByText(/No antivirus engine is connected, so this is not a full malware scan/)).toBeInTheDocument();
    await upload();
    expect(await screen.findByText('This file was blocked because it may be harmful. It was not added.')).toBeInTheDocument();
    mocks.uploadAskIntakeFile.mockRejectedValueOnce(Object.assign(new Error('x'), { payload: { error: { code: 'ASK_INTAKE_SCAN_UNAVAILABLE' } } }));
    await upload();
    expect(await screen.findByText(/could not be checked for malware right now, so it was not added/)).toBeInTheDocument();
  });

  it('shows each proposed detail with its confidence, lets the person accept, edit or reject it, and blocks adding until the needed ones are decided', async () => {
    const pending = view({ state: 'REVIEW', kind: 'RECEIPT', classification: { kind: 'RECEIPT', modelLabel: 'RECEIPT', confidence: 0.92 }, missingRequired: ['Amount'], candidates: [
      candidate({}), candidate({ id: 'c2', fieldKey: 'amount', label: 'Amount', proposedValue: '1200', effectiveValue: '1200', confidence: 0.4 }), candidate({ id: 'c3', fieldKey: 'category', label: 'Category', proposedValue: 'APPLIANCE', effectiveValue: 'APPLIANCE', required: false }),
    ] });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(pending));
    renderDialog();
    await upload();
    expect(await screen.findByText(/Cozy read this as/)).toHaveTextContent('92% sure');
    const amount = document.querySelector('[data-intake-candidate="amount"]') as HTMLElement;
    expect(within(amount).getByText('40% sure')).toHaveClass('text-amber-800');
    expect(screen.getByText(/Still needed before this can be added: Amount/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to my home' })).toBeDisabled();
    mocks.reviewAskIntakeCandidate.mockResolvedValue(ok({ ...pending, candidates: pending.candidates.map((c) => c.id === 'c1' ? { ...c, reviewStatus: 'CONFIRMED' as const } : c) }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept What it was for' }));
    await waitFor(() => expect(mocks.reviewAskIntakeCandidate).toHaveBeenCalledWith('home-1', 'rec-1', 'c1', { action: 'CONFIRM', value: undefined }));
    mocks.reviewAskIntakeCandidate.mockResolvedValue(ok({ ...pending, missingRequired: [], candidates: pending.candidates.map((c) => c.id === 'c2' ? { ...c, reviewStatus: 'CORRECTED' as const, effectiveValue: '1250' } : c.id === 'c1' ? { ...c, reviewStatus: 'CONFIRMED' as const } : c) }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Amount' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '1250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.reviewAskIntakeCandidate).toHaveBeenLastCalledWith('home-1', 'rec-1', 'c2', { action: 'CORRECT', value: '1250' }));
    expect(await screen.findByRole('button', { name: 'Add to my home' })).toBeEnabled();
    expect(screen.getByText('Edited', { exact: false })).toBeInTheDocument();
    expect(mocks.promoteAskIntake).not.toHaveBeenCalled();
  });

  it('adds to the home only on the explicit action, then says what was created and where to see it', async () => {
    const ready = view({ state: 'REVIEW', kind: 'RECEIPT', candidates: [candidate({ reviewStatus: 'CONFIRMED' })] });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(ready));
    mocks.promoteAskIntake.mockResolvedValue(ok({ ...ready, state: 'COMPLETED', result: { entityType: 'EXPENSE', entityId: 'exp-1' } }));
    renderDialog();
    await upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Add to my home' }));
    expect(await screen.findByText('Expense added to your home.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show it in my home record' }));
    expect(launch).toHaveBeenCalledWith({ question: 'Show my home documents' });
  });

  it('rejecting a label adds nothing to inventory and says so', async () => {
    const draft = view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, fields: [{ key: 'manufacturer', label: 'Brand', value: 'Rheem', confidence: 0.8 }, { key: 'modelNumber', label: 'Model number', value: null, confidence: null }] } });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(draft));
    mocks.dismissAskIntakeLabel.mockResolvedValue(ok({ ...draft, state: 'COMPLETED', labelDraft: { ...draft.labelDraft!, status: 'DISMISSED' } }));
    renderDialog();
    await upload();
    expect(await screen.findByText(/This is a draft; it is not in your inventory yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText(/Rejected. Nothing was added to your home/)).toBeInTheDocument();
    expect(mocks.confirmAskIntakeLabel).not.toHaveBeenCalled();
  });

  it('edits label details before adding: adding is blocked until the changes are saved', async () => {
    const draft = view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, fields: [{ key: 'manufacturer', label: 'Brand', value: 'Rheem', confidence: 0.8 }] } });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(draft));
    mocks.updateAskIntakeLabel.mockResolvedValue(ok({ ...draft, labelDraft: { ...draft.labelDraft!, fields: [{ key: 'manufacturer', label: 'Brand', value: 'Rheem Corp', confidence: 0.8 }] } }));
    mocks.confirmAskIntakeLabel.mockResolvedValue(ok({ ...draft, state: 'COMPLETED', result: { entityType: 'INVENTORY_ITEM', entityId: 'item-1' } }));
    renderDialog();
    await upload();
    fireEvent.change(await screen.findByLabelText(/Brand/), { target: { value: 'Rheem Corp' } });
    expect(screen.getByRole('button', { name: 'Add to inventory' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.updateAskIntakeLabel).toHaveBeenCalledWith('home-1', 'rec-1', { manufacturer: 'Rheem Corp' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to inventory' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Add to inventory' }));
    expect(await screen.findByText('Item added to your inventory.')).toBeInTheDocument();
  });

  it('keeping a file without reading calls nothing and points at the original', async () => {
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    renderDialog();
    await upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Keep without reading' }));
    expect(await screen.findByText(/Kept in your Home Records without being read/)).toBeInTheDocument();
    expect(mocks.analyzeAskIntake).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show it in my documents' }));
    expect(launch).toHaveBeenCalledWith({ question: 'Show my home documents' });
  });

  it('removing a file goes to the recoverable trash and says so', async () => {
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.discardAskIntake.mockResolvedValue(ok(view({ state: 'DISCARDED' })));
    renderDialog();
    await upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove file' }));
    expect(await screen.findByText(/stays in the Home Records trash for 30 days/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add another file' }));
    expect(await screen.findByLabelText('Choose a file to add')).toBeInTheDocument();
  });

  it('shows where the result came from, including that the page and place are not recorded', async () => {
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view({ state: 'REVIEW', kind: 'RECEIPT', candidates: [candidate({})], provenance: { ...view().provenance, reader: { status: 'AVAILABLE', value: { kind: 'MODEL', name: 'gemini-2.0-flash' } } } })));
    renderDialog();
    await upload();
    const provenance = await screen.findByText('Where this came from');
    fireEvent.click(provenance);
    const panel = document.querySelector('[data-intake-provenance]') as HTMLElement;
    expect(panel).toHaveTextContent('receipt.pdf');
    expect(panel).toHaveTextContent('abcdef');
    expect(panel).toHaveTextContent('gemini-2.0-flash');
    expect(panel).toHaveTextContent('did not say where in the file');
  });

  it('accepts a dropped or pasted file, refuses several at once, and explains failures in plain words', async () => {
    mocks.uploadAskIntakeFile.mockRejectedValueOnce(Object.assign(new Error('dup'), { payload: { error: { code: 'PROPERTY_RECORD_DUPLICATE_CONTENT' } } }));
    renderDialog();
    const zone = await screen.findByText('Add a PDF or photo');
    const dialog = zone.closest('[role="dialog"]') as HTMLElement;
    fireEvent.drop(dialog, { dataTransfer: { files: [pdf(), pdf()] } });
    expect(await screen.findByText('Add one file at a time.')).toBeInTheDocument();
    expect(mocks.uploadAskIntakeFile).not.toHaveBeenCalled();
    fireEvent.paste(dialog, { clipboardData: { files: [pdf()] } });
    expect(await screen.findByText('This exact file is already in your Home Records.')).toBeInTheDocument();
    mocks.uploadAskIntakeFile.mockResolvedValueOnce(ok(view()));
    fireEvent.drop(dialog, { dataTransfer: { files: [pdf()] } });
    expect(await screen.findByText(/It has not been read yet/)).toBeInTheDocument();
  });

  it('shows a calm message when the service is paused and when no home is selected', async () => {
    mocks.getAskIntakeConfig.mockRejectedValue(Object.assign(new Error('paused'), { code: 'ASK_ACCOUNT_ROLE_ELIGIBILITY_DISABLED' }));
    const { unmount } = renderDialog();
    expect(await screen.findByText(/temporarily unavailable. Nothing was lost./)).toBeInTheDocument();
    unmount();
    render(<AskIntakeDialog open onOpenChange={jest.fn()} propertyId={undefined} />);
    expect(await screen.findByText('Select a home to add a file to it.')).toBeInTheDocument();
  });
});

describe('ComposerIntakeButton', () => {
  beforeEach(() => { for (const mock of Object.values(mocks)) mock.mockReset(); mocks.getAskIntakeConfig.mockResolvedValue({ success: true, data: config() }); });
  it('is a named button that opens the dialog, and loads nothing until it does', async () => {
    render(<ComposerIntakeButton propertyId="home-1" />);
    expect(mocks.getAskIntakeConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add a file to your home' }));
    expect(await screen.findByText('Add a file to your home', { selector: 'h2' })).toBeInTheDocument();
    expect(mocks.getAskIntakeConfig).toHaveBeenCalled();
  });

  it('returns focus to the button that opened it when the dialog closes (a modal must not drop focus on the page body)', async () => {
    render(<ComposerIntakeButton propertyId="home-1" />);
    const opener = screen.getByRole('button', { name: 'Add a file to your home' });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByText('Add a file to your home', { selector: 'h2' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Add a file to your home', { selector: 'h2' })).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});

function freshMocks() { for (const mock of Object.values(mocks)) mock.mockReset(); mocks.getAskIntakeConfig.mockResolvedValue({ success: true, data: config() }); }

describe('intake presentation', () => {
  it('only allows adding once a needed detail is decided and none is missing', () => {
    const base = view({ candidates: [candidate({ reviewStatus: 'PENDING' })] });
    expect(canAddToHome(base)).toBe(false);
    expect(canAddToHome({ ...base, candidates: [candidate({ reviewStatus: 'CONFIRMED' })] })).toBe(true);
    expect(canAddToHome({ ...base, candidates: [candidate({ reviewStatus: 'CONFIRMED' })], missingRequired: ['Amount'] })).toBe(false);
    expect(canAddToHome(view())).toBe(false);
    const findings = view({ kind: 'INSPECTION_REPORT', candidates: [candidate({ reviewStatus: 'PENDING' }), candidate({ id: 'c2', reviewStatus: 'REJECTED' })] });
    expect(canAddToHome(findings)).toBe(false);
    expect(canAddToHome({ ...findings, candidates: [candidate({ reviewStatus: 'CONFIRMED' }), candidate({ id: 'c2', reviewStatus: 'PENDING' })] })).toBe(true);
  });
  it('links each result to where it lives, and nothing when nothing was created', () => {
    expect(intakeResultQuestion(view({ result: { entityType: 'WARRANTY', entityId: 'w1' } }))).toBe('Show my warranties');
    expect(intakeResultQuestion(view({ result: { entityType: 'INVENTORY_ITEM', entityId: 'i1' } }))).toBe('Show my home inventory');
    expect(intakeResultQuestion(view())).toBeNull();
  });
  it('turns failure codes into plain sentences and files into one file', () => {
    expect(intakeFailureMessage(Object.assign(new Error('x'), { code: 'ASK_INTAKE_TOO_LARGE' }), 'fallback')).toBe('That file is larger than 10MB.');
    expect(intakeFailureMessage(new Error('HTTP Error: 500'), 'fallback')).toBe('fallback');
    expect(pickSingleFile([pdf(), pdf()]).problem).toBe('Add one file at a time.');
    expect(pickSingleFile([]).file).toBeNull();
  });

  // UI review 2026-12-15: raw server or proxy text ("Network error. Please check your connection.", "upstream failures", "No token
  // provided") reached the person; only a request they can fix shows the server's own sentence.
  it('never shows raw server, proxy or sign-in text; a fixable request keeps its own sentence', () => {
    const failure = (message: string, status: number | string, code?: string) => Object.assign(new Error(message), { status, ...(code ? { payload: { error: { code } } } : {}) });
    expect(intakeFailureMessage(failure('Network error. Please check your connection.', 'NETWORK'), 'step default')).toBe('step default');
    expect(intakeFailureMessage(failure('Invalid server response format (502)', 502), 'step default')).toBe('step default');
    expect(intakeFailureMessage(failure('Document analysis is temporarily unavailable due to upstream failures.', 503, 'AI_CIRCUIT_OPEN'), 'step default')).toMatch(/^Cozy can’t read files right now. Your file is saved/);
    expect(intakeFailureMessage(failure('Failed to analyze document with AI service.', 503, 'AI_UPSTREAM_ERROR'), 'step default')).toMatch(/Your file is saved/);
    expect(intakeFailureMessage(failure('No token provided', 401, 'NO_TOKEN'), 'step default')).toMatch(/sign-in has expired/);
    expect(intakeFailureMessage(failure('No token provided', 401), 'step default')).toBe('step default');
    expect(intakeFailureMessage(failure('Choose a type for this file.', 400), 'step default')).toBe('Choose a type for this file.');
  });

  it('shows a failure next to the step it belongs to, after the step, not at the top of a scrolled dialog', async () => {
    freshMocks();
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view()));
    mocks.analyzeAskIntake.mockRejectedValue(Object.assign(new Error('x'), { status: 503, payload: { error: { code: 'AI_UPSTREAM_ERROR' } } }));
    renderDialog();
    await upload();
    fireEvent.click(await screen.findByLabelText(/I understand this file will be sent/));
    fireEvent.click(screen.getByRole('button', { name: 'Read this file' }));
    const alert = await screen.findByText(/Cozy can’t read files right now/);
    const readButton = screen.getByRole('button', { name: 'Read this file' });
    expect(readButton.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('adding a file that is already kept opens that file where it was left instead of a dead end', async () => {
    freshMocks();
    mocks.uploadAskIntakeFile.mockRejectedValue(Object.assign(new Error('This exact file already exists in Home Records.'), { status: 409, payload: { error: { code: 'PROPERTY_RECORD_DUPLICATE_CONTENT', details: { recordId: 'rec-old', versionId: 'v', versionNumber: 1 } } } }));
    mocks.getAskIntake.mockResolvedValue(ok(view({ recordId: 'rec-old' })));
    renderDialog();
    await upload();
    expect(await screen.findByText(/already in your Home Records, so Cozy picked it up where you left off/)).toBeInTheDocument();
    expect(mocks.getAskIntake).toHaveBeenCalledWith('home-1', 'rec-old');
    expect(screen.getByRole('button', { name: 'Read this file' })).toBeInTheDocument();
    expect(screen.queryByText(/This exact file is already in your Home Records\./)).toBeNull();
  });

  it('a chat file saved to Home Records opens at the reading step, with no second upload', async () => {
    freshMocks();
    mocks.getAskIntake.mockResolvedValue(ok(view({ recordId: 'record-1' })));
    const consumed = jest.fn();
    render(<AskInlineContext.Provider value={{ launch, openExecution: jest.fn() }}><AskIntakeDialog open onOpenChange={jest.fn()} propertyId="home-1" resumeRecordId="record-1" onResumeConsumed={consumed} /></AskInlineContext.Provider>);
    expect(await screen.findByText(/Saved to Home Records. Say what it is and choose whether Cozy reads it/)).toBeInTheDocument();
    expect(mocks.getAskIntake).toHaveBeenCalledWith('home-1', 'record-1');
    expect(mocks.uploadAskIntakeFile).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Read this file' })).toBeInTheDocument();
    expect(consumed).toHaveBeenCalled();
  });

  it('"Scan an appliance label" asks for a photo, reads it on our server at once with no AI acknowledgement, and lets the person pick a room', async () => {
    freshMocks();
    const photo = view({ provenance: { ...view().provenance, original: { ...view().provenance.original, mimeType: 'image/jpeg', fileName: 'label.jpg' } } });
    const draft = view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, roomId: null, rooms: [{ id: 'room-b', name: 'Basement' }],
      fields: [{ key: 'manufacturer', label: 'Brand', value: 'Rheem', confidence: 0.9 }, { key: 'upc', label: 'Barcode (UPC)', value: null, confidence: null }] } });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(photo));
    mocks.analyzeAskIntake.mockResolvedValue(ok(draft));
    mocks.updateAskIntakeLabel.mockResolvedValue(ok({ ...draft, labelDraft: { ...draft.labelDraft!, roomId: 'room-b' } }));
    render(<AskInlineContext.Provider value={{ launch, openExecution: jest.fn() }}><AskIntakeDialog open onOpenChange={jest.fn()} propertyId="home-1" presetKind="APPLIANCE_LABEL" /></AskInlineContext.Provider>);
    expect(await screen.findByText('Scan an appliance label')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take a photo' })).toBeInTheDocument();
    expect(screen.getByLabelText('Choose a file to add')).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
    fireEvent.change(screen.getByLabelText('Choose a file to add'), { target: { files: [new File(['x'], 'label.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(mocks.analyzeAskIntake).toHaveBeenCalledWith('home-1', 'rec-1', { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false, inspection: undefined }));
    expect(await screen.findByLabelText('Room')).toBeInTheDocument();
    expect(screen.getByText('More details (barcode, SKU)')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'room-b' } });
    expect(screen.getByRole('button', { name: 'Add to inventory' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.updateAskIntakeLabel).toHaveBeenCalledWith('home-1', 'rec-1', expect.objectContaining({ roomId: 'room-b' })));
  });

  it('a scan started from the add-item form saves that form\'s room and name onto the draft once, and the review opens ready to add', async () => {
    freshMocks();
    const photo = view({ provenance: { ...view().provenance, original: { ...view().provenance.original, mimeType: 'image/jpeg', fileName: 'label.jpg' } } });
    const draft = view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, roomId: null, name: null, rooms: [{ id: 'room-k', name: 'Kitchen' }],
      fields: [{ key: 'manufacturer', label: 'Brand', value: 'Bosch', confidence: 0.9 }] } });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(photo));
    mocks.analyzeAskIntake.mockResolvedValue(ok(draft));
    mocks.updateAskIntakeLabel.mockResolvedValue(ok({ ...draft, generatedAt: '2026-12-28T12:00:09.000Z', labelDraft: { ...draft.labelDraft!, roomId: 'room-k', name: 'Dishwasher' } }));
    render(<AskInlineContext.Provider value={{ launch, openExecution: jest.fn() }}><AskIntakeDialog open onOpenChange={jest.fn()} propertyId="home-1" presetKind="APPLIANCE_LABEL" labelPreset={{ roomId: 'room-k', name: 'Dishwasher' }} /></AskInlineContext.Provider>);
    fireEvent.change(await screen.findByLabelText('Choose a file to add'), { target: { files: [new File(['x'], 'label.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(mocks.updateAskIntakeLabel).toHaveBeenCalledWith('home-1', 'rec-1', { roomId: 'room-k', name: 'Dishwasher' }));
    expect(await screen.findByDisplayValue('Dishwasher')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to inventory' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(mocks.updateAskIntakeLabel).toHaveBeenCalledTimes(1);
  });

  it('a rejected label is not a dead end: the same photo can be read again into a new draft (browser run 2026-12-28)', async () => {
    freshMocks();
    const rejected = view({ state: 'COMPLETED', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd0', status: 'DISMISSED', itemId: null, roomId: null, rooms: [], fields: [{ key: 'manufacturer', label: 'Brand', value: 'Bosch', confidence: 0.9 }] } });
    const reread = view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, roomId: null, rooms: [], fields: [{ key: 'manufacturer', label: 'Brand', value: 'Bosch', confidence: 0.9 }] } });
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(rejected));
    mocks.analyzeAskIntake.mockResolvedValue(ok(reread));
    renderDialog();
    await upload();
    fireEvent.click(await screen.findByRole('button', { name: 'Read the label again' }));
    await waitFor(() => expect(mocks.analyzeAskIntake).toHaveBeenCalledWith('home-1', 'rec-1', { kind: 'APPLIANCE_LABEL', acknowledgedProcessing: false, inspection: undefined }));
    expect(await screen.findByRole('button', { name: 'Add to inventory' })).toBeInTheDocument();
  });

  it('a label that became an inventory item offers no second reading', async () => {
    freshMocks();
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(view({ state: 'COMPLETED', kind: 'APPLIANCE_LABEL', result: { entityType: 'INVENTORY_ITEM', entityId: 'item-1' }, labelDraft: { id: 'd0', status: 'CONFIRMED', itemId: 'item-1', roomId: null, rooms: [], fields: [] } })));
    renderDialog();
    await upload();
    expect(await screen.findByText('Item added to your inventory.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Read the label again' })).toBeNull();
  });

  it('a label added before whose item was deleted says so, not "Rejected", shows the reading, and can be read again (browser run 2026-12-29)', async () => {
    freshMocks();
    const orphaned = view({ state: 'COMPLETED', kind: 'APPLIANCE_LABEL', result: null, labelDraft: { id: 'd0', status: 'CONFIRMED', itemId: null, roomId: null, rooms: [], fields: [] } });
    let finish: (value: unknown) => void = () => undefined;
    mocks.uploadAskIntakeFile.mockResolvedValue(ok(orphaned));
    mocks.analyzeAskIntake.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderDialog();
    await upload();
    expect(await screen.findByText(/added to your inventory before, but that item has since been deleted/)).toBeInTheDocument();
    expect(screen.queryByText(/^Rejected\./)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read the label again' }));
    expect(await screen.findByText('Reading the label…')).toBeInTheDocument();
    finish(ok(view({ state: 'REVIEW', kind: 'APPLIANCE_LABEL', labelDraft: { id: 'd1', status: 'DRAFT', itemId: null, roomId: null, rooms: [], fields: [{ key: 'manufacturer', label: 'Brand', value: 'Rheem', confidence: 0.9 }] } })));
    expect(await screen.findByRole('button', { name: 'Add to inventory' })).toBeInTheDocument();
  });
});
