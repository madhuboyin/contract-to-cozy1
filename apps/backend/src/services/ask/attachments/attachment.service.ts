// BICC-MM-001/002/003/004/010 (BICC-3.1): receiving, listing and removing an ephemeral chat attachment. Everything is scoped to the signed-in person in the query itself; a scope
// (an owned home or the person's own candidate home) is checked before anything is stored; the type comes from the BYTES; a rejected, unscannable or failed file leaves no
// stored copy; and nothing here analyses the file or creates a record (MM-003): the result is a READY file waiting for the person to ask about it.
import { createHash } from 'node:crypto';
import { prisma } from '../../../lib/prisma';
import { APIError } from '../../../middleware/error.middleware';
import { resolvePropertyAccess } from '../../propertyAccess.service';
import { candidatePropertyService } from '../buyer/candidateProperty.service';
import { scanContent } from '../../contentScan.service';
import { scanBufferForThreats } from '../../../utils/documentValidator.util';
import { screenSensitiveAttachment, validateAttachment } from './attachmentPolicy';
import { extractPdfPages, type PdfText } from './pdfText';
import { extractImageOcrText, extractScannedPdfPages } from './scannedPdfOcr';
import { buildExpiredAttachmentExcerpt, deleteAfter, deletionPlan, type AttachmentInvalidationReason, type AttachmentOwner, type ExpiredAttachmentExcerpt } from './attachmentLifecycle';
import { s3AttachmentObjectStore, type AttachmentObjectStore } from './attachmentObjectStore.s3';
import { homeRecordsService } from '../../homeRecords.service';
import type { HouseholdRole, PropertyRecordSensitivity, PropertyRecordType, PropertyRecordVisibility } from '@prisma/client';

/** Per-person ceiling on files that are still live, so uploads cannot be used to fill storage. */
export const MAX_LIVE_ATTACHMENTS_PER_USER = 10;
const LIVE = ['UPLOADING', 'READY', 'ANALYZING', 'ANALYZED', 'FAILED', 'PROMOTED'] as const;
const RECORD_TYPES = new Set(['WARRANTY', 'RECEIPT', 'MANUAL', 'INSPECTION_REPORT', 'INVOICE', 'CONTRACT', 'PERMIT', 'INSURANCE_POLICY', 'CLAIM', 'PHOTO', 'DEED', 'TAX_DOCUMENT', 'UTILITY', 'DISCLOSURE', 'SURVEY', 'CLOSING_DOCUMENT', 'QUOTE', 'OTHER']);
const SENSITIVITIES = new Set(['STANDARD', 'PERSONAL', 'FINANCIAL', 'INSURANCE', 'CLAIM', 'SECURITY', 'LEGAL']);
const VISIBILITIES = new Set(['HOUSEHOLD', 'OWNER_ONLY']);

export interface AttachmentView {
  id: string; fileName: string; type: string; sizeBytes: number; state: string; scopeKind: 'PROPERTY' | 'CANDIDATE'; scopeId: string; sessionId: string | null;
  uploadedAt: string; deleteAfter: string; promotedRecordId?: string | null;
}
type Row = { id: string; userId: string; scopeKind: string; scopeId: string; sessionId: string | null; state: string; declaredMimeType: string; detectedMimeType: string | null; originalFileName: string; sizeBytes: number; uploadedAt: Date; deleteAfter: Date; promotedRecordId?: string | null };
const toView = (row: Row): AttachmentView => ({
  id: row.id, fileName: row.originalFileName, type: row.detectedMimeType ?? row.declaredMimeType, sizeBytes: row.sizeBytes, state: row.state,
  scopeKind: row.scopeKind === 'CANDIDATE' ? 'CANDIDATE' : 'PROPERTY', scopeId: row.scopeId, sessionId: row.sessionId, uploadedAt: row.uploadedAt.toISOString(), deleteAfter: row.deleteAfter.toISOString(), promotedRecordId: row.promotedRecordId ?? null,
});

export interface AttachmentDeps {
  objects?: AttachmentObjectStore;
  scan?: (bytes: Buffer) => Promise<{ status: string }>;
  propertyRole?: (userId: string, propertyId: string) => Promise<string | null>;
  candidateExists?: (userId: string, candidateId: string) => Promise<boolean>;
  extractPdf?: (bytes: Buffer) => Promise<PdfText>;
  ocrPdf?: (bytes: Buffer) => Promise<PdfText>;
  ocrImage?: (bytes: Buffer) => Promise<string>;
  now?: () => Date;
  /** HEIC/HEIF are not converted yet, so they are rejected with a recovery path (MM-002). */
  canConvertHeic?: boolean;
}

