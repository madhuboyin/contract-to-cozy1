import { createHash, randomUUID } from 'crypto';
import type { MobileAskOperation } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { APIError } from '../../middleware/error.middleware';
import { resolvePropertyAccess } from '../propertyAccess.service';
import { visibleRecordWhere } from '../homeRecordsAccess';
import type { MobileOperationStatus, MobileRecovery, MobileRecoveryTarget } from './mobileRecovery.contract';

const missing = () => new APIError('Operation or resource unavailable.', 404, 'ASK_MOBILE_NOT_FOUND');
const conflict = () => new APIError('Reload the current resource before continuing.', 409, 'ASK_MOBILE_CONFLICT');
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
// A reservation still PENDING after this long is treated as abandoned (process died or the
// connection closed before the response finished). Its outcome is reported as UNKNOWN.
export const STALE_OPERATION_MS = 120_000;
/** Routes on an existing execution that create a new execution rather than editing it. */
const createsExecution = (route: string) => /\/(retry|regenerate)$/.test(route);

// Order-independent JSON objects, ordered arrays, exact uploaded bytes. Store the digest only.
export function fingerprint(value: unknown): string {
  return hash(JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
}

async function authorize(userId: string, propertyId: string | null, contributor = false) {
  if (!propertyId) return;
  const access = await resolvePropertyAccess(userId, propertyId);
  if (!access || (contributor && access.role === 'VIEWER')) throw missing();
  return access.role;
}

// Return only an opaque revision and scope. Domain reads still own visibility,
// redaction and presentation of the actual result.
export async function currentTarget(userId: string, kind: MobileRecoveryTarget, id: string) {
  let propertyId: string | null = null;
  let facts: unknown;
  switch (kind) {
    case 'execution': {
      const row = await prisma.askExecution.findFirst({ where: { id, userId },
        select: { updatedAt: true, propertyId: true, status: true, contextVersion: true } });
      if (!row) throw missing();
      propertyId = row.propertyId;
      facts = row;
      break;
    }
    case 'intake': {
      const row = await prisma.propertyRecord.findUnique({ where: { id },
        select: { propertyId: true, currentVersionId: true, updatedAt: true, visibility: true, lifecycleStatus: true } });
      if (!row || row.lifecycleStatus === 'TRASHED') throw missing();
      propertyId = row.propertyId;
      const role = await authorize(userId, propertyId, true);
      if (!role || (visibleRecordWhere(role).visibility && row.visibility !== 'HOUSEHOLD')) throw missing();
      facts = row;
      break;
    }
    case 'attachment': {
      const row = await prisma.askChatAttachment.findFirst({ where: { id, userId, endedAt: null },
        select: { scopeKind: true, scopeId: true, state: true, promotedRecordId: true } });
      if (!row) throw missing();
      if (row.scopeKind === 'PROPERTY') propertyId = row.scopeId;
      else await currentTarget(userId, 'candidate', row.scopeId);
      facts = row;
      break;
    }
    case 'candidate': {
      const row = await prisma.candidateProperty.findFirst({ where: { id, userId },
        select: { status: true, updatedAt: true, promotedPropertyId: true } });
      if (!row) throw missing();
      propertyId = row.promotedPropertyId;
      facts = row;
      break;
    }
    default: throw missing();
  }
  if (kind !== 'intake') await authorize(userId, propertyId);
  return { propertyId, revision: fingerprint([kind, id, facts]) };
}

export async function operationStatus(userId: string, operationId: string): Promise<MobileOperationStatus> {
  const row = await prisma.mobileAskOperation.findUnique({ where: { userId_operationId: { userId, operationId } } });
  if (!row) throw missing();
  const target = row.route.split(':')[0] as MobileRecoveryTarget;
  await authorize(userId, row.propertyId, target === 'intake');
  let id = row.resultId ?? row.targetId;
  // A process can die after the canonical insert but before the HTTP receipt.
  if (target === 'execution' && !row.resultId && (!row.targetId || createsExecution(row.route))) {
    const execution = await prisma.askExecution.findUnique({
      where: { userId_clientRequestId: { userId, clientRequestId: operationId } }, select: { id: true },
    });
    if (execution) id = execution.id;
  }
  let revision: string | null = null;
  if (id) {
    try {
      revision = (await currentTarget(userId, target, id)).revision;
    } catch (e) {
      // Never disclose a reserved upload ID before its canonical resource exists.
      if (!(e instanceof APIError) || row.state === 'ACCEPTED' || row.targetId) throw e;
      id = null;
    }
  }
  const stale = row.state === 'PENDING' && Date.now() - row.createdAt.getTime() > STALE_OPERATION_MS;
  let state = stale ? 'UNKNOWN' : row.state as MobileOperationStatus['state'];
  // A committed domain receipt outranks an interrupted HTTP response. A claim alone
  // never proves completion. The normal Ask reconciliation path owns uncertain effects.
  if (id && target === 'execution' && row.route.endsWith('/confirm')) {
    const receipt = await prisma.askConfirmationReceipt.findUnique({
      where: { executionId_idempotencyKey: { executionId: id, idempotencyKey: operationId } },
      select: { status: true, outcomeUnknownAt: true },
    });
    if (receipt?.status === 'COMPLETED') state = 'ACCEPTED';
    else if (receipt?.status === 'FAILED') state = 'REJECTED';
    else if (receipt?.status === 'CLAIMED') state = receipt.outcomeUnknownAt || stale ? 'UNKNOWN' : 'PENDING';
  }
  if (id && target === 'execution' && row.route.endsWith('/captures')) {
    const capture = await prisma.askCaptureReceipt.findUnique({
      where: { executionId_idempotencyKey: { executionId: id, idempotencyKey: operationId } },
      select: { contextVersion: true },
    });
    if (capture?.contextVersion) state = 'ACCEPTED';
  }
  return { operationId, target, resourceId: id, revision, httpStatus: row.httpStatus, state };
}

type RequestBinding = {
  userId: string; kind: MobileRecoveryTarget; path: string; targetId: string | null;
  propertyId: string | null; recovery: MobileRecovery; body: Record<string, unknown>;
  file?: { buffer: Buffer; originalname: string; mimetype: string };
};

export async function reserveOperation(input: RequestBinding) {
  const { userId, kind, targetId, recovery, body, file } = input;
  const { operationId, expectedRevision } = recovery;
  const route = kind + ':' + input.path;
  const digest = fingerprint([userId, route, targetId, input.propertyId, expectedRevision, body,
    file && [file.originalname, file.mimetype, hash(file.buffer)]]);
  const where = { userId_operationId: { userId, operationId } };
  const existing = async () => {
    const row = await prisma.mobileAskOperation.findUnique({ where });
    if (row && row.fingerprint !== digest) throw conflict();
    return row;
  };
  if (await existing()) return null;
  const current = targetId ? await currentTarget(userId, kind, targetId) : undefined;
  if (current?.revision !== expectedRevision) throw conflict();
  if (current?.propertyId && input.propertyId && current.propertyId !== input.propertyId) throw conflict();
  const propertyId = current?.propertyId ?? input.propertyId;
  await authorize(userId, propertyId, kind === 'intake');
  const resultId = file ? randomUUID() : null;
  for (let attempt = 0; ; attempt++) {
    try {
      const row = await prisma.mobileAskOperation.create({ data: {
        userId, operationId, route, propertyId, fingerprint: digest, targetId, resultId,
        revisionClaim: expectedRevision ?? null,
      } });
      // A different claimant can finish between our snapshot and our insert.
      // Re-read after winning the unique claim. Keep domain CAS/confirmation checks
      // in the actual write path for edits made by other clients.
      if (targetId) {
        try {
          if ((await currentTarget(userId, kind, targetId)).revision !== expectedRevision) throw conflict();
        } catch (error) {
          await recordOutcome(row, error instanceof APIError ? error.statusCode : 500);
          throw error;
        }
      }
      return row;
    } catch (err) {
      if ((err as {code?: string}).code !== 'P2002') throw err;
      if (await existing()) return null;
      // The revision is held by another operation. Release it only if that operation was
      // abandoned, then try once more; a live claim is a genuine concurrent edit.
      if (attempt === 0 && expectedRevision && await releaseStaleClaim(expectedRevision)) continue;
      throw conflict();
    }
  }
}

async function releaseStaleClaim(revision: string) {
  const released = await prisma.mobileAskOperation.updateMany({
    where: { revisionClaim: revision, state: 'PENDING', createdAt: { lt: new Date(Date.now() - STALE_OPERATION_MS) } },
    data: { revisionClaim: null, state: 'UNKNOWN' },
  });
  return released.count > 0;
}

export async function recordOutcome(row: MobileAskOperation, httpStatus: number, executionId?: string) {
  const state = httpStatus >= 500 ? 'UNKNOWN' : httpStatus >= 400 ? 'REJECTED' : 'ACCEPTED';
  await prisma.mobileAskOperation.update({
    where: { userId_operationId: { userId: row.userId, operationId: row.operationId } },
    data: { state, httpStatus, revisionClaim: null,
      // Starting, retrying or regenerating creates a new execution; record that one, not the prior target.
      ...(row.route.startsWith('execution:') && (!row.targetId || createsExecution(row.route)) && executionId ? { resultId: executionId } : {}) },
  });
}
