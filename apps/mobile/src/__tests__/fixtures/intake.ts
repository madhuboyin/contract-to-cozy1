import type { IntakeConfig } from '../../api/endpoints';
import type { AskIntakeCandidate, AskIntakeView } from '../../ask/contracts';

/**
 * Intake views typed against the generated `AskIntakeView` contract (askIntake.contract.ts), so tsc rejects a
 * fixture the server could not send. Config mirrors GET /api/ask/intake/config.
 */
const disclosures: AskIntakeView['disclosures'] = {
  retention: 'The original file is kept in your Home Records until you remove it. Removing it moves it to the trash for 30 days, then it is deleted unless a retention rule or legal hold keeps it.',
  sharing: 'Everyone in your household can open the file, unless an owner limits it to owners. It is not shared outside your household.',
  modelProcessing: 'To read a warranty, receipt, insurance policy or inspection report, the file is sent to Google Gemini, an AI service, to extract the details. Nothing is sent until you choose to read it.',
  localProcessing: 'An appliance label photo is read on our server with text recognition. It is not sent to an AI service. The photo is kept as the original; the text it contains is kept for 7 days to build the draft.',
  confirmation: 'Reading a file only proposes details. Nothing is added to your home until you accept it. Anything you reject, or leave undecided, is never added.',
};

export const intakeConfig: IntakeConfig = {
  contractVersion: 'ask-intake-v1',
  acceptedTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
  maxBytes: 10 * 1024 * 1024,
  sensitivities: ['STANDARD', 'PERSONAL', 'FINANCIAL', 'INSURANCE', 'LEGAL'],
  visibilities: ['HOUSEHOLD', 'OWNER_ONLY'],
  kinds: [
    { kind: 'WARRANTY', label: 'Warranty', description: 'A product or home warranty.', acceptsImages: true, readsWith: 'MODEL' },
    { kind: 'RECEIPT', label: 'Receipt or invoice', description: 'A purchase or service receipt.', acceptsImages: true, readsWith: 'MODEL' },
    { kind: 'INSURANCE_POLICY', label: 'Insurance policy', description: 'A declarations page or policy.', acceptsImages: true, readsWith: 'MODEL' },
    { kind: 'APPLIANCE_LABEL', label: 'Appliance label', description: 'A rating plate photo.', acceptsImages: true, readsWith: 'LOCAL_OCR' },
    { kind: 'INSPECTION_REPORT', label: 'Inspection report', description: 'A home inspection report.', acceptsImages: false, readsWith: 'MODEL' },
  ],
  reportTypes: ['GENERAL', 'ROOF', 'HVAC', 'SEWER', 'ELECTRICAL', 'FOUNDATION', 'PRE_PURCHASE', 'PRE_LISTING', 'ANNUAL', 'OTHER'],
  disclosures,
  safetyChecks: { engine: 'CLAMD', statement: 'Every file is checked for malware before it is kept.' },
};

const base = (over: Partial<AskIntakeView>): AskIntakeView => ({
  contractVersion: 'ask-intake-v1', generatedAt: '2026-12-29T10:00:00.000Z', propertyId: 'p1', recordId: 'r1', versionId: 'v1',
  title: 'warranty.pdf', visibility: 'HOUSEHOLD', state: 'UPLOADED', kind: null, choice: null, needsDetails: null, classification: null,
  candidates: [], missingRequired: [], missingRequiredFields: [], labelDraft: null, inspection: null, result: null,
  provenance: {
    original: {
      recordId: 'r1', versionId: 'v1', fileName: 'warranty.pdf', mimeType: 'application/pdf', sizeBytes: 204800,
      sha256: 'f'.repeat(64), uploadedAt: '2026-12-29T10:00:00.000Z', scanStatus: 'CLEAN', contentChecks: 'Checked for malware: clean.',
    },
    reader: { status: 'NOT_RECORDED', reason: 'Not read yet.' },
    pageAndRegion: { status: 'NOT_RECORDED', reason: 'Not read yet.' },
  },
  disclosures,
  ...over,
});

const candidate = (over: Partial<AskIntakeCandidate>): AskIntakeCandidate => ({
  id: 'c1', fieldKey: 'providerName', label: 'Provider', proposedValue: 'Acme Home Shield', reviewedValue: null, effectiveValue: 'Acme Home Shield',
  confidence: 0.92, required: true, reviewStatus: 'PENDING', citation: null, promoted: false,
  evidence: { status: 'AVAILABLE', value: { page: 1, box: null, excerpt: 'Acme Home Shield', basis: 'TEXT_MATCH', description: 'Page 1' } },
  ...over,
});

export const uploaded = base({});

const reviewCandidates = [
  candidate({}),
  candidate({ id: 'c2', fieldKey: 'expiryDate', label: 'Ends on', proposedValue: '2029-06-30', effectiveValue: '2029-06-30', confidence: 0.4, required: false }),
];

export const review = base({
  state: 'REVIEW', kind: 'WARRANTY', classification: { kind: 'WARRANTY', modelLabel: 'warranty', confidence: 0.88 },
  candidates: reviewCandidates,
  provenance: { ...uploaded.provenance, reader: { status: 'AVAILABLE', value: { kind: 'MODEL', name: 'Google Gemini' } }, pageAndRegion: { status: 'AVAILABLE', value: { located: 2, total: 2 } } },
});

export const reviewAccepted = base({ ...review, candidates: [candidate({ reviewStatus: 'CONFIRMED' }), reviewCandidates[1]] });

export const missingRequired = base({
  ...review, candidates: [reviewCandidates[1]], missingRequired: ['Provider'], missingRequiredFields: [{ fieldKey: 'providerName', label: 'Provider', hasRow: false }],
});

export const completed = base({ ...reviewAccepted, state: 'COMPLETED', result: { entityType: 'WARRANTY', entityId: 'w1' } });

export const discarded = base({ state: 'DISCARDED' });

export const needsChoice = base({
  choice: { reason: 'Cozy is not sure what this file is. Choose one.', options: [
    { kind: 'WARRANTY', label: 'Warranty', description: 'A product or home warranty.' },
    { kind: 'RECEIPT', label: 'Receipt or invoice', description: 'A purchase or service receipt.' },
  ] },
});

export const labelPhoto = base({
  title: 'label.jpg',
  provenance: { ...uploaded.provenance, original: { ...uploaded.provenance.original, fileName: 'label.jpg', mimeType: 'image/jpeg' } },
});

export const labelDraft = base({
  ...labelPhoto, state: 'REVIEW', kind: 'APPLIANCE_LABEL',
  labelDraft: {
    id: 'd1', status: 'DRAFT', itemId: null, roomId: null, name: null,
    rooms: [{ id: 'room-1', name: 'Garage' }],
    fields: [
      { key: 'brand', label: 'Brand', value: 'Rheem', confidence: 0.9 },
      { key: 'model', label: 'Model', value: 'XE50', confidence: 0.7 },
    ],
  },
});
