import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type {
  HouseholdRole,
  PropertyRecordLinkEntityType,
  PropertyRecordLinkPurpose,
  PropertyRecordSensitivity,
  PropertyRecordType,
  PropertyRecordVisibility,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { auditLog, logger } from '../lib/logger';
import { APIError } from '../middleware/error.middleware';
import { uploadPropertyRecordVersionBuffer } from './storage/reportStorage';
import { presignGetObject } from './storage/presign';
import { syncPropertyRecordWorkItem } from '../modules/homeOperations/adapters/propertyRecord.adapter';
import { assertVisibilitySelectable, visibleRecordWhere } from './homeRecordsAccess';

export const TRASH_RECOVERY_DAYS = 30;

type RecordFile = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

type CreateRecordInput = {
  propertyId: string;
  userId: string;
  role: HouseholdRole;
  file: RecordFile;
  title: string;
  description?: string | null;
  recordType: PropertyRecordType;
  sensitivity: PropertyRecordSensitivity;
  visibility: PropertyRecordVisibility;
  retainUntil?: Date | null;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
  /**
   * The caller has promised the person that nothing is sent to an AI service until they agree (Ask's "Add a file"
   * and attachment save). Full-text extraction then waits for that agreement: see startTextExtraction().
   */
  deferTextExtraction?: boolean;
};

type ListOptions = {
  lifecycleStatus?: string;
  search?: string;
  recordType?: PropertyRecordType;
};

type ExpiryStatus = 'EXPIRED' | 'EXPIRING_SOON' | 'CURRENT' | null;

const EXPIRING_SOON_WINDOW_DAYS = 30;

type CreateVersionInput = {
  propertyId: string;
  recordId: string;
  userId: string;
  role: HouseholdRole;
  file: RecordFile;
};

type CreateBatchInput = {
  propertyId: string;
  userId: string;
  role: HouseholdRole;
  files: RecordFile[];
  title: string;
  recordType: PropertyRecordType;
  sensitivity: PropertyRecordSensitivity;
  visibility: PropertyRecordVisibility;
};

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function sanitizedFileName(fileName: string): string {
  return fileName
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9.\-_]/g, '_')
    .slice(-180);
}

function storageKey(input: {
  propertyId: string;
  recordId: string;
  versionId: string;
  fileName: string;
}): string {
  return [
    'property-records',
    input.propertyId,
    input.recordId,
    input.versionId,
    sanitizedFileName(input.fileName),
  ].join('/');
}

function allowedActions(role: HouseholdRole, lifecycleStatus: string) {
  const canMutate = role === 'OWNER' || role === 'CONTRIBUTOR';
  return {
    read: true,
    addVersion: canMutate && lifecycleStatus !== 'TRASHED',
    link: canMutate && lifecycleStatus !== 'TRASHED',
    archive: canMutate && lifecycleStatus === 'ACTIVE',
    trash: canMutate && lifecycleStatus !== 'TRASHED',
    restore: canMutate && lifecycleStatus === 'TRASHED',
    manageRetention: role === 'OWNER',
    manageEffectivePeriod: canMutate && lifecycleStatus !== 'TRASHED',
    verify: canMutate && lifecycleStatus !== 'TRASHED',
  };
}

function visibleWhere(role: HouseholdRole) {
  return visibleRecordWhere(role);
}

function expiryStatus(effectiveTo: Date | null, now: Date, soonThreshold: Date): ExpiryStatus {
  if (!effectiveTo) return null;
  if (effectiveTo < now) return 'EXPIRED';
  if (effectiveTo <= soonThreshold) return 'EXPIRING_SOON';
  return 'CURRENT';
}

// Exported for other domains reading a PropertyRecordVersion directly (e.g. claims.service.ts's claim-document
// summary) rather than through HomeRecordsService's own list()/get().
export async function signedUrl(storageKeyValue: string, fileName: string) {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) return null;
  return presignGetObject({
    bucket,
    key: storageKeyValue,
    expiresInSeconds: 900,
    downloadFilename: fileName,
  });
}

async function publicVersion<T extends {
  storageKey: string;
  originalFileName: string;
  scanStatus: string;
  integrityStatus: string;
}>(version: T) {
  const available = version.scanStatus === 'CLEAN' && version.integrityStatus === 'VERIFIED';
  // Taken out rather than overwritten: overwriting it made the compiler treat the whole version as impossible, depending on the order it read files in.
  const { storageKey, ...rest } = version;
  return {
    ...rest,
    storageKey: undefined,
    downloadUrl: available
      ? await signedUrl(storageKey, version.originalFileName)
      : null,
    availability: available ? 'AVAILABLE' : version.scanStatus,
  };
}

/**
 * A file that could not be written to storage is reported as that (503), not as an unexpected error: the person is told nothing was saved and
 * can try again. An APIError from the storage step passes through unchanged.
 */
export function storageFailure(error: unknown, context: { propertyId: string; recordId: string }): APIError {
  if (error instanceof APIError) return error;
  logger.error({ err: error, ...context }, 'home record file storage failed');
  return new APIError('Your file could not be stored right now, so nothing was saved. Try again in a little while.', 503, 'PROPERTY_RECORD_STORAGE_UNAVAILABLE');
}

export class HomeRecordsService {
  // Batched rather than per-record so list() stays a single extra query
  // regardless of how many records are on the page.
  private async pendingReviewCountsByVersionId(versionIds: string[]): Promise<Map<string, number>> {
    if (versionIds.length === 0) return new Map();
    const grouped = await prisma.extractedFactCandidate.groupBy({
      by: ['propertyRecordVersionId'],
      where: {
        propertyRecordVersionId: { in: versionIds },
        reviewStatus: 'PENDING',
        fieldKey: { not: '_documentType' },
      },
      _count: { _all: true },
    });
    return new Map(grouped.map((row) => [row.propertyRecordVersionId, row._count._all]));
  }

