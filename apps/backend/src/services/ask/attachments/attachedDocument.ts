// BICC-3.2 (deterministic slice): answers a question about a PDF attached to this conversation by quoting the matching passages with their page. No model reads the file and
// nothing is inferred: the passages are exact slices of the file's own text layer, found by the words of the question (MM-006, MM-012). Scope, owner and liveness are checked
// before the file is read and again before the answer is delivered (MM-004); reading never creates a record, a fact or an action (MM-003). Scanned PDFs use bounded local OCR and
// are labelled as recognized text rather than exact source text.
import { prisma } from '../../../lib/prisma';
import { resolvePropertyAccess } from '../../propertyAccess.service';
import { candidatePropertyService } from '../buyer/candidateProperty.service';
import type { AskOperationResult } from '../askOperationRegistry';
import type { AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { canRetrieve, deleteAfter as deleteAfterFor, attachmentScopeKey, type AttachmentState } from './attachmentLifecycle';
import { s3AttachmentObjectStore, type AttachmentObjectStore } from './attachmentObjectStore.s3';
import { extractPdfPages, type PdfText } from './pdfText';
import { extractScannedPdfPages } from './scannedPdfOcr';
import { assessPassageSupport, findPassages, passagesFromPages } from './documentPassages';
import type { AttachedDocumentRequest } from '../support/attachedDocumentRequest';
import { askCancelledError } from '../support/answerGuards';
import { analyzeAuthorizedImage, configuredImageObservationProvider, type ImageObservationProvider } from './imageAnalyzer';

export const ATTACHED_DOCUMENT_REASON = 'ASK_ATTACHED_DOCUMENT';
export const ATTACHED_DOCUMENT_LIMITED_REASON = 'ASK_ATTACHED_DOCUMENT_LIMITED';
const READ_TIMEOUT_MS = 30_000;

export interface AttachedDocumentDeps {
  objects?: Pick<AttachmentObjectStore, 'getRaw'>;
  extract?: (bytes: Buffer) => Promise<PdfText>;
  ocrExtract?: (bytes: Buffer, signal?: AbortSignal) => Promise<PdfText>;
  reachableScopes?: (userId: string) => Promise<ReadonlySet<string>>;
  now?: () => Date;
  imageProvider?: ImageObservationProvider | null;
}

type Row = { id: string; userId: string; scopeKind: string; scopeId: string; state: string; originalFileName: string; detectedMimeType: string | null; analysisCompletedAt: Date | null; uploadedAt: Date; deleteAfter: Date };

const quote = (id: string, title: string, body: string, rows: Array<{ id: string; values: Record<string, string> }>, ocr = false): AskPresentationBlock[] => ([
  { type: 'SUMMARY', id: 'attached-document-summary', title, body, tone: 'DEFAULT', actions: [] },
  { type: 'TABLE', id, title: ocr ? 'OCR-recognized text from the scan' : 'Exact text from the file', columns: [{ key: 'where', label: 'Where' }, { key: 'text', label: ocr ? 'Recognized text' : 'Exact text' }], rows },
] as unknown as AskPresentationBlock[]);

const limited = (title: string, body: string): AskOperationResult => ({
  status: 'READY_WITH_LIMITATIONS', reasonCode: ATTACHED_DOCUMENT_LIMITED_REASON, captureRequests: [], clarification: null, confirmation: null, suggestions: [], suggestedNextActions: [],
  suggestedNextActionsGoverned: true, suppressSkillHandoff: true,
  blocks: [{ type: 'EMPTY_STATE', id: 'attached-document-empty', title, body, actions: [] }] as unknown as AskPresentationBlock[],
});

async function defaultReachableScopes(userId: string, rows: readonly Row[]): Promise<ReadonlySet<string>> {
  const reachable = new Set<string>();
  for (const row of rows) {
    if (row.scopeKind === 'PROPERTY') { if (await resolvePropertyAccess(userId, row.scopeId)) reachable.add(attachmentScopeKey('PROPERTY', row.scopeId)); }
    else if (await candidatePropertyService.get(userId, row.scopeId)) reachable.add(attachmentScopeKey('CANDIDATE', row.scopeId));
  }
  return reachable;
}

const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw askCancelledError();
};

