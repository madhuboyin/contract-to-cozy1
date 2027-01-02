// A file on a buyer's form (Home Buyer second review, step 3, 2027-01-01): one optional document, already in Home Records or added there from the form, kept by the id the website's buyer pages
// store. The upload is the canonical Home Records one, so it is saved at once and the whole household can see it; the form says so. Ask attaches the file and reads nothing from it.
import { z } from 'zod';
import { logger } from '../../../lib/logger';
import { listProjectDocumentOptions, resolveProjectDocuments } from '../../projectDocuments.service';

export type BuyerFileOptions = Array<{ label: string; value: string }>;
interface BuyerFileKind { description: string; recordType: string; sensitivity: string; upload: string }
// The titles, types and sensitivities the website's buyer pages give the same files.
export const BUYER_FILES = {
  CONTRACT: { description: 'Signed purchase contract', recordType: 'CONTRACT', sensitivity: 'LEGAL', upload: 'Add the contract' },
  LOAN_ESTIMATE: { description: 'Loan Estimate', recordType: 'CLOSING_DOCUMENT', sensitivity: 'FINANCIAL', upload: 'Add the Loan Estimate' },
  CLOSING_DISCLOSURE: { description: 'Closing Disclosure', recordType: 'CLOSING_DOCUMENT', sensitivity: 'FINANCIAL', upload: 'Add the Closing Disclosure' },
  INSURANCE_QUOTE: { description: 'Home insurance quote', recordType: 'INSURANCE_POLICY', sensitivity: 'INSURANCE', upload: 'Add the quote' },
  INSURANCE_PROOF: { description: 'Proof of home insurance', recordType: 'INSURANCE_POLICY', sensitivity: 'INSURANCE', upload: 'Add the proof' },
  TITLE_REPORT: { description: 'Title commitment or preliminary title report', recordType: 'CLOSING_DOCUMENT', sensitivity: 'LEGAL', upload: 'Add the title report' },
  SURVEY: { description: 'Property survey', recordType: 'SURVEY', sensitivity: 'STANDARD', upload: 'Add the survey' },
  ASSOCIATION: { description: 'Association or HOA records', recordType: 'OTHER', sensitivity: 'STANDARD', upload: 'Add the HOA records' },
  WALKTHROUGH_PHOTO: { description: 'Final walkthrough photo', recordType: 'PHOTO', sensitivity: 'STANDARD', upload: 'Add a photo' },
  SIGNED_PAPERS: { description: 'Buyer-supplied signed closing record. ContractToCozy does not interpret its legal effect.', recordType: 'CLOSING_DOCUMENT', sensitivity: 'LEGAL', upload: 'Add the signed papers' },
} as const satisfies Record<string, BuyerFileKind>;
export type BuyerFileName = keyof typeof BUYER_FILES;

/** The answer's one file, as its id; nothing chosen is nothing to change. */
export const buyerFile = z.preprocess((v) => {
  const one = Array.isArray(v) ? (v.length > 1 ? v : v[0]) : v;
  return one === '' || one === null ? undefined : one;
}, z.string().uuid().optional());

/** What is already in Home Records. Without the list a file can still be added, so a failed read never blocks the form. */
export async function buyerFileOptions(propertyId: string): Promise<BuyerFileOptions> {
  try {
    return (await listProjectDocumentOptions(propertyId)).map((record) => ({ value: record.id, label: record.title }));
  } catch (error) {
    logger.warn({ err: error, propertyId }, '[ASK] Home Records could not be listed for a buyer form');
    return [];
  }
}

export function buyerFileField(name: BuyerFileName, label: string, options: BuyerFileOptions, has: string | boolean | null | undefined, key = 'file') {
  const kind = BUYER_FILES[name];
  return {
    key, label, required: false, helpText: has ? `${typeof has === 'string' ? `Now: ${has}. ` : 'One is already attached. '}Choosing another replaces it.` : 'Optional',
    inputSchema: {
      type: 'DOCUMENT_MULTI_SELECT' as const, options, maxItems: 1, allowUpload: true, uploadLabel: kind.upload, uploadTarget: 'HOME_RECORDS' as const,
      uploadRecord: { description: kind.description, recordType: kind.recordType, sensitivity: kind.sensitivity, notice: 'A file you add is saved to Home Records right away, where everyone in your household can see it.' },
    },
  };
}

/** The name of the chosen file, for the review. One that is gone, private or not yet checked for viruses is refused here and again when it is saved. */
export async function buyerFileTitle(propertyId: string, id: unknown): Promise<string | null> {
  if (typeof id !== 'string') return null;
  const { documents } = await resolveProjectDocuments(propertyId, [id]);
  if (!documents[0]) throw Object.assign(new Error('That file is no longer available. Choose another or leave it empty.'), { code: 'ASK_CAPTURE_VALIDATION_ERROR' });
  return documents[0].title;
}