const defaults = {
  scan: scanContent,
  propertyRole: async (userId: string, propertyId: string) => (await resolvePropertyAccess(userId, propertyId))?.role ?? null,
  candidateExists: async (userId: string, candidateId: string) => Boolean(await candidatePropertyService.get(userId, candidateId)),
};
const notFound = () => new APIError('That home was not found.', 404, 'ATTACHMENT_SCOPE_NOT_FOUND');

/** The scope must be the person's own: a home they can contribute to, or one of their own candidate homes. A viewer cannot add files. Everything else is "not found". */
async function authorizeScope(userId: string, scopeKind: string, scopeId: string, deps: AttachmentDeps): Promise<AttachmentOwner> {
  if (scopeKind !== 'PROPERTY' && scopeKind !== 'CANDIDATE') throw new APIError('Choose the home this file is about.', 400, 'ATTACHMENT_SCOPE_INVALID');
  if (typeof scopeId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(scopeId)) throw new APIError('Choose the home this file is about.', 400, 'ATTACHMENT_SCOPE_INVALID');
  if (scopeKind === 'PROPERTY') {
    const role = await (deps.propertyRole ?? defaults.propertyRole)(userId, scopeId);
    if (!role) throw notFound();
    if (role === 'VIEWER') throw new APIError('Your role on this home cannot add files.', 403, 'ATTACHMENT_ROLE_FORBIDDEN');
  } else if (!(await (deps.candidateExists ?? defaults.candidateExists)(userId, scopeId))) throw notFound();
  return { userId, scopeKind, scopeId };
}

