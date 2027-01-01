// Moved out of askOrchestrator.service.ts unchanged (decomposition, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { collectionDescriptor } from '../support/collectionDescriptor';
import { createHash, randomUUID } from 'node:crypto';
import { HouseholdRole } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { HOME_RECORD_ACTION_IDS, HOME_RECORD_MESSAGES } from '../support/homeRecordStateCommand';
import { RECORD_LINK_ACTION_ID, RECORD_LINK_LAUNCH_MESSAGE } from '../support/inventoryRecordLink';
import { type AskPresentationBlock, type CreateAskExecutionRequest } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { humanDate } from '../askFormatting';
import { ensurePropertyAccess, exactEntityMatch } from '../askHandlerSupport';
import { listPropertyDocuments, type PropertyDocument } from '../../propertyDocuments/propertyDocumentInventory.service';
import { visibleRecordWhere } from '../../homeRecordsAccess';
import { TRASH_RECOVERY_DAYS } from '../../homeRecords.service';
import { type AskViewState } from '../support/executionState';
import { loadAskViewState } from './maintenance.handler';
import { containsFilterContinuation } from '../askFollowUpContext';

export type DocumentPromotionCandidate = { id: string; kind: 'MATERIAL_EXTRACTION_REVIEW' | 'INSPECTION_REPORT' | 'INSURANCE_POLICY_FACT'; title: string; description: string; updatedAt: Date; parentId: string; candidateFields?: Record<string, unknown> };