/**
 * D21 / BICC-TRN-001: attachment reads observe the turn's stop signal at the
 * same boundary as other Ask reads. The underlying object-store/PDF library
 * may not support AbortSignal, so the race prevents any later result or state
 * transition from being consumed; the operation re-checks the signal before
 * every subsequent boundary as well.
 */
function withTimeout<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal);
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: () => void;
    const finish = (settle: () => void) => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      settle();
    };
    onAbort = () => finish(() => reject(askCancelledError()));
    timer = setTimeout(() => finish(() => reject(new Error('The file took too long to read.'))), READ_TIMEOUT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    work.then((value) => finish(() => resolve(value)), (error) => finish(() => reject(error)));
  });
}

export async function attachedDocumentResult(input: { userId: string; sessionId: string; request: AttachedDocumentRequest; signal?: AbortSignal }, deps: AttachedDocumentDeps = {}): Promise<AskOperationResult> {
  throwIfAborted(input.signal);
  const now = (deps.now ?? (() => new Date()))();
  if (input.request.kind === 'SUMMARY') {
    return limited('I can find passages, not summarize', 'I do not summarize files. I can search the file you attached and quote the exact passages that mention something, with their page. Try “What does the PDF say about hail?” or “Find the deductible in the document.”');
  }
  const rows = (await prisma.askChatAttachment.findMany({
    where: { userId: input.userId, sessionId: input.sessionId, state: { in: ['READY', 'ANALYZED'] }, deleteAfter: { gt: now } }, orderBy: { uploadedAt: 'desc' }, take: 5,
  })) as unknown as Row[];
  if (!rows.length) {
    const expired = await prisma.askChatAttachment.findFirst({
      where: { userId: input.userId, sessionId: input.sessionId, state: { in: ['EXPIRED', 'DELETED'] } },
      orderBy: { uploadedAt: 'desc' },
    }).catch(() => null);
    if (expired) {
      return limited(
        'That file is no longer available — re-upload or promote',
        `${expired.originalFileName} expired or was invalidated (${expired.endedReason ?? 'EXPIRED'}). Re-upload the file to ask about it again, or promote future files to Home Records to keep a canonical copy.`,
      );
    }
    return limited('No file in this conversation', 'There is no file attached to this conversation right now. Files are removed within a day. Use the photo and PDF button beside the message box to add one.');
  }
  const reachable = await (deps.reachableScopes ? deps.reachableScopes(input.userId) : defaultReachableScopes(input.userId, rows));
  const usable = rows.find((row) => canRetrieve({ userId: row.userId, scopeKind: row.scopeKind === 'CANDIDATE' ? 'CANDIDATE' : 'PROPERTY', scopeId: row.scopeId, state: row.state as AttachmentState }, { userId: input.userId, reachableScopes: reachable }));
  if (!usable) return limited('That file is no longer available', 'You no longer have access to the home this file was added to, so I cannot read it.');
  if (input.request.kind !== 'IMAGE_REVIEW' && usable.detectedMimeType !== 'application/pdf') {
    return limited('I can only read PDF text right now', `${usable.originalFileName} is a photo. Reading text in photos is not available yet, so I cannot answer from it. A PDF with selectable text works.`);
  }

  if (input.request.kind === 'IMAGE_REVIEW') {
    if (!usable.detectedMimeType?.startsWith('image/')) return limited('That attachment is not a photo', `${usable.originalFileName} is not an image. Ask me to find exact passages if it is a PDF with selectable text.`);
    const provider = deps.imageProvider === undefined ? configuredImageObservationProvider() : deps.imageProvider;
    if (!provider) return limited('Photo review is not configured', 'I cannot safely review this photo right now. The visual-analysis provider is not configured, so I did not guess from the image.');
    try {
      const bytes = await withTimeout((deps.objects ?? s3AttachmentObjectStore).getRaw({ userId: usable.userId, scopeKind: usable.scopeKind === 'CANDIDATE' ? 'CANDIDATE' : 'PROPERTY', scopeId: usable.scopeId }, usable.id), input.signal);
      const analyzed = await withTimeout(analyzeAuthorizedImage({ id: usable.id, version: usable.uploadedAt.toISOString(), mimeType: usable.detectedMimeType, bytes }, provider, input.signal), input.signal);
      const still = await prisma.askChatAttachment.findFirst({ where: { id: usable.id, userId: input.userId, state: { in: ['READY', 'ANALYZED'] }, deleteAfter: { gt: (deps.now ?? (() => new Date()))() } } });
      throwIfAborted(input.signal);
      if (!still) return limited('That photo is no longer available', 'The photo was removed while I was reviewing it, so I did not use the analysis.');
      if (!analyzed.blocks.length) return limited('I could not make a supported observation', 'The photo did not produce a visible observation that passed the closed confidence and provenance checks. Try a clearer, well-lit photo that shows the full area.');
      if (usable.state === 'READY') { const completed = (deps.now ?? (() => new Date()))(); await prisma.askChatAttachment.updateMany({ where: { id: usable.id, userId: input.userId, state: 'READY' }, data: { state: 'ANALYZED', analysisCompletedAt: completed, deleteAfter: deleteAfterFor({ state: 'ANALYZED', uploadedAt: usable.uploadedAt, analysisCompletedAt: completed }) } }); }
      return { status: analyzed.verification.escalate ? 'READY_WITH_LIMITATIONS' : 'ANSWERED', reasonCode: 'ASK_ATTACHED_IMAGE', blocks: analyzed.blocks, captureRequests: [], clarification: null, confirmation: null, suggestions: [], suggestedNextActions: [], suggestedNextActionsGoverned: true, suppressSkillHandoff: true };
    } catch (error) {
      if (error instanceof Error && error.name === 'AskExecutionCancelledError') throw error;
      return limited('I could not safely review that photo', 'The photo analysis failed or returned an invalid result. I did not use it or create any home record.');
    }
  }

  let pdf: PdfText;
  try {
    const bytes = await withTimeout((deps.objects ?? s3AttachmentObjectStore).getRaw({ userId: usable.userId, scopeKind: usable.scopeKind === 'CANDIDATE' ? 'CANDIDATE' : 'PROPERTY', scopeId: usable.scopeId }, usable.id), input.signal);
    throwIfAborted(input.signal);
    pdf = await withTimeout((deps.extract ?? extractPdfPages)(bytes), input.signal);
    if (!pdf.pages.length) pdf = await withTimeout((deps.ocrExtract ?? extractScannedPdfPages)(bytes, input.signal), input.signal);
    throwIfAborted(input.signal);
  } catch (error) {
    if (error instanceof Error && error.name === 'AskExecutionCancelledError') throw error;
    return limited('I could not read that file', `I could not read ${usable.originalFileName}. It may be damaged or password protected. Try adding it again.`);
  }
  if (!pdf.pages.length) return limited('This PDF has no text I can read', `${usable.originalFileName} produced no readable selectable or OCR text. Try a clearer scan or a PDF exported with a text layer.`);

  // MM-004: checked again before delivery. A file that was removed, expired or lost access while it was being read yields nothing.
  const still = (await prisma.askChatAttachment.findFirst({ where: { id: usable.id, userId: input.userId, state: { in: ['READY', 'ANALYZED'] }, deleteAfter: { gt: (deps.now ?? (() => new Date()))() } } })) as unknown as Row | null;
  throwIfAborted(input.signal);
  if (!still) return limited('That file is no longer available', 'The file was removed while I was reading it, so I did not use it.');

  // Reading marks it analysed (and starts the 24 hours after analysis); it creates no record, fact or action (MM-003).
  if (still.state === 'READY') {
    const completed = (deps.now ?? (() => new Date()))();
    await prisma.askChatAttachment.updateMany({ where: { id: still.id, userId: input.userId, state: 'READY' }, data: { state: 'ANALYZED', analysisCompletedAt: completed, deleteAfter: deleteAfterFor({ state: 'ANALYZED', uploadedAt: still.uploadedAt, analysisCompletedAt: completed }) } });
  }

  const { query, facets } = input.request as { query: string; facets?: string[] };
  const ocr = pdf.sourceKind === 'OCR';
  const passages = passagesFromPages(pdf.pages);
  // A two-part question is searched part by part, so one part's words never crowd out the other's passages; each passage is shown once, in page order.
  const matches = facets && facets.length > 1
    ? [...new Map(facets.flatMap((facet) => findPassages(passages, facet)).map((m) => [m.id, m] as const)).values()].sort((a, b) => a.page - b.page || a.index - b.index)
    : findPassages(passages, query);
  const support = assessPassageSupport(query, matches, pdf.truncated);
  const supportWarning = support.reasons.length
    ? ` Support may be ${support.incomplete ? 'incomplete' : 'limited'}${support.conflicting ? ' or conflicting' : ''}: ${support.reasons.join(' ')}`
    : ' I found no visible conflict among these excerpts, but lexical matching cannot establish that the document is complete or internally consistent.';
  const candidateScope = usable.scopeKind === 'CANDIDATE';
  const limits = `These are ${ocr ? 'statements recognized by local OCR from' : 'observed statements copied exactly from'} ${usable.originalFileName}; they are not an inferred defect, risk, diagnosis, recommendation, or seller obligation.${ocr ? ' OCR can misread characters, numbers, punctuation, and columns; verify every excerpt against the page image.' : ' I did not interpret them.'} Wording I did not match may also be in the file. Check anything important against the original and review inspection or disclosure decisions with the appropriate inspector, agent, attorney, or other transaction professional.${pdf.truncated ? ` Only the first ${pdf.pages.length} pages with text were read.` : ''}${supportWarning}`;
  if (!matches.length) {
    const result = limited(`Nothing about “${query.slice(0, 80)}” found`, `I did not find those words in ${usable.originalFileName}. The file may use different wording; try another word for it. ${limits}`);
    return result;
  }
  return {
    status: 'ANSWERED', reasonCode: ATTACHED_DOCUMENT_REASON, captureRequests: [], clarification: null, confirmation: null, suggestions: [], suggestedNextActions: [], suggestedNextActionsGoverned: true, suppressSkillHandoff: true,
    blocks: [
      ...quote('attached-document-passages', `${matches.length === 1 ? 'One passage' : `${matches.length} passages`} about “${query.slice(0, 80)}” in ${usable.originalFileName}`, ocr ? 'Each passage is locally recognized OCR text and names its page; verify it against the scan.' : 'Each passage is quoted exactly and names its page.',
        matches.map((m) => ({ id: m.id, values: { where: `Page ${m.page}, passage ${m.index}`, text: m.text } })), ocr),
      { type: 'EVIDENCE', id: 'attached-document-identity', title: 'Document copy used', items: [
        { label: usable.originalFileName, source: `Chat attachment ${usable.id} · immutable uploaded copy`, observedAt: usable.uploadedAt.toISOString() },
        ...(candidateScope ? [{ label: 'Candidate-home workspace', source: `Candidate ${usable.scopeId} · not a canonical owned-home record`, observedAt: usable.uploadedAt.toISOString() }] : []),
      ] },
      { type: 'LIMITATION', id: 'attached-document-limits', title: 'Observed text, not an inferred risk', body: limits, severity: 'INFO' },
    ] as unknown as AskPresentationBlock[],
  };
}