export const attachmentService = {
  async upload(userId: string, input: { reservedId?: string; scopeKind: string; scopeId: string; sessionId?: string | null; file: { originalname: string; mimetype: string; buffer: Buffer } }, deps: AttachmentDeps = {}): Promise<AttachmentView> {
    const now = (deps.now ?? (() => new Date()))();
    const owner = await authorizeScope(userId, input.scopeKind, input.scopeId, deps);
    const checked = validateAttachment({ declaredMimeType: input.file.mimetype, bytes: input.file.buffer, canConvertHeic: deps.canConvertHeic === true });
    if (!checked.ok) throw new APIError(checked.message, checked.code === 'TOO_LARGE' ? 413 : 400, `ATTACHMENT_${checked.code}`);
    // The shared deterministic content checks always run, even when no ClamAV
    // daemon is configured. They reject embedded executable signatures, PDF
    // active-content actions, and the EICAR pipeline test string before either
    // a database row or object-store copy can exist.
    const threat = scanBufferForThreats(input.file.buffer, checked.type);
    if (threat) throw new APIError('This file was blocked because it may be harmful. It was not added.', 422, 'ATTACHMENT_CONTENT_THREAT');
    let extractedText: string | null = null;
    let parseFailed = false;
    let ocrAttempted = false;
    if (checked.type === 'application/pdf') {
      try {
        const parsed = await (deps.extractPdf ?? extractPdfPages)(input.file.buffer);
        if (parsed?.pages?.length) {
          extractedText = parsed.pages.map((p) => p.text).join('\n');
        } else {
          ocrAttempted = true;
          try {
            const ocr = await (deps.ocrPdf ?? extractScannedPdfPages)(input.file.buffer);
            if (ocr?.pages?.length) extractedText = ocr.pages.map((p) => p.text).join('\n');
          } catch {
            parseFailed = true;
          }
        }
      } catch {
        parseFailed = true;
      }
    } else if (checked.type === 'image/jpeg' || checked.type === 'image/png') {
      // BICC-D04: bounded local OCR on uploaded images so ID/tax/bank photos fail closed;
      // clean home maintenance photos with no recognizable text remain allowed.
      extractedText = await (deps.ocrImage ?? extractImageOcrText)(input.file.buffer).catch(() => null);
    }
    const sensitive = screenSensitiveAttachment({
      fileName: input.file.originalname,
      bytes: input.file.buffer,
      type: checked.type,
      extractedText,
      parseFailed,
      ocrAttempted,
    });
    if (!sensitive.allowed) throw new APIError(sensitive.message, 422, 'ATTACHMENT_SENSITIVE_DOCUMENT_BLOCKED');
    const sessionId = typeof input.sessionId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(input.sessionId) ? input.sessionId : null;
    if (sessionId) {
      const session = await prisma.askSession.findFirst({ where: { id: sessionId, userId }, select: { id: true } });
      // A session that does not exist yet is fine (it is created by the first message); one that is another person's is not usable.
      const taken = session ? null : await prisma.askSession.findFirst({ where: { id: sessionId }, select: { userId: true } });
      if (taken && taken.userId !== userId) throw notFound();
    }
    const live = await prisma.askChatAttachment.count({ where: { userId, state: { in: [...LIVE] } } });
    if (live >= MAX_LIVE_ATTACHMENTS_PER_USER) throw new APIError(`You can keep up to ${MAX_LIVE_ATTACHMENTS_PER_USER} files in chat at once. Remove one to add another.`, 429, 'ATTACHMENT_LIMIT_REACHED');
    const scan = await (deps.scan ?? defaults.scan)(input.file.buffer);
    if (scan.status === 'REJECTED') throw new APIError('This file was blocked because it may be harmful. It was not added.', 422, 'ATTACHMENT_MALWARE_DETECTED');
    const sha256 = createHash('sha256').update(input.file.buffer).digest('hex');
    const created = await prisma.askChatAttachment.create({
      data: {
        ...(input.reservedId ? { id: input.reservedId } : {}),
        userId, scopeKind: owner.scopeKind, scopeId: owner.scopeId, sessionId, state: 'UPLOADING', declaredMimeType: input.file.mimetype, detectedMimeType: checked.type,
        originalFileName: input.file.originalname.slice(0, 200), sizeBytes: input.file.buffer.length, sha256, uploadedAt: now,
        deleteAfter: deleteAfter({ state: 'UPLOADING', uploadedAt: now }),
      },
    });
    const objects = deps.objects ?? s3AttachmentObjectStore;
    try {
      await objects.putRaw(owner, created.id, input.file.buffer, checked.type);
    } catch {
      // Nothing may linger: remove whatever may have been written, then end the row as failed. The sweeper removes it within the hour if this cleanup also fails.
      await objects.deleteCopies({ ...owner, id: created.id, sessionId, state: 'FAILED', deleteAfter: now }, deletionPlan()).catch(() => undefined);
      await prisma.askChatAttachment.updateMany({ where: { id: created.id, userId }, data: { state: 'FAILED', deleteAfter: deleteAfter({ state: 'FAILED', uploadedAt: now }) } });
      throw new APIError('The file could not be saved. Try again.', 503, 'ATTACHMENT_STORAGE_FAILED');
    }
    const ready = await prisma.askChatAttachment.update({ where: { id: created.id }, data: { state: 'READY', deleteAfter: deleteAfter({ state: 'READY', uploadedAt: now }) } });
    return toView(ready as unknown as Row);
  },

  async list(userId: string, sessionId?: string | null): Promise<AttachmentView[]> {
    const rows = await prisma.askChatAttachment.findMany({
      where: { userId, state: { in: ['READY', 'ANALYZING', 'ANALYZED', 'FAILED', 'PROMOTED'] }, deleteAfter: { gt: new Date() }, ...(sessionId ? { sessionId } : {}) },
      orderBy: { uploadedAt: 'desc' }, take: 50,
    });
    return rows.map((row) => toView(row as unknown as Row));
  },

  /** Removing is the person's own choice and removes every copy; the row ends only after the copies are gone, otherwise the sweeper retries. */
  async remove(userId: string, id: string, deps: AttachmentDeps = {}): Promise<{ deleted: true } | { deleted: false; retryLater: true }> {
    const row = await prisma.askChatAttachment.findFirst({ where: { id, userId, state: { in: [...LIVE] } } });
    if (!row) throw new APIError('That file was not found.', 404, 'ATTACHMENT_NOT_FOUND');
    const objects = deps.objects ?? s3AttachmentObjectStore;
    const owner = { userId, scopeKind: row.scopeKind === 'CANDIDATE' ? 'CANDIDATE' as const : 'PROPERTY' as const, scopeId: row.scopeId };
    const { failed } = await objects.deleteCopies({ ...owner, id: row.id, sessionId: row.sessionId, state: row.state as never, deleteAfter: row.deleteAfter }, deletionPlan()).catch(() => ({ failed: [...deletionPlan()] }));
    if (failed.length) {
      // Leave it due so the next sweep retries; never claim a copy is gone when it may not be.
      await prisma.askChatAttachment.updateMany({ where: { id, userId }, data: { deleteAfter: new Date() } });
      return { deleted: false, retryLater: true };
    }
    await prisma.askChatAttachment.updateMany({ where: { id, userId, state: { in: [...LIVE] } }, data: { state: 'DELETED', endedAt: new Date(), endedReason: 'USER_REMOVED' } });
    return { deleted: true };
  },

  /**
   * BICC-MM-005: invalidates a live chat attachment when replaced or when its source visibility changes,
   * removing all derived copies and returning a minimized expired-excerpt record with recovery guidance.
   */
  async invalidate(
    userId: string,
    id: string,
    reason: Extract<AttachmentInvalidationReason, 'REPLACED' | 'VISIBILITY_CHANGED'>,
    deps: AttachmentDeps = {},
  ): Promise<{ invalidated: boolean; excerpt: ExpiredAttachmentExcerpt | null }> {
    const row = await prisma.askChatAttachment.findFirst({ where: { id, userId, state: { in: [...LIVE] } } });
    if (!row) return { invalidated: false, excerpt: null };
    const now = (deps.now ?? (() => new Date()))();
    const objects = deps.objects ?? s3AttachmentObjectStore;
    const owner: AttachmentOwner = { userId, scopeKind: row.scopeKind === 'CANDIDATE' ? 'CANDIDATE' : 'PROPERTY', scopeId: row.scopeId };
    await objects.deleteCopies({ ...owner, id: row.id, sessionId: row.sessionId, state: row.state as 'READY', deleteAfter: row.deleteAfter }, deletionPlan()).catch(() => undefined);
    await prisma.askChatAttachment.updateMany({
      where: { id: row.id, userId, state: { in: [...LIVE] } },
      data: { state: 'DELETED', endedAt: now, endedReason: reason },
    });
    return {
      invalidated: true,
      excerpt: buildExpiredAttachmentExcerpt({
        id: row.id,
        originalFileName: row.originalFileName,
        scopeKind: owner.scopeKind,
        scopeId: owner.scopeId,
        endedReason: reason,
        endedAt: now,
        promotedRecordId: row.promotedRecordId ?? null,
      }),
    };
  },

  /** A separately confirmed copy into governed Home Records. Expiring the chat row never deletes the canonical record. */
  async promote(userId: string, id: string, input: { confirmed: boolean; title: string; recordType: PropertyRecordType; sensitivity: PropertyRecordSensitivity; visibility: PropertyRecordVisibility }, deps: AttachmentDeps = {}): Promise<{ recordId: string; attachment: AttachmentView }> {
    if (input.confirmed !== true) throw new APIError('Review the Home Records details and confirm before saving.', 400, 'ATTACHMENT_PROMOTION_CONFIRMATION_REQUIRED');
    const title = input.title?.trim();
    if (!title) throw new APIError('Add a title for this Home Record.', 400, 'ATTACHMENT_PROMOTION_TITLE_REQUIRED');
    if (!RECORD_TYPES.has(input.recordType) || !SENSITIVITIES.has(input.sensitivity) || !VISIBILITIES.has(input.visibility)) throw new APIError('Review the document type, sensitivity, and who can see it.', 400, 'ATTACHMENT_PROMOTION_METADATA_INVALID');
    const row = await prisma.askChatAttachment.findFirst({ where: { id, userId, state: { in: ['READY', 'ANALYZED', 'PROMOTED'] }, deleteAfter: { gt: new Date() } } });
    if (!row) throw new APIError('That file is no longer available to save.', 404, 'ATTACHMENT_NOT_FOUND');
    if (row.scopeKind !== 'PROPERTY') throw new APIError('Candidate-home files cannot be saved to Home Records. Add the home first.', 400, 'ATTACHMENT_PROMOTION_PROPERTY_REQUIRED');
    if (row.promotedRecordId) return { recordId: row.promotedRecordId, attachment: toView(row as unknown as Row) };
    const role = await (deps.propertyRole ?? defaults.propertyRole)(userId, row.scopeId) as HouseholdRole | null;
    if (!role) throw notFound();
    if (role === 'VIEWER') throw new APIError('Your role on this home cannot save files.', 403, 'ATTACHMENT_ROLE_FORBIDDEN');
    const owner: AttachmentOwner = { userId, scopeKind: 'PROPERTY', scopeId: row.scopeId };
    const bytes = await (deps.objects ?? s3AttachmentObjectStore).getRaw(owner, row.id);
    const result = await homeRecordsService.create({
      propertyId: row.scopeId, userId, role, title, recordType: input.recordType, sensitivity: input.sensitivity, visibility: input.visibility,
      file: { buffer: bytes, originalname: row.originalFileName, mimetype: row.detectedMimeType ?? row.declaredMimeType, size: bytes.length },
      // Saving a chat file is not agreement to AI processing; it stays searchable by title until it is read with consent.
      deferTextExtraction: true,
    });
    const updated = await prisma.askChatAttachment.update({ where: { id: row.id }, data: { state: 'PROMOTED', promotedRecordId: result.record.id } });
    return { recordId: result.record.id, attachment: toView(updated as unknown as Row) };
  },
};
