/**
 * Mobile Ask coverage manifest (docs/architecture/MOBILE_APP_IMPLEMENTATION_PLAN.md, Phase 2 §C).
 *
 * The denominator is the homeowner Ask operation registry (ASK_OPERATION_DEFINITIONS). For each operation the
 * manifest records two separate things:
 *  - `rendererReady` (computed): every block type the operation may return (`allowedBlockTypes`) is one the
 *    mobile build renders (`SUPPORTED_BLOCK_TYPES` in apps/mobile/src/ask/decode.ts). `missingBlockTypes` names
 *    the rest. This is a necessary condition, not proof that the operation works.
 *  - `verified` (entered by hand after checking the operation end to end on a device): the date each platform
 *    passed its read, input, confirmation, failure and recovery paths. Regeneration keeps these, and the
 *    `exclusion` and `notes` fields, and drops them only for an operation that left the registry.
 * Only an operation verified on both platforms counts toward the plan's milestones (`usable`).
 *
 * Regenerate from apps/backend:  npx ts-node --transpile-only scripts/mobile-op-coverage.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASK_OPERATION_DEFINITIONS } from '../src/services/ask/askOperationRegistry';

export const MANIFEST_PATH = join(__dirname, '../../mobile/docs/mobile-op-coverage.json');
const DECODE_PATH = join(__dirname, '../../mobile/src/ask/decode.ts');

type Verified = { ios: string | null; android: string | null };
export interface CoverageEntry {
  operationId: string;
  family: string;
  safetyClass: string;
  allowedBlockTypes: string[];
  missingBlockTypes: string[];
  rendererReady: boolean;
  verified: Verified;
  exclusion: string | null;
  notes: string | null;
}
export interface CoverageManifest {
  denominator: string;
  summary: { operations: number; excluded: number; rendererReady: number; usable: number; usablePercent: number };
  mobileBlockTypes: string[];
  operations: CoverageEntry[];
}

/** The block types the mobile build renders, read from its decoder so the two can never disagree. */
export function mobileBlockTypes(source = readFileSync(DECODE_PATH, 'utf8')): string[] {
  const match = /SUPPORTED_BLOCK_TYPES = \[([\s\S]*?)\] as const/.exec(source);
  if (!match) throw new Error('SUPPORTED_BLOCK_TYPES not found in apps/mobile/src/ask/decode.ts');
  return [...match[1].matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]).sort();
}

export function buildMobileOpCoverage(previous: CoverageManifest | null, supported = mobileBlockTypes()): CoverageManifest {
  const kept = new Map((previous?.operations ?? []).map((entry) => [entry.operationId, entry]));
  const supportedSet = new Set(supported);
  const operations: CoverageEntry[] = Object.values(ASK_OPERATION_DEFINITIONS)
    .map((definition) => {
      const allowed = [...new Set(definition.allowedBlockTypes as string[])].sort();
      const missing = allowed.filter((type) => !supportedSet.has(type));
      const earlier = kept.get(definition.operationId);
      return {
        operationId: definition.operationId,
        family: definition.family,
        safetyClass: definition.safetyClass,
        allowedBlockTypes: allowed,
        missingBlockTypes: missing,
        rendererReady: missing.length === 0,
        verified: earlier?.verified ?? { ios: null, android: null },
        exclusion: earlier?.exclusion ?? null,
        notes: earlier?.notes ?? null,
      };
    })
    .sort((a, b) => a.operationId.localeCompare(b.operationId));
  const counted = operations.filter((entry) => !entry.exclusion);
  const usable = counted.filter((entry) => entry.rendererReady && entry.verified.ios && entry.verified.android).length;
  return {
    denominator: 'ASK_OPERATION_DEFINITIONS (homeowner Ask operation registry), less entries with an exclusion',
    summary: {
      operations: operations.length,
      excluded: operations.length - counted.length,
      rendererReady: counted.filter((entry) => entry.rendererReady).length,
      usable,
      usablePercent: counted.length ? Math.round((usable / counted.length) * 1000) / 10 : 0,
    },
    mobileBlockTypes: supported,
    operations,
  };
}

export function readManifest(): CoverageManifest | null {
  try { return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as CoverageManifest; } catch { return null; }
}

if (require.main === module) {
  const manifest = buildMobileOpCoverage(readManifest());
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  const { operations, rendererReady, usable, usablePercent } = manifest.summary;
  process.stdout.write(`${operations} operations: ${rendererReady} renderer-ready, ${usable} verified on both platforms (${usablePercent}%).\n`);
}