/** The candidates awaiting review. Ask's answer lists the 25 newest of each source; the Record passes `limit: null` for every one. */
export async function pendingDocumentPromotionCandidates(propertyId: string, limit: number | null = 25): Promise<DocumentPromotionCandidate[]> {
  const take = limit ?? undefined;
  const [materialReviews, inspectionReports, policyFacts] = await Promise.all([
    prisma.materialExtractionReview.findMany({ where: { propertyId, status: 'NEEDS_REVIEW' }, orderBy: { updatedAt: 'desc' }, take, include: { materialSpec: { select: { id: true, label: true } } } }),
    prisma.inspectionReport.findMany({ where: { propertyId, status: 'REVIEW_PENDING' }, orderBy: { updatedAt: 'desc' }, take, select: { id: true, reportType: true, inspectionDate: true, totalFindings: true, updatedAt: true } }),
    prisma.insurancePolicyFact.findMany({ where: { confirmationStatus: 'PENDING', policyTerm: { propertyId } }, orderBy: { updatedAt: 'desc' }, take, include: { policyTerm: { include: { insurancePolicy: { select: { id: true, carrierName: true, homeownerProfileId: true } } } } } }),
  ]);
  return [
    ...materialReviews.map((review): DocumentPromotionCandidate => ({ id: review.id, kind: 'MATERIAL_EXTRACTION_REVIEW', title: `Material review: ${review.materialSpec.label}`, description: `${Object.keys(review.candidateFields as Record<string, unknown>).length} extracted fields awaiting review`, updatedAt: review.updatedAt, parentId: review.materialSpecId, candidateFields: review.candidateFields as Record<string, unknown> })),
    ...inspectionReports.map((report): DocumentPromotionCandidate => ({ id: report.id, kind: 'INSPECTION_REPORT', title: `${String(report.reportType).toLowerCase().replace(/_/g, ' ')} inspection report`, description: `${report.totalFindings} extracted findings · ${humanDate(report.inspectionDate) ?? 'date unavailable'}`, updatedAt: report.updatedAt, parentId: report.id })),
    ...policyFacts.map((fact): DocumentPromotionCandidate => {
      const value = fact.amountValue?.toString() ?? fact.textValue ?? (fact.booleanValue == null ? 'extracted value' : String(fact.booleanValue));
      return { id: fact.id, kind: 'INSURANCE_POLICY_FACT', title: `${fact.policyTerm.insurancePolicy.carrierName}: ${fact.factKey.toLowerCase().replace(/_/g, ' ')}`, description: `Candidate value: ${value}`, updatedAt: fact.updatedAt, parentId: fact.policyTerm.insurancePolicy.id, candidateFields: { homeownerProfileId: fact.policyTerm.insurancePolicy.homeownerProfileId, factKey: fact.factKey } };
    }),
  ].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

async function pendingDocumentPromotionSourceTotal(propertyId: string): Promise<number> {
  const totals = await Promise.all([
    prisma.materialExtractionReview.count({ where: { propertyId, status: 'NEEDS_REVIEW' } }),
    prisma.inspectionReport.count({ where: { propertyId, status: 'REVIEW_PENDING' } }),
    prisma.insurancePolicyFact.count({ where: { confirmationStatus: 'PENDING', policyTerm: { propertyId } } }),
  ]);
  return totals.reduce((sum, total) => sum + total, 0);
}

async function documentPromotionReviewResult(propertyId: string, canDecide = false): Promise<AskOperationResult> {
  const [candidates, sourceTotal] = await Promise.all([pendingDocumentPromotionCandidates(propertyId), pendingDocumentPromotionSourceTotal(propertyId)]);
  if (candidates.length === 0) return { status: 'ANSWERED', reasonCode: 'NO_DOCUMENT_PROMOTIONS_PENDING', blocks: [{ type: 'EMPTY_STATE', id: 'document-promotion-empty', title: 'Nothing from your documents needs review', body: 'No details read from your uploaded documents or inspection reports are waiting for you to confirm.', actions: [] }], suggestions: [] };
  const sections = [{ id: 'pending', title: 'Needs homeowner review', count: candidates.length, items: candidates.map((candidate) => ({
    id: candidate.id, title: candidate.title, description: candidate.description, meta: [`Source kind: ${candidate.kind.toLowerCase().replace(/_/g, ' ')}`], status: 'NEEDS_REVIEW', href: null,
    // A policy fact read from a declarations page can be confirmed or rejected from its own row (a contributor or owner; the confirmation card still follows, nothing is saved by the tap).
    ...(canDecide && candidate.kind === 'INSURANCE_POLICY_FACT' ? { entityType: 'INSURANCE_POLICY_FACT', actions: [
      { id: 'document-promotion-confirm', label: 'Confirm', message: `Confirm ${candidate.title}`, style: 'PRIMARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'DOCUMENT_PROMOTION_CONFIRM' as const },
      { id: 'document-promotion-reject', label: 'Reject', message: `Reject ${candidate.title}`, style: 'QUIET' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'DOCUMENT_PROMOTION_CONFIRM' as const },
    ] } : {}),
  })) }];
  return { status: 'ANSWERED', reasonCode: 'DOCUMENT_PROMOTIONS_PENDING', blocks: [{
    // The answer opens with the count, as every other list answer does; the answer checker rejects a result whose first block is a bare list.
    type: 'SUMMARY', id: 'document-promotions-summary', title: `${sourceTotal} ${sourceTotal === 1 ? 'item is' : 'items are'} waiting for your review`,
    body: 'These were read from your documents. Nothing here is added to your home record until you confirm it.', tone: 'DEFAULT', actions: [],
  }, { type: 'GROUPED_LIST', filters: [], id: 'document-promotions', title: 'Details from your documents to check', description: 'Nothing here is added to your home record until you confirm it.', sections, collection: collectionDescriptor({ sourceTotal, fetchedCount: candidates.length, sections, nextPageAvailable: false }), actions: [] }, { type: 'EVIDENCE', id: 'document-promotion-provenance', title: 'Where these come from', items: [{ label: 'Details read from your documents', source: 'Documents you uploaded', observedAt: new Date().toISOString() }] }], suggestions: [] };
}

async function documentPromotionConfirmResult(propertyId: string, message: string, launchContext?: CreateAskExecutionRequest['launchContext']): Promise<AskOperationResult> {
  const candidates = await pendingDocumentPromotionCandidates(propertyId);
  const selected = exactEntityMatch(candidates, message, launchContext);
  const decision = /\breject|discard\b/i.test(message) ? 'REJECT' : /\bconfirm|promote|apply\b/i.test(message) ? 'CONFIRM' : null;
  if (!selected || !decision) return { status: 'NEEDS_ENTITY', reasonCode: 'DOCUMENT_PROMOTION_TARGET_REQUIRED', blocks: [{ type: 'GROUPED_LIST', filters: [], id: 'document-promotion-targets', title: 'Choose an exact candidate and decision', description: 'Use the candidate id or exact title and say confirm or reject.', sections: [{ id: 'pending', title: 'Pending candidates', count: candidates.length, items: candidates.map((candidate) => ({ id: candidate.id, title: candidate.title, description: candidate.description, meta: [], status: 'NEEDS_REVIEW', href: null })) }], actions: [] }], suggestions: [] };
  if (selected.kind === 'INSPECTION_REPORT' && decision === 'REJECT') return { status: 'BLOCKED', reasonCode: 'INSPECTION_REPORT_REJECTION_REQUIRES_REVIEW_UI', blocks: [{ type: 'BOUNDARY', id: 'inspection-report-rejection-boundary', title: 'Review corrections in Inspection Hub', severity: 'INFO', body: 'Ask can confirm the reviewed report, but rejecting or correcting individual extracted findings requires the report review screen so the exact edits and evidence remain visible.', suggestions: [] }], suggestions: [] };
  const contextVersion = createHash('sha256').update(`${selected.kind}:${selected.id}:${selected.updatedAt.toISOString()}`).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  return { status: 'NEEDS_CONFIRMATION', reasonCode: 'DOCUMENT_PROMOTION_CONFIRMATION_REQUIRED', contextVersion, parameters: { documentPromotionKind: selected.kind, documentPromotionId: selected.id, documentPromotionParentId: selected.parentId, documentPromotionDecision: decision, documentPromotionCandidateFields: selected.candidateFields ?? null, documentPromotionContextVersion: contextVersion, ...(launchContext?.sourceExecutionId ? { sourceExecutionId: launchContext.sourceExecutionId } : {}), confirmationVersion: 1, confirmationExpiresAt: expiresAt.toISOString() }, blocks: [{ type: 'SUMMARY', id: 'document-promotion-confirm-review', title: decision === 'CONFIRM' ? 'Add these details to your home record?' : 'Leave these details out?', body: decision === 'CONFIRM' ? 'They are saved to your home record as shown.' : 'The document stays, but these details are not added to your home record.', tone: 'CAUTION', actions: [] }], confirmation: { confirmationId: `document-promotion-${selected.id}-1`, version: 1, title: `${decision === 'CONFIRM' ? 'Confirm' : 'Reject'} ${selected.title}?`, description: selected.description, fields: [{ label: 'Details', value: selected.title }, { label: 'Decision', value: decision.toLowerCase() }], editableFields: [], confirmLabel: decision === 'CONFIRM' ? 'Add to home record' : 'Leave out', consentText: 'I have checked these details.', expiresAt: expiresAt.toISOString() }, suggestions: [] };
}

// Ask Cozy Stage 3, Phase 7 (implementation plan §13; FRD §31 "documents" candidate). The document lookup reads the canonical property
// document inventory (Home Records authoritative, the legacy Document vault projected as transitional; see
// propertyDocuments/propertyDocumentInventory.service.ts) -- distinct from documentPromotionReviewResult/documentPromotionConfirmResult above,
// which only ever read pendingDocumentPromotionCandidates (a queue of pending extraction candidates).
const documentCount = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Documents D-1 (FRD v1.135), extended for the canonical inventory (FRD v1.136): the calm answer for the document lookup, as one counted
 * sentence, one supporting line and answer chips, from the recorded rows only (no model, no document contents). Each chip states a fact the
 * row's OWN store records: a Home Record can need review or be expiring; a transitional legacy document has a recorded verification status.
 * Nothing here says what a document means, whether it is complete, or whether anyone outside the record accepts it.
 */
export function documentsCalmCopy(input: {
  total: number; /** Every document here, when filters show fewer. */ of?: number; needsReview?: number; expired?: number; expiringSoon?: number; unverified?: number; verified?: number; rejected?: number;
  legacy?: number; newest: { name: string; addedOn: string | null } | null; truncatedKinds: number;
}): { headline: string; supportLine?: string; chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> } {
  const { total, newest, truncatedKinds } = input;
  const needsReview = input.needsReview ?? 0; const expired = input.expired ?? 0; const expiringSoon = input.expiringSoon ?? 0;
  const unverified = input.unverified ?? 0; const verified = input.verified ?? 0; const rejected = input.rejected ?? 0; const legacy = input.legacy ?? 0;
  const headline = total === 0 ? 'No documents on file.' : input.of && input.of !== total ? `Showing ${total} of ${documentCount(input.of, 'document', 'documents')}.` : `${documentCount(total, 'document', 'documents')} on file.`;
  const humanizeDocTitle = (raw: string): string => {
    const cleaned = raw.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : raw;
  };
  const notes = [
    newest ? `Most recent: ${humanizeDocTitle(newest.name)}${newest.addedOn ? `, added ${newest.addedOn}` : ''}.` : null,
    // Transitional: these live in the older Documents vault until their area moves to Home Records.
    legacy > 0 ? `${legacy} ${legacy === 1 ? 'is' : 'are'} still in the older Documents vault.` : null,
    truncatedKinds > 0 ? 'Showing the most recent of each type.' : null,
  ].filter((note): note is string => Boolean(note));
  const chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> = [
    ...(needsReview > 0 ? [{ label: `${needsReview} need review`, tone: 'CAUTION' as const }] : []),
    ...(expired > 0 ? [{ label: `${expired} expired`, tone: 'CAUTION' as const }] : []),
    ...(expiringSoon > 0 ? [{ label: `${expiringSoon} expiring soon`, tone: 'CAUTION' as const }] : []),
    ...(unverified > 0 ? [{ label: `${unverified} not yet verified`, tone: 'CAUTION' as const }] : []),
    ...(rejected > 0 ? [{ label: `${rejected} rejected`, tone: 'CAUTION' as const }] : []),
    ...(verified > 0 ? [{ label: `${verified} verified`, tone: 'DEFAULT' as const }] : []),
  ];
  return notes.length ? { headline, supportLine: notes.join(' '), chips } : { headline, chips };
}

// D-2 (FRD v1.153): filters as a governed viewState refinement, the same continuity model as Maintenance, Buyer Deadlines and Warranties. A
// declared chip is a fresh authoritative read over every recorded document; it keeps the result identity, increments the revision and
// replaces only the dimension it names. Two independent dimensions: a verification status and a type (kind, present-in-this-home only).
export type DocumentVerificationFilter = 'ALL' | 'VERIFIED' | 'UNVERIFIED' | 'PENDING' | 'REJECTED';
const VERIFICATION_FILTERS: ReadonlySet<string> = new Set(['ALL', 'VERIFIED', 'UNVERIFIED', 'PENDING', 'REJECTED']);
// Each declared chip message begins with a phrase askFollowUpContext's FILTER_CONTINUATION_PATTERN accepts (asserted in tests).
const CLEAR_MESSAGE = 'Now show all documents with no filters';
const CLEAR_PATTERN = /^\s*now show all documents with no filters\b/i;
const ALL_STATUS_PATTERN = /^\s*now show all documents\b/i;
const ALL_TYPES_PATTERN = /^\s*now show all document types\b/i;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A kind key from what this question names, matched only against kinds this home actually has (never guessed from a fixed list). */
function matchDocumentKind(message: string, presentKinds: ReadonlyArray<{ kind: string; label: string }>): string | null {
  for (const entry of presentKinds) {
    const singular = entry.label.toLowerCase().replace(/s$/, '');
    if (new RegExp(`\\b${escapeRegExp(singular)}s?\\b`, 'i').test(message)) return entry.kind;
  }
  return null;
}
function documentVerificationFocus(message: string): DocumentVerificationFilter {
  if (/\brejected\b/i.test(message)) return 'REJECTED';
  if (/\bpending\b/i.test(message)) return 'PENDING';
  if (/\bunverified\b/i.test(message)) return 'UNVERIFIED';
  if (/\bverified\b/i.test(message)) return 'VERIFIED';
  return 'ALL';
}

/** What a fresh (non-continuation) question asks about, from its own words. Nothing is remembered between questions (continuation is below). */
/**
 * Browser re-run 2026-12-15 (SU-57/58): a manual has no document type of its own (saved as "Other"), so "Which manuals are on file?" listed every document.
 * A question that names a reference document (manual, guide, …) is narrowed to documents whose own title or description says so, and to the one describing
 * word before it ("furnace manual") when any document carries it. Titles only: no file contents are read.
 */
const NAMED_DOC = /\b(?:([a-z0-9-]+)\s+)?(manuals?|guides?|booklets?|brochures?|instructions|spec sheets?|data ?sheets?)\b/i;
const NAME_QUALIFIER_STOP = new Set(['my', 'our', 'the', 'a', 'an', 'all', 'any', 'which', 'what', 'saved', 'current', 'latest', 'owner', "owner's", 'owners', 'user', 'of', 'these', 'those', 'this', 'that']);
export function namedDocumentFocus(message: string): { word: string; qualifier: string | null } | null {
  const match = NAMED_DOC.exec(message);
  if (!match) return null;
  const word = match[2].toLowerCase().replace(/s$/, '').replace(/ sheet$/, ' sheet').replace(/instruction$/, 'instruction');
  // "Do I have a manual for my furnace?" names the item after the document word (browser run 2026-12-16).
  const after = /\b(?:manuals?|guides?|booklets?|brochures?|instructions|spec sheets?|data ?sheets?)\s+(?:for|of|on)\s+(?:my|our|the|this)\s+([a-z0-9-]+)/i.exec(message)?.[1]?.toLowerCase() ?? null;
  const before = match[1] && !NAME_QUALIFIER_STOP.has(match[1].toLowerCase()) ? match[1].toLowerCase() : null;
  const qualifier = before ?? (after && !NAME_QUALIFIER_STOP.has(after) ? after : null);
  return { word, qualifier };
}
// File-name titles ("manual_furnace_carrier_59mn7") join words with _ - . ; "_" is a word character, so \b never fired and "furnace manual" matched nothing (SU-57 re-run).
const mentions = (document: PropertyDocument, word: string): boolean => new RegExp(`\\b${word.replace(/[^a-z0-9 ]/g, '')}`, 'i').test(`${document.title} ${document.description ?? ''}`.replace(/[_.-]+/g, ' '));
// FRD 1.649: "Show documents named “carrier 59mn7”" looks a document up by its title, description or file name. The app sends it when its own list holds only
// part of the documents; it works typed on either client. File contents are not read.
const DOCUMENT_NAME_SEARCH = /\b(?:documents?|files?|records?)\s+(?:named|called|titled)\s+["“”']?(.+?)["“”']?\s*[?.!]*$/i;
export function documentNameSearch(message: string): string | null {
  // "The previous version of the document named …" is a version question, answered as one.
  if (DOCUMENT_VERSION_QUESTION.test(message)) return null;
  const quoted = /[“"]([^“”"]+)["”]/.exec(message)?.[1];
  const raw = DOCUMENT_NAME_SEARCH.exec(message.trim())?.[1];
  const term = raw && (quoted ?? raw.replace(/["“”]/g, '').replace(/\s+(?:on file|saved|for (?:my|this) (?:home|house|property)|in my (?:home )?(?:records|documents))$/i, '')).trim().slice(0, 80);
  return term && /[\p{L}\p{N}]/u.test(term) ? term : null;
}
const searchable = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_.-]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Every word of the term must appear; "_", "-" and "." count as spaces, so a file name is found however it is typed. */
export function documentsMatchingName(documents: readonly PropertyDocument[], term: string): PropertyDocument[] {
  const words = searchable(term).split(' ').filter(Boolean);
  return documents.filter((document) => { const text = searchable([document.title, document.description, document.fileName].filter(Boolean).join(' ')); return words.every((word) => text.includes(word)); });
}
/** The file's name when the title does not already say it. */
const ownFileName = (document: PropertyDocument): string | null => {
  const bare = (text: string) => searchable(text.trim().replace(/\.[a-z0-9]{2,5}$/i, ''));
  return document.fileName?.trim() && bare(document.fileName) !== bare(document.title) ? document.fileName.trim().slice(0, 300) : null;
};
/** Each date says what it is (FRD 1.649). */
const expiryFact = (document: PropertyDocument): string | null => {
  const day = humanDate(document.expiresOn);
  if (document.expiry === 'EXPIRED') return day ? `Expired ${day}` : 'expired';
  if (document.expiry === 'EXPIRING_SOON') return day ? `Expires soon, ${day}` : 'expiring soon';
  return document.expiry && day ? `Expires ${day}` : null;
};
/** How many documents of one type are sent: the contract's limit for a section. Both clients show a few and reveal the rest. */
const DOCUMENTS_PER_TYPE = 100;
export function documentsNamed(documents: readonly PropertyDocument[], focus: { word: string; qualifier: string | null }): PropertyDocument[] {
  const named = documents.filter((document) => mentions(document, focus.word));
  const qualified = focus.qualifier ? named.filter((document) => mentions(document, focus.qualifier as string)) : [];
  return qualified.length ? qualified : named;
}
// Browser run 2026-12-28 (SU-76): "Show the previous version of my furnace manual" asks for an earlier version by name.
export const DOCUMENT_EARLIER_VERSION_QUESTION = /\b(?:previous|prior|older|earlier|old|last)\s+(?:versions?|copy|copies)\b|\bversion history\b/i;
export const DOCUMENT_VERSION_QUESTION = /\b(?:previous|prior|older|earlier|old|last)\s+(?:versions?|copy|copies)\b|\bversion history\b|\b(?:which|what)\b.{0,20}\bversions?\b|\bversions?\b.{0,40}\b(?:current|latest|newest)\b|\b(?:is|are)\b.{0,30}\b(?:current|latest|newest) (?:version|copy)\b/i;

export async function documentVersionResult(documents: readonly PropertyDocument[], focus: { word: string; qualifier: string | null }, wantsEarlier = false): Promise<AskOperationResult> {
  const label = [focus.qualifier, focus.word].filter(Boolean).join(' ');
  const records = documents.filter((document) => document.source === 'HOME_RECORD');
  if (!records.length && documents.length) {
    // A matching document kept outside Home Records has no version history; that is said instead of offering a similarly named file.
    const titles = documents.slice(0, 3).map((document) => `“${document.title.replace(/_+/g, ' ').trim()}”`).join(', ');
    return { status: 'READY_WITH_LIMITATIONS', reasonCode: 'DOCUMENT_VERSION_HISTORY_UNSUPPORTED', suggestions: [], blocks: [{
      type: 'SUMMARY', id: 'document-version-unsupported', title: `Version history isn’t kept for your ${label}`,
      body: `${titles} ${documents.length === 1 ? 'is' : 'are'} stored as a single file without earlier versions, so there is ${wantsEarlier ? 'no previous version to show' : 'only the one copy'}. Adding a new copy to your Home Records keeps the older one as an earlier version.`, tone: 'DEFAULT', actions: [],
    }, DOCUMENT_LOOKUP_BOUNDARY] };
  }
  if (!records.length) {
    return { status: 'ANSWERED', reasonCode: 'DOCUMENT_MATCH_NOT_FOUND', suggestions: [], blocks: [{
      type: 'SUMMARY', id: 'document-version-none', title: `No ${label} is recorded`, body: `None of this home's documents is titled as a ${label}, so there is no version to compare. Add it to your Home Records to keep its versions.`, tone: 'DEFAULT', actions: [],
    }, DOCUMENT_LOOKUP_BOUNDARY] };
  }
  const rows = await prisma.propertyRecord.findMany({
    where: { id: { in: records.map((record) => record.id) } },
    select: { id: true, title: true, currentVersionId: true, versions: { select: { id: true, versionNumber: true, originalFileName: true, createdAt: true }, orderBy: { versionNumber: 'desc' } } },
  });
  const byId = new Map(rows.map((row) => [row.id, row] as const));
  const items = records.flatMap((record) => {
    const row = byId.get(record.id);
    if (!row) return [];
    const current = row.versions.find((version) => version.id === row.currentVersionId) ?? row.versions[0];
    const earlier = row.versions.filter((version) => version.id !== current?.id);
    return [{
      id: record.id, title: record.title, entityType: 'PROPERTY_RECORD', href: null, actions: [],
      description: current ? `Current: version ${current.versionNumber} (${current.originalFileName}), added ${humanDate(current.createdAt)}.` : 'No file version is recorded.',
      meta: earlier.length ? earlier.map((version) => `version ${version.versionNumber} from ${humanDate(version.createdAt)} kept as an earlier version`) : ['only version on file'],
    }];
  });
  const single = items.length === 1 ? rows.find((row) => row.id === items[0].id) : null;
  const singleCurrent = single ? single.versions.find((version) => version.id === single.currentVersionId) ?? single.versions[0] : null;
  // An earlier version asked for by name is that record's version just before the current one, or a plain "there is none" — never a similarly named file.
  if (wantsEarlier && single && singleCurrent) {
    const readableTitle = single.title.replace(/_+/g, ' ').trim();
    // File names are shown with spaces here too: "manual_furnace_carrier_59mn7.pdf" in Ask's own sentence reads as an internal code to the answer check, which
    // blocked the whole answer (prod re-run 2026-12-28, SU-76).
    const fileName = (version: { originalFileName: string }) => version.originalFileName.replace(/_+/g, ' ').trim();
    const previous = single.versions.filter((version) => version.versionNumber < singleCurrent.versionNumber).sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null;
    return {
      status: 'ANSWERED', reasonCode: previous ? 'DOCUMENT_PREVIOUS_VERSION_ANSWERED' : 'DOCUMENT_NO_EARLIER_VERSION', suggestions: [],
      blocks: [{
        type: 'SUMMARY', id: 'document-lookup-summary',
        title: previous ? `The previous version of “${readableTitle}” is version ${previous.versionNumber}` : `“${readableTitle}” has no earlier version`,
        body: previous
          ? `Version ${previous.versionNumber} (${fileName(previous)}) was added ${humanDate(previous.createdAt)} and replaced by version ${singleCurrent.versionNumber} (${fileName(singleCurrent)}) on ${humanDate(singleCurrent.createdAt)}. Earlier versions are kept, never overwritten.`
          : `Version ${singleCurrent.versionNumber} (${fileName(singleCurrent)}), added ${humanDate(singleCurrent.createdAt)}, is the only version on file, so there is no previous one to show.`,
        tone: 'DEFAULT', actions: [],
      }, DOCUMENT_LOOKUP_BOUNDARY] as AskPresentationBlock[],
    };
  }
  return {
    status: 'ANSWERED', reasonCode: 'DOCUMENT_VERSION_ANSWERED', suggestions: [],
    blocks: [{
      type: 'SUMMARY', id: 'document-lookup-summary',
      // A file-name title ("manual_furnace_carrier_59mn7") in Ask's own heading reads as an internal code to the answer check, which blocked the whole answer
      // (prod re-run 2026-12-15); the heading shows it with spaces. The list below keeps the record's own title.
      title: single && singleCurrent ? `Version ${singleCurrent.versionNumber} of “${single.title.replace(/_+/g, ' ').trim()}” is current` : `${items.length} documents are titled as a ${label}`,
      body: single && singleCurrent
        ? `${single.versions.length > 1 ? `It replaced ${single.versions.length - 1 === 1 ? 'one earlier version, which is still kept' : `${single.versions.length - 1} earlier versions, which are still kept`}.` : 'It is the only version on file.'} Ask uses the current version unless you name an earlier one.`
        : 'Each one\'s current version is listed below; earlier versions are kept, never overwritten.',
      tone: 'DEFAULT', actions: [],
    }, {
      type: 'GROUPED_LIST', id: 'document-lookup-groups', title: 'Versions on file', description: 'The current version of each matching document, and the earlier versions it replaced.',
      sections: [{ id: 'document-versions', title: label.charAt(0).toUpperCase() + label.slice(1), count: items.length, items }], actions: [],
    }, DOCUMENT_LOOKUP_BOUNDARY] as AskPresentationBlock[],
  };
}

export function documentFocus(message: string, presentKinds: ReadonlyArray<{ kind: string; label: string }>): { verification: DocumentVerificationFilter; kind: string | null } {
  return { verification: documentVerificationFocus(message), kind: matchDocumentKind(message, presentKinds) };
}

/** A declared chip or a typed filter phrase that continues the prior document-lookup result; an ordinary question is answered on its own. */
export function resolveDocumentRefinement(
  message: string, prior: AskViewState | null | undefined, presentKinds: ReadonlyArray<{ kind: string; label: string }>,
): { verification: DocumentVerificationFilter; kind: string | null } | null {
  if (!prior || !VERIFICATION_FILTERS.has(prior.statusFilter)) return null;
  if (!containsFilterContinuation(message)) return null;
  const priorKind = prior.domainScopePhrase && presentKinds.some((entry) => entry.kind === prior.domainScopePhrase) ? prior.domainScopePhrase : null;
  if (CLEAR_PATTERN.test(message)) return { verification: 'ALL', kind: null };
  const allTypes = ALL_TYPES_PATTERN.test(message);
  const verification: DocumentVerificationFilter | null = /\brejected\b/i.test(message) ? 'REJECTED'
    : /\bpending\b/i.test(message) ? 'PENDING'
      : /\bunverified\b/i.test(message) ? 'UNVERIFIED'
        : /\bverified\b/i.test(message) ? 'VERIFIED'
          : ALL_STATUS_PATTERN.test(message) ? 'ALL' : null;
  const kind = allTypes ? null : matchDocumentKind(message, presentKinds);
  if (!verification && !kind && !allTypes) return null;
  return { verification: verification ?? prior.statusFilter as DocumentVerificationFilter, kind: allTypes ? null : kind ?? priorKind };
}

// FRD v1.463: which set of Home Records the list shows. Current is the default (every active record); the others narrow it to what needs review or
// is expiring, or switch to the archived or trashed records. A view is a declared chip like the filters above and rides in the view state's
// otherwise unused dateScopePhrase, so it continues across refinements and is cleared by "Clear filters".
export type DocumentView = 'CURRENT' | 'NEEDS_REVIEW' | 'EXPIRING' | 'ARCHIVED' | 'TRASHED';
export const DOCUMENT_VIEW_MESSAGES: Readonly<Record<DocumentView, string>> = {
  CURRENT: 'Now show current documents',
  NEEDS_REVIEW: 'Only show documents that need review',
  EXPIRING: 'Only show documents that are expired or expiring',
  ARCHIVED: 'Only show archived documents',
  TRASHED: 'Only show documents in the trash',
};
const DOCUMENT_VIEWS: ReadonlySet<string> = new Set(Object.keys(DOCUMENT_VIEW_MESSAGES));
/** The view a declared chip message names, exactly as the chip sends it; typed wording never switches the view. */
export function documentViewFromMessage(message: string): DocumentView | null {
  const text = message.trim().replace(/\.$/, '').toLowerCase();
  return (Object.entries(DOCUMENT_VIEW_MESSAGES) as Array<[DocumentView, string]>).find(([, value]) => value.toLowerCase() === text)?.[0] ?? null;
}
const documentViewFromState = (prior: AskViewState | null | undefined): DocumentView =>
  prior && prior.dateScopePhrase && DOCUMENT_VIEWS.has(prior.dateScopePhrase) ? prior.dateScopePhrase as DocumentView : 'CURRENT';

export function buildDocumentViewState(prior: AskViewState | null | undefined, verification: DocumentVerificationFilter, kind: string | null, view: DocumentView = 'CURRENT'): AskViewState {
  return {
    resultId: prior?.resultId ?? randomUUID(),
    // Documents reuse the generic fields: the kind key rides in domainScopePhrase, the verification filter in statusFilter, the view in dateScopePhrase.
    domainScopePhrase: kind, dateScopePhrase: view === 'CURRENT' ? null : view, statusFilter: verification, selectedTaskId: null, revision: (prior?.revision ?? 0) + 1,
  };
}

/** The declared chips: type chips only for kinds this home actually has, and a way back once a filter is applied. */
export function documentFilterChips(
  verification: DocumentVerificationFilter, kind: string | null, present: { kinds: ReadonlyArray<{ kind: string; label: string }>; pending: boolean; rejected: boolean },
  views?: { view: DocumentView; needsReview: boolean; expiring: boolean; archived: number; trashed: number; canSeeTrash: boolean },
) {
  // A view chip is offered only when the view has something (or is the one shown), so none leads to a dead end; the trash is for a contributor or owner.
  const viewChips = views ? [
    ...(views.view !== 'CURRENT' ? [{ id: 'view-current', label: 'Current', message: DOCUMENT_VIEW_MESSAGES.CURRENT, active: false }] : []),
    ...(views.needsReview || views.view === 'NEEDS_REVIEW' ? [{ id: 'view-needs-review', label: 'Needs review', message: DOCUMENT_VIEW_MESSAGES.NEEDS_REVIEW, active: views.view === 'NEEDS_REVIEW' }] : []),
    ...(views.expiring || views.view === 'EXPIRING' ? [{ id: 'view-expiring', label: 'Expired or expiring', message: DOCUMENT_VIEW_MESSAGES.EXPIRING, active: views.view === 'EXPIRING' }] : []),
    ...(views.archived > 0 || views.view === 'ARCHIVED' ? [{ id: 'view-archived', label: 'Archived', message: DOCUMENT_VIEW_MESSAGES.ARCHIVED, active: views.view === 'ARCHIVED' }] : []),
    ...(views.canSeeTrash && (views.trashed > 0 || views.view === 'TRASHED') ? [{ id: 'view-trash', label: 'Trash', message: DOCUMENT_VIEW_MESSAGES.TRASHED, active: views.view === 'TRASHED' }] : []),
  ] : [];
  return [
    { id: 'status-all', label: 'All', message: 'Now show all documents', active: verification === 'ALL' },
    { id: 'status-verified', label: 'Verified', message: 'Only show verified documents', active: verification === 'VERIFIED' },
    { id: 'status-unverified', label: 'Unverified', message: 'Only show unverified documents', active: verification === 'UNVERIFIED' },
    ...(present.pending || verification === 'PENDING' ? [{ id: 'status-pending', label: 'Pending', message: 'Only show documents pending verification', active: verification === 'PENDING' }] : []),
    ...(present.rejected || verification === 'REJECTED' ? [{ id: 'status-rejected', label: 'Rejected', message: 'Only show rejected documents', active: verification === 'REJECTED' }] : []),
    ...(present.kinds.length > 1 || kind ? [
      { id: 'type-all', label: 'All types', message: 'Now show all document types', active: kind === null },
      ...present.kinds.map((entry) => ({ id: `type-${entry.kind.toLowerCase()}`, label: entry.label, message: `Only show ${entry.label}`, active: kind === entry.kind })),
    ] : []),
    ...viewChips,
    ...(verification !== 'ALL' || kind || (views && views.view !== 'CURRENT') ? [{ id: 'clear-all', label: 'Clear filters', message: CLEAR_MESSAGE, active: false }] : []),
  ];
}

/** The prior view only when the source execution really was a document lookup (another domain's view state must never be continued). */
async function loadDocumentViewState(sourceExecutionId: string | null | undefined, userId: string): Promise<AskViewState | null> {
  if (!sourceExecutionId) return null;
  const source = await prisma.askExecution.findFirst({ where: { id: sourceExecutionId, userId }, select: { operationId: true } });
  return source?.operationId === 'DOCUMENT_LOOKUP' ? loadAskViewState(sourceExecutionId, userId) : null;
}

const DOCUMENT_LOOKUP_BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'document-lookup-boundary', title: 'Recorded information only',
  body: 'This shows what is recorded about each document in your Home Record: its type, when it was added and its review or verification status. Ask has not read or interpreted the documents themselves.',
  severity: 'INFO', suggestions: [],
};

// Kinds are shown in one vocabulary whichever store holds the document; a legacy row keeps its own facts and is marked as transitional.
async function documentLookupResult(userId: string, propertyId: string, message: string, priorViewState?: AskViewState | null): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  // Home Records is the canonical page for documents; the legacy vault is reachable only for the rows still in it.
  // The transitional legacy branch is requested by name: it is removed once no domain still needs it.
  const inventory = await listPropertyDocuments({ propertyId, role: access.role, includeLegacy: true });
  const documents = inventory.items;
  // The views (FRD v1.463): archived and trashed records are listed on request only, and the trash is for a contributor or owner.
  const canSeeTrash = access.role !== HouseholdRole.VIEWER;
  const continuing = Boolean(priorViewState && VERIFICATION_FILTERS.has(priorViewState.statusFilter) && containsFilterContinuation(message));
  const chipView = continuing ? documentViewFromMessage(message) : null;
  const requestedView: DocumentView = continuing ? (CLEAR_PATTERN.test(message) ? 'CURRENT' : chipView ?? documentViewFromState(priorViewState)) : 'CURRENT';
  const view: DocumentView = requestedView === 'TRASHED' && !canSeeTrash ? 'CURRENT' : requestedView;
  const [archivedCount, trashedCount] = await Promise.all([
    prisma.propertyRecord.count({ where: { propertyId, lifecycleStatus: 'ARCHIVED', ...visibleRecordWhere(access.role) } }),
    canSeeTrash ? prisma.propertyRecord.count({ where: { propertyId, lifecycleStatus: 'TRASHED', ...visibleRecordWhere(access.role) } }) : Promise.resolve(0),
  ]);
  const viewDocuments = view === 'ARCHIVED' || view === 'TRASHED' ? (await listPropertyDocuments({ propertyId, role: access.role, lifecycle: view })).items : documents;
  const scope = viewDocuments.filter((document) => view === 'NEEDS_REVIEW' ? document.needsReview === true
    : view === 'EXPIRING' ? document.expiry === 'EXPIRED' || document.expiry === 'EXPIRING_SOON' : true);

  if (documents.length === 0 && view === 'CURRENT') {
    return {
      status: 'ANSWERED',
      reasonCode: 'NO_DOCUMENTS_ON_FILE',
      blocks: [{
        type: 'EMPTY_STATE', id: 'document-lookup-empty', title: 'No documents yet',
        body: 'Add warranties, receipts, policies, inspection reports, or photos to your Home Records. Cozy won\'t read a file until you choose to.',
        actions: [{ id: 'document-add-first', label: 'Add your first document', interactionType: 'OPEN_FILE_INTAKE', style: 'PRIMARY' }],
      }, DOCUMENT_LOOKUP_BOUNDARY],
      suggestions: [],
    };
  }

  // D-2: the chips reflect every recorded document (never the filtered subset), so a filter can always be widened or cleared.
  const presentKinds = [...new Map(scope.map((document) => [document.kind, document.kindLabel] as const)).entries()]
    .map(([kind, label]) => ({ kind, label }))
    .sort((left, right) => left.label.localeCompare(right.label));
  // Switching view starts that view clean: a status or type filter from the view before could otherwise hide everything in the new one.
  const nameSearch = continuing ? null : documentNameSearch(message);
  const refinement = chipView && continuing ? { verification: 'ALL' as DocumentVerificationFilter, kind: null as string | null } : resolveDocumentRefinement(message, priorViewState, presentKinds);
  // The words of a name are not filters: "named “verified roof warranty”" looks for that name.
  const focus = refinement ?? (nameSearch ? { verification: 'ALL' as DocumentVerificationFilter, kind: null as string | null } : documentFocus(message, presentKinds));
  const verificationFilter = focus.verification;
  const kindFilter = focus.kind;
  const isFiltered = verificationFilter !== 'ALL' || kindFilter !== null || Boolean(!continuing && (nameSearch || namedDocumentFocus(message)));
  const namedFocus = !continuing && !nameSearch ? namedDocumentFocus(message) : null;
  if (namedFocus && view === 'CURRENT' && DOCUMENT_VERSION_QUESTION.test(message)) {
    const versionDocs = documentsNamed(scope, namedFocus);
    // When no document carries the describing word, the list is every manual: the heading must not call them "furnace manuals".
    const describedFocus = namedFocus.qualifier && !versionDocs.some((document) => mentions(document, namedFocus.qualifier as string)) ? { ...namedFocus, qualifier: null } : namedFocus;
    return documentVersionResult(versionDocs, describedFocus, DOCUMENT_EARLIER_VERSION_QUESTION.test(message));
  }
  // Adding another file is always here, not only while there are none.
  const addActions = access.role === HouseholdRole.VIEWER || view !== 'CURRENT' ? [] : [{ id: 'document-add', label: 'Add a document', interactionType: 'OPEN_FILE_INTAKE' as const, style: 'SECONDARY' as const }];
  const named = nameSearch ? documentsMatchingName(scope, nameSearch) : namedFocus ? documentsNamed(scope, namedFocus) : scope;
  const matched = named.filter((document) => (!kindFilter || document.kind === kindFilter) && (verificationFilter === 'ALL' || (document.verification ?? 'UNVERIFIED') === verificationFilter));
  const present = { kinds: presentKinds, pending: scope.some((document) => document.verification === 'PENDING'), rejected: scope.some((document) => document.verification === 'REJECTED') };
  const viewState = buildDocumentViewState(priorViewState, verificationFilter, kindFilter, view);
  const chips = documentFilterChips(verificationFilter, kindFilter, present, {
    view, needsReview: documents.some((document) => document.needsReview === true), expiring: documents.some((document) => document.expiry === 'EXPIRED' || document.expiry === 'EXPIRING_SOON'),
    archived: archivedCount, trashed: trashedCount, canSeeTrash,
  });

  if (matched.length === 0 && (refinement || view !== 'CURRENT')) {
    // A filter that matches nothing still continues the result and keeps every chip, so it can be widened or cleared. An empty view says so.
    const emptyView = !isFiltered && view !== 'CURRENT';
    const emptyCopy: Record<DocumentView, [string, string]> = {
      CURRENT: ['No documents on file.', 'Nothing is recorded as current.'], NEEDS_REVIEW: ['Nothing needs review.', 'No document has extracted facts waiting for you.'],
      EXPIRING: ['Nothing is expired or expiring soon.', 'No document has an in-effect period that is ending or over.'], ARCHIVED: ['No archived documents.', 'Documents you archive are kept here, out of your current list.'],
      TRASHED: ['The trash is empty.', 'A document moved to the trash can be restored here for 30 days.'],
    };
    return {
      status: 'ANSWERED', reasonCode: emptyView ? 'DOCUMENT_VIEW_EMPTY' : 'DOCUMENT_FILTER_NO_MATCH', parameters: { viewState },
      blocks: [{
        type: 'SUMMARY', id: 'document-lookup-summary', title: emptyView ? emptyCopy[view][0] : 'No recorded documents match these filters', headline: emptyView ? emptyCopy[view][0] : 'No documents match these filters.',
        supportLine: emptyView ? emptyCopy[view][1] : `This ${view === 'CURRENT' ? 'home' : 'view'} has ${scope.length} recorded ${scope.length === 1 ? 'document' : 'documents'}. Widen or clear a filter to see them.`,
        body: emptyView ? emptyCopy[view][1] : `This ${view === 'CURRENT' ? 'home' : 'view'} has ${scope.length} recorded ${scope.length === 1 ? 'document' : 'documents'}, but none match the selected filters.`, tone: 'DEFAULT',
        actions: [],
      }, {
        type: 'GROUPED_LIST', filters: chips, id: 'document-lookup-groups', title: 'Documents by type',
        sections: [{ id: 'documents', title: 'Documents', count: 0, items: [] }],
        actions: [],
      }, DOCUMENT_LOOKUP_BOUNDARY],
      suggestions: [],
    };
  }

  // The term is shown with spaces: an underscored file name in Ask's own sentence reads as an internal code to the answer check.
  const searchedFor = nameSearch?.replace(/_+/g, ' ').trim();
  if (matched.length === 0 && nameSearch) {
    return {
      status: 'ANSWERED', reasonCode: 'DOCUMENT_MATCH_NOT_FOUND',
      blocks: [{
        type: 'SUMMARY', id: 'document-lookup-no-match', title: `No document is named “${searchedFor}”`,
        body: `None of this home's ${documents.length} recorded ${documents.length === 1 ? 'document has' : 'documents has'} those words in its title, description or file name.`, tone: 'DEFAULT', actions: addActions,
      }, DOCUMENT_LOOKUP_BOUNDARY],
      suggestions: [],
    };
  }

  if (matched.length === 0) {
    return {
      status: 'ANSWERED', reasonCode: 'DOCUMENT_MATCH_NOT_FOUND',
      blocks: [{
        type: 'SUMMARY', id: 'document-lookup-no-match', title: namedFocus ? `No ${[namedFocus.qualifier, namedFocus.word].filter(Boolean).join(' ')} is recorded` : 'No recorded document matches this request',
        body: namedFocus ? `None of this home's ${documents.length} recorded ${documents.length === 1 ? 'document' : 'documents'} is titled as a ${[namedFocus.qualifier, namedFocus.word].filter(Boolean).join(' ')}.` : `This home has ${documents.length} recorded ${documents.length === 1 ? 'document' : 'documents'}, but none match this request.`,
        tone: 'DEFAULT', actions: addActions,
      }, DOCUMENT_LOOKUP_BOUNDARY],
      suggestions: [],
    };
  }

  const grouped = new Map<string, { label: string; docs: PropertyDocument[] }>();
  for (const document of matched) {
    const existing = grouped.get(document.kind) ?? { label: document.kindLabel, docs: [] };
    existing.docs.push(document);
    grouped.set(document.kind, existing);
  }
  const count = (predicate: (document: PropertyDocument) => boolean) => matched.filter(predicate).length;
  const unverifiedCount = count((document) => document.verification === 'UNVERIFIED' || document.verification === 'PENDING');
  const needsReviewCount = count((document) => document.needsReview === true);
  const matchWord = matched.length === 1 ? 'matches' : 'match';
  const viewTitleSuffix: Record<DocumentView, string> = { CURRENT: 'on file', NEEDS_REVIEW: 'need review', EXPIRING: 'expired or expiring soon', ARCHIVED: 'archived', TRASHED: 'in the trash' };
  // What each view says, from the recorded rows only. The trash states its recovery window and that a legal hold keeps a record; nothing says what a document means.
  const viewCopy = (current: Exclude<DocumentView, 'CURRENT'>, total: number): { headline: string; supportLine: string; chips: Array<{ label: string; tone: 'DEFAULT' | 'CAUTION' | 'CRITICAL' }> } => {
    const noun = `${total} ${total === 1 ? 'document' : 'documents'}`;
    const copy: Record<typeof current, [string, string]> = {
      NEEDS_REVIEW: [`${noun} ${total === 1 ? 'needs' : 'need'} review.`, 'Facts extracted from these are waiting for your review.'],
      EXPIRING: [`${noun} expired or expiring soon.`, 'From the period each record says it is in effect.'],
      ARCHIVED: [`${noun} archived.`, 'Archived documents are kept, and left out of your current list.'],
      TRASHED: [`${noun} in the trash.`, `A document can be restored for ${TRASH_RECOVERY_DAYS} days after it is moved here; one on a legal hold is kept.`],
    };
    return { headline: copy[current][0], supportLine: copy[current][1], chips: [] };
  };
  const trashMeta = (document: PropertyDocument): string[] => {
    if (document.lifecycle !== 'TRASHED' || !document.trashedAt) return [];
    const until = new Date(document.trashedAt.getTime() + TRASH_RECOVERY_DAYS * 24 * 60 * 60 * 1000);
    return [`in the trash since ${humanDate(document.trashedAt)}`, document.legalHold ? 'on legal hold' : `restorable until ${humanDate(until)}`];
  };

  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY',
    id: 'document-lookup-summary',
    title: isFiltered ? `${matched.length} of ${scope.length} document${scope.length === 1 ? '' : 's'} ${matchWord} this request` : `${scope.length} document${scope.length === 1 ? '' : 's'} ${view === 'CURRENT' ? 'on file' : viewTitleSuffix[view]}`,
    // A file nobody has checked yet is saved all the same; only details waiting to be looked at are something to do.
    body: needsReviewCount ? `${needsReviewCount} ${needsReviewCount === 1 ? 'has' : 'have'} details to check.` : 'Nothing is waiting for you to check.',
    tone: needsReviewCount && !nameSearch ? 'CAUTION' : 'DEFAULT',
    ...(nameSearch ? { headline: `${matched.length} ${matched.length === 1 ? 'document matches' : 'documents match'} “${searchedFor}”.`, supportLine: 'Matched by title, description or file name.', chips: [] }
      : view !== 'CURRENT' ? viewCopy(view, matched.length) : documentsCalmCopy({
      total: matched.length,
      of: scope.length,
      needsReview: needsReviewCount,
      expired: count((document) => document.expiry === 'EXPIRED'),
      expiringSoon: count((document) => document.expiry === 'EXPIRING_SOON'),
      unverified: unverifiedCount,
      verified: count((document) => document.verification === 'VERIFIED'),
      rejected: count((document) => document.verification === 'REJECTED'),
      legacy: count((document) => document.transitional),
      newest: { name: matched[0].title, addedOn: humanDate(matched[0].addedAt) || null },
      truncatedKinds: [...grouped.values()].filter((group) => group.docs.length > DOCUMENTS_PER_TYPE).length,
    })),
    actions: addActions,
  }, {
    // ASK_COZY_INLINE_WORKSPACE_FRD Phase 3: entityType routes each row to its own inline detail. A Home Record is read through the record
    // route (record-level visibility applies); a transitional legacy document through the legacy property-scoped document route.
    // A name search is its own answer: its filters would widen back to every document, so it carries none.
    type: 'GROUPED_LIST', filters: nameSearch ? [] : chips,
    id: 'document-lookup-groups',
    title: 'Documents by type',
    description: 'Documents recorded for this property, grouped by type.',
    sections: [...grouped.entries()].sort(([, left], [, right]) => left.label.localeCompare(right.label)).map(([kind, group]) => ({
      id: `document-lookup-${kind.toLowerCase()}`,
      title: group.label,
      count: group.docs.length,
      items: group.docs.slice(0, DOCUMENTS_PER_TYPE).map((document) => ({
        id: document.id,
        title: document.title,
        entityType: document.source === 'HOME_RECORD' ? 'PROPERTY_RECORD' : 'DOCUMENT',
        description: document.description,
        ...(ownFileName(document) ? { fileName: ownFileName(document) } : {}),
        meta: [
          document.verification ? document.verification.toLowerCase().replace(/_/g, ' ') : null,
          document.needsReview ? 'needs review' : null,
          expiryFact(document),
          document.mimeType === 'application/pdf' ? 'PDF' : document.mimeType?.startsWith('image/') && document.kind !== 'PHOTO' ? 'Photo' : null,
          document.visibility === 'OWNER_ONLY' ? 'only owners' : null,
          `Added ${humanDate(document.addedAt)}`,
          document.lifecycle === 'ARCHIVED' ? 'archived' : null,
          ...trashMeta(document),
          document.transitional ? 'older vault' : null,
        ].filter((value): value is string => Boolean(value)),
        status: document.verification ?? (document.needsReview ? 'NEEDS_REVIEW' : document.expiry === 'EXPIRED' ? 'EXPIRED' : null),
        // Rows open as inline records (entityType); Ask links to no desktop Home Records page (owner decision 2026-10-10).
        href: null,
        // FRD v1.350: a Home Record's own state controls, to contributors and owners (legacy vault rows have none).
        // A trashed record offers only Restore (the same command the trash receipt's Undo runs); an archived one is not offered Archive again.
        actions: document.source !== 'HOME_RECORD' || access.role === HouseholdRole.VIEWER ? []
          : document.lifecycle === 'TRASHED' ? [
            { id: HOME_RECORD_ACTION_IDS.RESTORE, label: 'Restore', message: HOME_RECORD_MESSAGES.RESTORE, interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_RECORD_STATE_COMMAND' as const, style: 'SECONDARY' as const },
          ] : [
            // What people do every day first; upkeep of the record after it.
            { id: HOME_RECORD_ACTION_IDS.DETAILS, label: 'Edit details', message: HOME_RECORD_MESSAGES.DETAILS, interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_RECORD_STATE_COMMAND' as const, style: 'SECONDARY' as const },
            ...(document.lifecycle === 'ARCHIVED' ? [] : [{ id: RECORD_LINK_ACTION_ID, label: 'Link to an item', message: RECORD_LINK_LAUNCH_MESSAGE, interactionType: 'MUTATE_RECORD' as const, operationId: 'INVENTORY_ITEM_RECORD_LINK' as const, style: 'QUIET' as const }]),
            { id: HOME_RECORD_ACTION_IDS.VERIFICATION, label: 'Mark as checked', message: HOME_RECORD_MESSAGES.VERIFICATION, interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_RECORD_STATE_COMMAND' as const, style: 'QUIET' as const },
            ...(document.lifecycle === 'ARCHIVED' ? [] : [{ id: HOME_RECORD_ACTION_IDS.ARCHIVE, label: 'Archive', message: HOME_RECORD_MESSAGES.ARCHIVE, interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_RECORD_STATE_COMMAND' as const, style: 'QUIET' as const }]),
            { id: HOME_RECORD_ACTION_IDS.OPTIONS, label: 'More options', message: HOME_RECORD_MESSAGES.OPTIONS, interactionType: 'MUTATE_RECORD' as const, operationId: 'HOME_RECORD_STATE_COMMAND' as const, style: 'QUIET' as const },
          ],
      })),
    })),
    actions: [],
  }, DOCUMENT_LOOKUP_BOUNDARY];
  // Presentation Quality 5: every matched document was read; at most 100 per type are delivered and this handler has no continuation,
  // so the list says "Showing X of Y" and offers no Next control that nothing could serve.
  const documentList = blocks.find((block) => block.id === 'document-lookup-groups');
  if (documentList?.type === 'GROUPED_LIST') {
    const readTotal = [...grouped.values()].reduce((sum, group) => sum + group.docs.length, 0);
    documentList.collection = collectionDescriptor({ sourceTotal: readTotal, fetchedCount: readTotal, sections: documentList.sections, nextPageAvailable: false });
  }

  return {
    status: 'ANSWERED',
    reasonCode: needsReviewCount || unverifiedCount ? 'DOCUMENTS_INCLUDE_UNVERIFIED' : 'DOCUMENTS_ALL_VERIFIED',
    contextVersion: createHash('sha256').update(JSON.stringify([view, ...scope.map((document) => ({ id: document.id, source: document.source, verification: document.verification, needsReview: document.needsReview, lifecycle: document.lifecycle, updatedAt: document.updatedAt }))])).digest('hex'),
    ...(nameSearch ? {} : { parameters: { viewState } }),
    blocks,
    suggestions: [],
  };
}

registerCapabilityHandler('document-promotion.review', async (envelope, deps) => {
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, envelope.propertyId!);
  return documentPromotionReviewResult(envelope.propertyId!, access.role !== 'VIEWER');
});

registerCapabilityHandler('document-promotion.confirm', async (envelope) => documentPromotionConfirmResult(envelope.propertyId!, envelope.message, envelope.launchContext));

registerCapabilityHandler('documents.lookup', async (envelope) => documentLookupResult(
  envelope.userId, envelope.propertyId!, envelope.message,
  await loadDocumentViewState(envelope.launchContext?.sourceExecutionId, envelope.userId),
));