  async list(propertyId: string, role: HouseholdRole, options?: ListOptions) {
    const { lifecycleStatus, search, recordType } = options ?? {};
    const records = await prisma.propertyRecord.findMany({
      where: {
        propertyId,
        ...visibleWhere(role),
        ...(lifecycleStatus ? { lifecycleStatus: lifecycleStatus as any } : {
          lifecycleStatus: { not: 'TRASHED' },
        }),
        ...(recordType ? { recordType } : {}),
        ...(search?.trim() ? {
          OR: [
            { title: { contains: search.trim(), mode: 'insensitive' as const } },
            { description: { contains: search.trim(), mode: 'insensitive' as const } },
            // Slice 4: full-text — searches the actual document content
            // (see extractVersionText), not just what was typed at upload.
            // Null on records where extraction hasn't run or failed, so
            // those still only match on title/description above.
            { currentVersion: { extractedText: { contains: search.trim(), mode: 'insensitive' as const } } },
          ],
        } : {}),
      },
      include: {
        currentVersion: true,
        _count: { select: { versions: true, links: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const pendingCounts = await this.pendingReviewCountsByVersionId(
      records.map((record) => record.currentVersionId).filter((id): id is string => Boolean(id)),
    );
    const now = new Date();
    const soonThreshold = new Date(now.getTime() + EXPIRING_SOON_WINDOW_DAYS * 86_400_000);

    return Promise.all(records.map(async (record) => ({
      ...record,
      currentVersion: record.currentVersion
        ? await publicVersion(record.currentVersion)
        : null,
      allowedActions: allowedActions(role, record.lifecycleStatus),
      needsReview: record.currentVersionId
        ? (pendingCounts.get(record.currentVersionId) ?? 0) > 0
        : false,
      expiryStatus: expiryStatus(record.effectiveTo, now, soonThreshold),
    })));
  }

  // Saved retrievals: a named bookmark of the list page's own filter state
  // (search text / recordType / view chip), re-run live against list()
  // rather than a stored result set. Property-shared, matching this
  // domain's household-wide read model rather than per-creator filtering.
  async listSavedSearches(propertyId: string) {
    return prisma.propertyRecordSavedSearch.findMany({
      where: { propertyId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createSavedSearch(input: {
    propertyId: string;
    userId: string;
    name: string;
    search?: string | null;
    recordType?: PropertyRecordType | null;
    view: 'ALL' | 'NEEDS_REVIEW' | 'EXPIRING';
  }) {
    return prisma.propertyRecordSavedSearch.create({
      data: {
        propertyId: input.propertyId,
        createdByUserId: input.userId,
        name: input.name,
        search: input.search || null,
        recordType: input.recordType ?? null,
        view: input.view,
      },
    });
  }

  async deleteSavedSearch(propertyId: string, savedSearchId: string) {
    const existing = await prisma.propertyRecordSavedSearch.findFirst({
      where: { id: savedSearchId, propertyId },
      select: { id: true },
    });
    if (!existing) throw new APIError('Saved search not found.', 404, 'PROPERTY_RECORD_SAVED_SEARCH_NOT_FOUND');
    await prisma.propertyRecordSavedSearch.delete({ where: { id: savedSearchId } });
  }

  // Export/download audit trail: presigned URLs go straight to S3, so the
  // backend never sees the actual download request — this records the
  // click that requested one instead. That's an honest, existing-precedent
  // proxy signal (matches Property Brief's accessCount/testAccess pattern),
  // not literal proof the file was opened. Reuses the generic AuditLog
  // table (same one insurancePolicyRecord.service.ts already writes real,
  // queryable rows to) rather than a new bespoke log model.
  async registerDownload(input: {
    propertyId: string;
    recordId: string;
    versionId: string;
    userId: string;
    role: HouseholdRole;
  }): Promise<void> {
    const version = await prisma.propertyRecordVersion.findFirst({
      where: {
        id: input.versionId,
        recordId: input.recordId,
        record: { propertyId: input.propertyId, ...visibleWhere(input.role) },
      },
      select: { id: true, originalFileName: true },
    });
    if (!version) throw new APIError('Record version not found.', 404, 'PROPERTY_RECORD_VERSION_NOT_FOUND');

    await prisma.auditLog.create({
      data: {
        userId: input.userId,
        action: 'property_record_version_downloaded',
        entityType: 'PropertyRecordVersion',
        entityId: version.id,
        metadata: { propertyId: input.propertyId, recordId: input.recordId, fileName: version.originalFileName },
      },
    });
  }

  async listDownloadHistory(propertyId: string, recordId: string, role: HouseholdRole) {
    const record = await prisma.propertyRecord.findFirst({
      where: { id: recordId, propertyId, ...visibleWhere(role) },
      select: { versions: { select: { id: true } } },
    });
    if (!record) throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');

    const versionIds = record.versions.map((version) => version.id);
    if (versionIds.length === 0) return [];

    const events = await prisma.auditLog.findMany({
      where: {
        action: 'property_record_version_downloaded',
        entityType: 'PropertyRecordVersion',
        entityId: { in: versionIds },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const userIds = [...new Set(events.map((event) => event.userId).filter((id): id is string => Boolean(id)))];
    const users = userIds.length > 0
      ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, firstName: true, lastName: true, email: true } })
      : [];
    const userById = new Map(users.map((user) => [user.id, user]));

    return events.map((event) => {
      const user = event.userId ? userById.get(event.userId) : undefined;
      const metadata = event.metadata as { fileName?: string } | null;
      return {
        id: event.id,
        occurredAt: event.createdAt,
        fileName: metadata?.fileName ?? null,
        userName: user ? `${user.firstName} ${user.lastName}`.trim() : null,
        userEmail: user?.email ?? null,
      };
    });
  }

  // Storage/recovery SLOs: reports the real, already-enforced numbers
  // (trash's actual recovery window, current counts of scan/integrity/purge
  // problems) rather than a fabricated uptime/durability percentage this
  // codebase has no real telemetry to back — same "don't invent a number"
  // principle applied to Seller Prep's ROI ranges and Coverage's confidence
  // scores elsewhere in this plan. `stalePurgeCount` is the one real
  // "recovery isn't happening on schedule" signal: a purge job still open
  // well past recoveryWindowDays + a grace period means the automated purge
  // path (apps/workers' property-record-purge runner) isn't keeping up.
  async getStorageHealth(propertyId: string) {
    const stalePurgeThreshold = new Date(Date.now() - (TRASH_RECOVERY_DAYS + 7) * 86_400_000);

    const [scanIssueCount, integrityMismatchCount, purgeFailureCount, stalePurgeCount] = await Promise.all([
      prisma.propertyRecordVersion.count({
        where: { record: { propertyId }, scanStatus: { in: ['FAILED', 'QUARANTINED'] } },
      }),
      prisma.propertyRecordVersion.count({
        where: { record: { propertyId }, integrityStatus: 'MISMATCH' },
      }),
      prisma.propertyRecordPurgeJob.count({
        where: { record: { propertyId }, state: 'FAILED' },
      }),
      prisma.propertyRecordPurgeJob.count({
        where: {
          record: { propertyId },
          state: { in: ['PENDING', 'ELIGIBLE', 'PROCESSING'] },
          requestedAt: { lt: stalePurgeThreshold },
        },
      }),
    ]);

    return {
      recoveryWindowDays: TRASH_RECOVERY_DAYS,
      scanIssueCount,
      integrityMismatchCount,
      purgeFailureCount,
      stalePurgeCount,
      healthy: scanIssueCount === 0 && integrityMismatchCount === 0 && purgeFailureCount === 0 && stalePurgeCount === 0,
    };
  }

  async get(propertyId: string, recordId: string, role: HouseholdRole) {
    const record = await prisma.propertyRecord.findFirst({
      where: { id: recordId, propertyId, ...visibleWhere(role) },
      include: {
        currentVersion: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: { extractedFacts: { orderBy: { createdAt: 'asc' } } },
        },
        links: { orderBy: { createdAt: 'asc' } },
        purgeJobs: { orderBy: { requestedAt: 'desc' }, take: 1 },
      },
    });
    if (!record) throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');

    const links = await Promise.all(record.links.map(async (link) => ({
      ...link,
      // OTHER has no canonical table, so its health can never be determined —
      // it is neither reported healthy nor broken.
      broken: link.entityType === 'OTHER'
        ? null
        : !(await this.entityExists(propertyId, link.entityType, link.entityId)),
    })));
    const brokenLinkCount = links.filter((link) => link.broken === true).length;
    const now = new Date();
    const soonThreshold = new Date(now.getTime() + EXPIRING_SOON_WINDOW_DAYS * 86_400_000);
    const pendingCount = record.currentVersionId
      ? (await this.pendingReviewCountsByVersionId([record.currentVersionId])).get(record.currentVersionId) ?? 0
      : 0;

    return {
      ...record,
      currentVersion: record.currentVersion
        ? await publicVersion(record.currentVersion)
        : null,
      versions: record.versions.map((version) => ({ ...version, storageKey: undefined })),
      links,
      allowedActions: allowedActions(role, record.lifecycleStatus),
      needsReview: pendingCount > 0,
      expiryStatus: expiryStatus(record.effectiveTo, now, soonThreshold),
      deletionImpact: {
        activeLinkCount: record.links.length,
        requiresImpactDecision: record.links.length > 0,
        legalHold: Boolean(record.legalHoldReason),
        retainUntil: record.retainUntil,
        brokenLinkCount,
      },
    };
  }

  // Slice 3's real duplicate/version resolution flow: a pre-flight check the
  // frontend calls *before* uploading, so a homeowner can choose "add as a
  // new version of X" and never create a redundant standalone record in the
  // first place — instead of create()'s own possibleVersionOf hint, which
  // only ever surfaced as an after-the-fact toast once the duplicate
  // already existed.
  async checkPossibleVersion(propertyId: string, title: string, recordType: PropertyRecordType, role: HouseholdRole) {
    return this.findPossibleVersionMatch(propertyId, title, recordType, role);
  }

  // Only records this role may see can be offered as a possible earlier version: matching on title across owner-only records would tell a
  // contributor that a record they cannot read exists, and hand them its id.
  private async findPossibleVersionMatch(propertyId: string, title: string, recordType: PropertyRecordType, role: HouseholdRole) {
    return prisma.propertyRecord.findFirst({
      where: {
        propertyId,
        ...visibleWhere(role),
        lifecycleStatus: { not: 'TRASHED' },
        recordType,
        title: { equals: title, mode: 'insensitive' },
      },
      select: { id: true, title: true, currentVersionId: true },
    });
  }

  /**
   * A generated document (a dispute package) is uploaded BEFORE the database change, because object storage cannot join a transaction (owner ruling D-P4).
   * This only stores the object and returns what the transaction needs; the caller commits the record with `createGeneratedRecordInTx` and removes the
   * object if that fails. No database transaction is held open while a document is rendered or uploaded.
   */
  async stageGeneratedDocument(input: { propertyId: string; userId: string; buffer: Buffer; fileName: string; mimeType: string }) {
    const recordId = randomUUID();
    const versionId = randomUUID();
    const checksum = sha256(input.buffer);
    const key = storageKey({ propertyId: input.propertyId, recordId, versionId, fileName: input.fileName });
    const stored = await uploadPropertyRecordVersionBuffer({
      buffer: input.buffer, storageKey: key, fileName: input.fileName, mimeType: input.mimeType, propertyId: input.propertyId,
      recordId, versionId, checksumSha256: checksum, userId: input.userId,
    });
    return {
      recordId, versionId, storageKey: key, storageEtag: stored.storageEtag, sha256: checksum, fileSizeBytes: input.buffer.length,
      fileName: input.fileName, mimeType: input.mimeType,
    };
  }

  /** Creates the record and its first (current) version for an object already staged, on the caller's transaction client. */
  async createGeneratedRecordInTx(
    tx: any,
    input: {
      staged: Awaited<ReturnType<HomeRecordsService['stageGeneratedDocument']>>;
      propertyId: string; userId: string; title: string; description?: string | null;
      recordType: PropertyRecordType; sensitivity: PropertyRecordSensitivity; generatedAt: Date;
    },
  ) {
    const { staged } = input;
    await tx.propertyRecord.create({
      data: {
        id: staged.recordId,
        propertyId: input.propertyId,
        title: input.title,
        description: input.description ?? null,
        recordType: input.recordType,
        sensitivity: input.sensitivity,
        // A generated project document is shared with the household like the project it describes.
        visibility: 'HOUSEHOLD',
        // The system generated it from the project's own records at this moment, and the checksum is recorded; it is not a person's attestation about a file.
        verificationStatus: 'VERIFIED',
        verifiedAt: input.generatedAt,
        verifiedByUserId: input.userId,
        createdByUserId: input.userId,
        versions: {
          create: {
            id: staged.versionId, versionNumber: 1, storageKey: staged.storageKey, originalFileName: staged.fileName, mimeType: staged.mimeType,
            fileSizeBytes: staged.fileSizeBytes, sha256: staged.sha256, uploadedByUserId: input.userId, scanStatus: 'CLEAN',
            integrityStatus: 'VERIFIED', storageEtag: staged.storageEtag,
          },
        },
      },
    });
    await tx.propertyRecord.update({ where: { id: staged.recordId }, data: { currentVersionId: staged.versionId } });
    return { recordId: staged.recordId, versionId: staged.versionId };
  }

  async create(input: CreateRecordInput, reservedId?: string) {
    assertVisibilitySelectable(input.visibility);
    const checksum = sha256(input.file.buffer);
    const duplicate = await prisma.propertyRecordVersion.findFirst({
      // Duplicate content is judged among the records this role can see: the conflict body carries a record id, which must never be one the caller cannot read.
      // A version whose file never reached storage (scanStatus FAILED) is not a copy of anything: counting it blocked every retry with
      // "This exact file already exists" after a storage failure (browser re-run 2026-12-15).
      // A removed (trashed) record is not a copy either: adding the same file again after removing it led only to "The file was removed"
      // (browser run 2026-12-28). It is added as a new record; the trashed one stays in the trash until it expires or is restored.
      where: { sha256: checksum, scanStatus: { not: 'FAILED' }, record: { propertyId: input.propertyId, lifecycleStatus: { not: 'TRASHED' }, ...visibleWhere(input.role) } },
      select: { id: true, recordId: true, versionNumber: true },
    });
    if (duplicate) {
      throw new APIError(
        'This exact file already exists in Home Records.',
        409,
        'PROPERTY_RECORD_DUPLICATE_CONTENT',
        duplicate,
      );
    }

    const possibleVersionOf = await this.findPossibleVersionMatch(input.propertyId, input.title, input.recordType, input.role);

    const recordId = reservedId ?? randomUUID();
    const versionId = randomUUID();
    const key = storageKey({
      propertyId: input.propertyId,
      recordId,
      versionId,
      fileName: input.file.originalname,
    });

    await prisma.propertyRecord.create({
      data: {
        id: recordId,
        propertyId: input.propertyId,
        title: input.title,
        description: input.description ?? null,
        recordType: input.recordType,
        sensitivity: input.sensitivity,
        visibility: input.visibility,
        createdByUserId: input.userId,
        retainUntil: input.retainUntil ?? null,
        effectiveFrom: input.effectiveFrom ?? null,
        effectiveTo: input.effectiveTo ?? null,
        versions: {
          create: {
            id: versionId,
            versionNumber: 1,
            storageKey: key,
            originalFileName: input.file.originalname,
            mimeType: input.file.mimetype,
            fileSizeBytes: input.file.size,
            sha256: checksum,
            uploadedByUserId: input.userId,
            // Route-level magic-byte/content validation and content-threat
            // heuristics (validateDocumentUpload → scanBufferForThreats:
            // embedded executables, PDF active-content actions, EICAR test
            // signature) already ran before this service is invoked. This is
            // not a signature-based antivirus engine — CLEAN means "passed
            // those checks," not "verified virus-free."
            scanStatus: 'CLEAN',
          },
        },
      },
    });

    try {
      const stored = await uploadPropertyRecordVersionBuffer({
        buffer: input.file.buffer,
        storageKey: key,
        fileName: input.file.originalname,
        mimeType: input.file.mimetype,
        propertyId: input.propertyId,
        recordId,
        versionId,
        checksumSha256: checksum,
        userId: input.userId,
      });
      await prisma.$transaction([
        prisma.propertyRecordVersion.update({
          where: { id: versionId },
          data: {
            storageEtag: stored.storageEtag,
            integrityStatus: 'VERIFIED',
          },
        }),
        prisma.propertyRecord.update({
          where: { id: recordId },
          data: { currentVersionId: versionId },
        }),
      ]);
    } catch (error) {
      // Nothing was stored, so the new record is removed (its version cascades) rather than left behind as an empty record.
      await prisma.propertyRecord.delete({ where: { id: recordId } }).catch(() => undefined);
      throw storageFailure(error, { propertyId: input.propertyId, recordId });
    }

    if (!input.deferTextExtraction) this.extractVersionText(versionId, input.file.buffer, input.file.mimetype);

    const created = await prisma.propertyRecord.findUniqueOrThrow({
        where: { id: recordId },
        include: { currentVersion: true },
      });
    return {
      record: {
        ...created,
        currentVersion: created.currentVersion
          ? await publicVersion(created.currentVersion)
          : null,
      },
      possibleVersionOf,
    };
  }

  // Batch mobile scan entry point: several photos captured in one phone-camera
  // session, each becoming its own record (e.g. scanning 3 separate warranty
  // cards or receipts back to back). This is deliberately NOT "stitch N pages
  // into one multi-page document" — a phone camera captures ONE physical page
  // per shot, and PropertyRecordVersion is a single-file model; combining
  // pages into one PDF is a real added capability (image→PDF assembly), not
  // just wiring, and is out of scope here. Each file goes through the exact
  // same create() path (dedup, storage upload, integrity check) as a single
  // upload — one bad file in the batch (duplicate content, storage failure)
  // is reported per-item and does not abort the rest of the batch, since a
  // homeowner mid-scan has no way to know in advance which shot will collide.
  async createBatch(input: CreateBatchInput) {
    const created: Array<{
      fileName: string;
      record: Awaited<ReturnType<HomeRecordsService['create']>>['record'];
      possibleVersionOf: Awaited<ReturnType<HomeRecordsService['create']>>['possibleVersionOf'];
    }> = [];
    const failed: Array<{ fileName: string; message: string; code?: string }> = [];

    for (const [index, file] of input.files.entries()) {
      const title = input.files.length > 1 ? `${input.title} (${index + 1} of ${input.files.length})` : input.title;
      try {
        const result = await this.create({
          propertyId: input.propertyId,
          userId: input.userId,
          role: input.role,
          file,
          title,
          recordType: input.recordType,
          sensitivity: input.sensitivity,
          visibility: input.visibility,
        });
        created.push({ fileName: file.originalname, record: result.record, possibleVersionOf: result.possibleVersionOf });
      } catch (error) {
        const message = error instanceof APIError ? error.message : 'Upload failed.';
        const code = error instanceof APIError ? error.code : undefined;
        logger.warn({ err: error, propertyId: input.propertyId, fileName: file.originalname }, 'Batch scan: one file failed, continuing with the rest');
        failed.push({ fileName: file.originalname, message, code });
      }
    }

    return { created, failed };
  }

  async addVersion(input: CreateVersionInput) {
    const checksum = sha256(input.file.buffer);
    const record = await prisma.propertyRecord.findFirst({
      where: { id: input.recordId, propertyId: input.propertyId, ...visibleWhere(input.role) },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!record) throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    if (record.lifecycleStatus === 'TRASHED') {
      throw new APIError('Restore the record before adding a version.', 409, 'PROPERTY_RECORD_TRASHED');
    }
    if (record.versions[0]?.sha256 === checksum) {
      throw new APIError('This file matches the current version.', 409, 'PROPERTY_RECORD_VERSION_DUPLICATE');
    }

    const versionId = randomUUID();
    const nextVersionNumber = (record.versions[0]?.versionNumber ?? 0) + 1;
    const key = storageKey({
      propertyId: input.propertyId,
      recordId: input.recordId,
      versionId,
      fileName: input.file.originalname,
    });

    await prisma.propertyRecordVersion.create({
      data: {
        id: versionId,
        recordId: input.recordId,
        versionNumber: nextVersionNumber,
        storageKey: key,
        originalFileName: input.file.originalname,
        mimeType: input.file.mimetype,
        fileSizeBytes: input.file.size,
        sha256: checksum,
        uploadedByUserId: input.userId,
        supersedesVersionId: record.currentVersionId,
        // See the comment on the record-creation path above — CLEAN means
        // magic-byte + content-threat heuristics passed, not full AV scanning.
        scanStatus: 'CLEAN',
      },
    });

    try {
      const stored = await uploadPropertyRecordVersionBuffer({
        buffer: input.file.buffer,
        storageKey: key,
        fileName: input.file.originalname,
        mimeType: input.file.mimetype,
        propertyId: input.propertyId,
        recordId: input.recordId,
        versionId,
        checksumSha256: checksum,
        userId: input.userId,
      });
      await prisma.$transaction([
        prisma.propertyRecordVersion.update({
          where: { id: versionId },
          data: { storageEtag: stored.storageEtag, integrityStatus: 'VERIFIED' },
        }),
        prisma.propertyRecord.update({
          where: { id: input.recordId },
          data: { currentVersionId: versionId },
        }),
      ]);
    } catch (error) {
      await prisma.propertyRecordVersion.update({
        where: { id: versionId },
        data: { scanStatus: 'FAILED' },
      }).catch(() => undefined);
      throw storageFailure(error, { propertyId: input.propertyId, recordId: input.recordId });
    }

    this.extractVersionText(versionId, input.file.buffer, input.file.mimetype);

    return prisma.propertyRecordVersion.findUniqueOrThrow({ where: { id: versionId } });
  }

  async addLink(input: {
    propertyId: string;
    recordId: string;
    userId: string;
    entityType: PropertyRecordLinkEntityType;
    entityId: string;
    purpose: PropertyRecordLinkPurpose;
    versionId?: string | null;
    label?: string | null;
    role: HouseholdRole;
  }) {
    const record = await prisma.propertyRecord.findFirst({
      where: { id: input.recordId, propertyId: input.propertyId, lifecycleStatus: { not: 'TRASHED' }, ...visibleWhere(input.role) },
      select: { id: true, currentVersionId: true },
    });
    if (!record) throw new APIError('Active record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    await this.assertEntityScope(input.propertyId, input.entityType, input.entityId);

    const versionId = input.versionId ?? record.currentVersionId;
    if (versionId) {
      const version = await prisma.propertyRecordVersion.findFirst({
        where: { id: versionId, recordId: input.recordId },
        select: { id: true },
      });
      if (!version) throw new APIError('Record version not found.', 404, 'PROPERTY_RECORD_VERSION_NOT_FOUND');
    }

    return prisma.propertyRecordLink.create({
      data: {
        recordId: input.recordId,
        versionId,
        entityType: input.entityType,
        entityId: input.entityId,
        purpose: input.purpose,
        label: input.label ?? null,
        createdByUserId: input.userId,
      },
    });
  }

  async removeLink(propertyId: string, recordId: string, linkId: string, role: HouseholdRole) {
    const link = await prisma.propertyRecordLink.findFirst({
      where: { id: linkId, recordId, record: { propertyId, ...visibleWhere(role) } },
      select: { id: true },
    });
    if (!link) throw new APIError('Record link not found.', 404, 'PROPERTY_RECORD_LINK_NOT_FOUND');
    await prisma.propertyRecordLink.delete({ where: { id: linkId } });
  }

  async archive(propertyId: string, recordId: string, role: HouseholdRole) {
    const result = await prisma.propertyRecord.updateMany({
      where: { id: recordId, propertyId, lifecycleStatus: 'ACTIVE', ...visibleWhere(role) },
      data: { lifecycleStatus: 'ARCHIVED', archivedAt: new Date() },
    });
    if (result.count !== 1) throw new APIError('Active record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
  }

  async trash(input: {
    propertyId: string;
    recordId: string;
    userId: string;
    impactDecision?: 'KEEP_LINKS' | 'REMOVE_LINKS';
    role: HouseholdRole;
  }) {
    const record = await prisma.propertyRecord.findFirst({
      where: { id: input.recordId, propertyId: input.propertyId, ...visibleWhere(input.role) },
      include: { _count: { select: { links: true } } },
    });
    if (!record) throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    if (record._count.links > 0 && !input.impactDecision) {
      auditLog('HOME_RECORD_EVIDENCE_TRASH_BLOCKED', input.userId, {
        propertyId: input.propertyId,
        recordId: input.recordId,
        activeLinkCount: record._count.links,
      });
      throw new APIError(
        'This record is active evidence. Choose how its links should be handled before trashing it.',
        409,
        'PROPERTY_RECORD_EVIDENCE_IMPACT_DECISION_REQUIRED',
        { activeLinkCount: record._count.links },
      );
    }

    const recoveryEligibleAt = new Date(Date.now() + TRASH_RECOVERY_DAYS * 86_400_000);
    const eligibleAt = record.retainUntil && record.retainUntil > recoveryEligibleAt
      ? record.retainUntil
      : recoveryEligibleAt;
    const blockedReason = record.legalHoldReason
      ? `Legal hold: ${record.legalHoldReason}`
      : null;

    await prisma.$transaction(async (tx) => {
      if (input.impactDecision === 'REMOVE_LINKS') {
        await tx.propertyRecordLink.deleteMany({ where: { recordId: input.recordId } });
      }
      await tx.propertyRecord.update({
        where: { id: input.recordId },
        data: {
          lifecycleStatus: 'TRASHED',
          trashedAt: new Date(),
          trashedByUserId: input.userId,
        },
      });
      await tx.propertyRecordPurgeJob.create({
        data: {
          recordId: input.recordId,
          requestedByUserId: input.userId,
          state: blockedReason ? 'BLOCKED' : 'PENDING',
          eligibleAt: blockedReason ? null : eligibleAt,
          blockedReason,
        },
      });
    });
    // Leaving ACTIVE scope means it can no longer represent open work.
    await this.syncWorkItem(input.propertyId, input.recordId);
  }

  async restore(propertyId: string, recordId: string, role: HouseholdRole) {
    await prisma.$transaction(async (tx) => {
      const result = await tx.propertyRecord.updateMany({
        where: { id: recordId, propertyId, lifecycleStatus: 'TRASHED', ...visibleWhere(role) },
        data: { lifecycleStatus: 'ACTIVE', trashedAt: null, trashedByUserId: null },
      });
      if (result.count !== 1) throw new APIError('Trashed record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
      await tx.propertyRecordPurgeJob.updateMany({
        where: { recordId, state: { in: ['PENDING', 'ELIGIBLE', 'BLOCKED'] } },
        data: { state: 'BLOCKED', blockedReason: 'Record restored by household member.' },
      });
    });
  }

  async setRetention(input: {
    propertyId: string;
    recordId: string;
    retainUntil?: Date | null;
    legalHoldReason?: string | null;
    role: HouseholdRole;
  }) {
    const result = await prisma.propertyRecord.updateMany({
      where: { id: input.recordId, propertyId: input.propertyId, ...visibleWhere(input.role) },
      data: {
        ...(input.retainUntil !== undefined ? { retainUntil: input.retainUntil } : {}),
        ...(input.legalHoldReason !== undefined
          ? { legalHoldReason: input.legalHoldReason?.trim() || null }
          : {}),
      },
    });
    if (result.count !== 1) {
      throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    }

    if (input.legalHoldReason) {
      await prisma.propertyRecordPurgeJob.updateMany({
        where: {
          recordId: input.recordId,
          state: { in: ['PENDING', 'ELIGIBLE'] },
        },
        data: {
          state: 'BLOCKED',
          eligibleAt: null,
          blockedReason: `Legal hold: ${input.legalHoldReason.trim()}`,
        },
      });
    }
  }

  /**
   * The homeowner's own verification of a record: confirm it, reject it, or return it to unverified, with an optional note. Same statuses and
   * bookkeeping the legacy Document vault used (`verifiedAt` and `verifiedByUserId` are set only for VERIFIED), now on the canonical record. A
   * record the caller cannot see is "not found", like every other mutation.
   */
  async setVerification(input: {
    propertyId: string;
    recordId: string;
    userId: string;
    role: HouseholdRole;
    status: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
    notes?: string | null;
  }) {
    const now = new Date();
    const result = await prisma.propertyRecord.updateMany({
      where: { id: input.recordId, propertyId: input.propertyId, lifecycleStatus: { not: 'TRASHED' }, ...visibleWhere(input.role) },
      data: {
        verificationStatus: input.status,
        verifiedAt: input.status === 'VERIFIED' ? now : null,
        verifiedByUserId: input.status === 'VERIFIED' ? input.userId : null,
        verificationNotes: input.notes?.trim() || null,
      },
    });
    if (result.count !== 1) throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    auditLog('HOME_RECORD_VERIFICATION_SET', input.userId, { propertyId: input.propertyId, recordId: input.recordId, status: input.status });
    return { id: input.recordId, verificationStatus: input.status, verifiedAt: input.status === 'VERIFIED' ? now : null };
  }

  /**
   * The name, type, period and audience of a record, as the household corrects them. The type is settled once details were read from the file: they were
   * read, and may have been added to the home, as that type. Only an owner decides who can see a record.
   */
  async setDetails(input: {
    propertyId: string;
    recordId: string;
    userId: string;
    role: HouseholdRole;
    title?: string;
    recordType?: PropertyRecordType;
    effectiveFrom?: Date | null;
    effectiveTo?: Date | null;
    visibility?: 'HOUSEHOLD' | 'OWNER_ONLY';
  }) {
    const scope = { id: input.recordId, propertyId: input.propertyId, lifecycleStatus: { not: 'TRASHED' as const }, ...visibleWhere(input.role) };
    const current = await prisma.propertyRecord.findFirst({
      where: scope,
      select: { recordType: true, visibility: true, effectiveFrom: true, effectiveTo: true, versions: { where: { extractedFacts: { some: {} } }, select: { id: true }, take: 1 } },
    });
    if (!current) throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    const from = input.effectiveFrom === undefined ? current.effectiveFrom : input.effectiveFrom;
    const to = input.effectiveTo === undefined ? current.effectiveTo : input.effectiveTo;
    if (from && to && to < from) throw new APIError('Choose an end date on or after the start.', 400, 'PROPERTY_RECORD_PERIOD_INVALID');
    const retyped = input.recordType !== undefined && input.recordType !== current.recordType;
    if (retyped && current.versions.length > 0) {
      throw new APIError('Details were already read from this file, so its type can’t be changed.', 409, 'PROPERTY_RECORD_TYPE_SETTLED');
    }
    const shared = input.visibility !== undefined && input.visibility !== current.visibility;
    if (shared && input.role !== 'OWNER') throw new APIError('Only an owner can change who sees a record.', 403, 'PROPERTY_RECORD_VISIBILITY_OWNER_ONLY');
    const result = await prisma.propertyRecord.updateMany({
      // Read a moment ago: a file whose details were read since keeps its type.
      where: { ...scope, ...(retyped ? { versions: { none: { extractedFacts: { some: {} } } } } : {}) },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(retyped ? { recordType: input.recordType } : {}),
        ...(input.effectiveFrom !== undefined ? { effectiveFrom: input.effectiveFrom } : {}),
        ...(input.effectiveTo !== undefined ? { effectiveTo: input.effectiveTo } : {}),
        ...(shared ? { visibility: input.visibility } : {}),
      },
    });
    if (result.count !== 1) throw new APIError('This record changed while you were editing it. Try again.', 409, 'PROPERTY_RECORD_CHANGED');
    auditLog('HOME_RECORD_DETAILS_SET', input.userId, { propertyId: input.propertyId, recordId: input.recordId, retyped, visibility: shared ? input.visibility : null });
    await this.syncWorkItem(input.propertyId, input.recordId);
  }

  async setEffectivePeriod(input: {
    propertyId: string;
    recordId: string;
    effectiveFrom?: Date | null;
    effectiveTo?: Date | null;
    role: HouseholdRole;
  }) {
    const result = await prisma.propertyRecord.updateMany({
      where: { id: input.recordId, propertyId: input.propertyId, ...visibleWhere(input.role) },
      data: {
        ...(input.effectiveFrom !== undefined ? { effectiveFrom: input.effectiveFrom } : {}),
        ...(input.effectiveTo !== undefined ? { effectiveTo: input.effectiveTo } : {}),
      },
    });
    if (result.count !== 1) {
      throw new APIError('Record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
    }
    await this.syncWorkItem(input.propertyId, input.recordId);
  }

  // Home Continuity plan §8 (Slice 4) bridge into Home Operations — best
  // effort, never throws, never blocks the Home Records write that
  // triggered it. get() doesn't filter by lifecycleStatus, so a record
  // that just left ACTIVE scope (trashed/archived) is forced to look
  // "resolved" here regardless of its needsReview/expiryStatus — it can no
  // longer represent open work once it's not the active record.
  private async syncWorkItem(propertyId: string, recordId: string): Promise<void> {
    try {
      const record = await this.get(propertyId, recordId, 'OWNER');
      const isActive = record.lifecycleStatus === 'ACTIVE';
      await syncPropertyRecordWorkItem(propertyId, {
        id: record.id,
        title: record.title,
        recordType: record.recordType,
        sensitivity: record.sensitivity,
        needsReview: isActive && record.needsReview,
        expiryStatus: isActive ? record.expiryStatus : null,
        effectiveTo: record.effectiveTo,
      });
    } catch (err) {
      logger.warn({ err, propertyId, recordId }, 'Home Operations record-review sync failed after a Home Records write');
    }
  }

  // Slice 4 (§8): "add OCR/full-text and structured search". Fire-and-forget
  // from create()/addVersion() — never awaited by the caller, so a slow or
  // failed AI call never adds latency to (or fails) the upload response.
  // Deliberately a lazy require, not a top-level import: documentIntelligence
  // .service.ts constructs its singleton eagerly and throws if GEMINI_API_KEY
  // is unset, which would otherwise break every caller of this file (Sale
  // Case, the Home Actions bridge, etc.) at module-load time in any
  // environment/test that doesn't set the key — this file has never
  // depended on that key before and shouldn't start requiring it just to
  // be imported.
  /** Full-text extraction for a version saved with deferTextExtraction, once the person has agreed to AI processing. */
  startTextExtraction(versionId: string, buffer: Buffer, mimeType: string): void {
    this.extractVersionText(versionId, buffer, mimeType);
  }

  private extractVersionText(versionId: string, buffer: Buffer, mimeType: string): void {
    void (async () => {
      try {
        const { documentIntelligenceService } = require('./documentIntelligence.service') as typeof import('./documentIntelligence.service');
        const result = await documentIntelligenceService.extractFullText(buffer, mimeType);
        if (!result?.text) return;
        await prisma.propertyRecordVersion.update({
          where: { id: versionId },
          data: { extractedText: result.text, textExtractedAt: new Date() },
        });
      } catch (err) {
        logger.warn({ err, versionId }, 'Full-text extraction failed; record remains searchable by title/description only');
      }
    })();
  }

  // Shared by assertEntityScope (link-creation guard) and get() (broken-link
  // health check on read) so both use one definition of "still resolves."
  private async entityExists(
    propertyId: string,
    entityType: PropertyRecordLinkEntityType,
    entityId: string,
  ): Promise<boolean> {
    const found = await (async () => {
      switch (entityType) {
        case 'HOME_EVENT': return prisma.homeEvent.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'INVENTORY_ITEM': return prisma.inventoryItem.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'MATERIAL_SPEC': return prisma.materialSpec.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'PROJECT': return prisma.projectRecord.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'WARRANTY': return prisma.warranty.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'INSURANCE_POLICY': return prisma.insurancePolicy.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'CLAIM': return prisma.claim.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'PERMIT': return prisma.propertyPermitRecord.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'PROPERTY_BRIEF': return prisma.propertyBrief.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'EXPENSE': return prisma.expense.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'HIDDEN_ASSET_MATCH_OUTCOME': return prisma.hiddenAssetMatchOutcome.findFirst({ where: { id: entityId, match: { propertyId } }, select: { id: true } });
        case 'PROJECT_PAYMENT': return prisma.projectPayment.findFirst({ where: { id: entityId, project: { propertyId } }, select: { id: true } });
        case 'PROJECT_CHANGE_ORDER': return prisma.projectChangeOrder.findFirst({ where: { id: entityId, project: { propertyId } }, select: { id: true } });
        case 'PROJECT_PROGRESS_LOG': return prisma.projectProgressLog.findFirst({ where: { id: entityId, project: { propertyId } }, select: { id: true } });
        case 'PROJECT_ISSUE': return prisma.projectIssue.findFirst({ where: { id: entityId, project: { propertyId } }, select: { id: true } });
        case 'PROJECT_ISSUE_NOTE': return prisma.projectIssueNote.findFirst({ where: { id: entityId, project: { propertyId } }, select: { id: true } });
        case 'PROPERTY_TAX_INTAKE': return prisma.propertyTaxDocumentIntake.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'PROPERTY_TAX_ASSESSMENT': return prisma.propertyTaxAssessmentRecord.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'PROPERTY_TAX_BILL': return prisma.propertyTaxBillRecord.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'PROPERTY_TAX_APPEAL_EVIDENCE': return prisma.propertyTaxAppealEvidence.findFirst({ where: { id: entityId, propertyId }, select: { id: true } });
        case 'HOME_SAVINGS_OPPORTUNITY_OUTCOME': return prisma.homeSavingsOpportunityOutcome.findFirst({ where: { id: entityId, opportunity: { propertyId } }, select: { id: true } });
        // OTHER has no canonical table to verify against; the caller-supplied
        // entityId is opaque and always treated as existing.
        case 'OTHER': return { id: entityId };
      }
    })();
    return Boolean(found);
  }

  private async assertEntityScope(
    propertyId: string,
    entityType: PropertyRecordLinkEntityType,
    entityId: string,
  ) {
    const exists = await this.entityExists(propertyId, entityType, entityId);
    if (!exists) {
      throw new APIError(
        'Linked entity was not found for this property or is not supported.',
        422,
        'PROPERTY_RECORD_LINK_SCOPE_INVALID',
      );
    }
  }
}

export const homeRecordsService = new HomeRecordsService();

/**
 * Link a Home Record to another entity inside the caller's transaction, idempotently (the same record, entity and purpose is one link). For a
 * workflow that must record the link atomically with its own write, such as an insurance binder attached to the policy it was bound to. The
 * record must belong to the property; the caller has already established that it is visible to the acting role.
 */
export async function linkRecordToEntityInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    propertyId: string;
    recordId: string;
    entityType: PropertyRecordLinkEntityType;
    entityId: string;
    purpose: PropertyRecordLinkPurpose;
    userId: string;
    label?: string | null;
  },
): Promise<void> {
  const record = await tx.propertyRecord.findFirst({
    where: { id: input.recordId, propertyId: input.propertyId, lifecycleStatus: { not: 'TRASHED' } },
    select: { id: true, currentVersionId: true },
  });
  if (!record) throw new APIError('Active record not found.', 404, 'PROPERTY_RECORD_NOT_FOUND');
  await tx.propertyRecordLink.upsert({
    where: { recordId_entityType_entityId_purpose: { recordId: input.recordId, entityType: input.entityType, entityId: input.entityId, purpose: input.purpose } },
    create: {
      recordId: input.recordId, versionId: record.currentVersionId, entityType: input.entityType, entityId: input.entityId,
      purpose: input.purpose, label: input.label ?? null, createdByUserId: input.userId,
    },
    update: {},
  });
}
