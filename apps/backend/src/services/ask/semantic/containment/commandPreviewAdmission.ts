/**
 * ASK_COZY_CROSS_DOMAIN_SEMANTIC_ARCHITECTURE_FRD.md — FR-CAP-4 / §18 Phase 1
 *
 * Command Candidate Preview Admission Gate:
 * Requires semantic job, target entity, parameters, and required slots to
 * validate before any uncertified command candidate opens a confirmation preview.
 * If validation fails, downgrades the preview into a safe NEEDS_CLARIFICATION
 * response so no unverified command confirmation card can be shown.
 */

import { getAskDomainCommandByOperation } from '../../askDomainCommandRegistry';
import type { AskEntityResolutionResult } from '../../askEntityResolution';
import type { AskOperationId, AskOperationResult } from '../../askOperationRegistry';

export const ASK_COMMAND_PREVIEW_ADMISSION_VERSION = '1.0.0' as const;

export interface CommandPreviewAdmissionInput {
  readonly operationId: AskOperationId;
  readonly message: string;
  readonly routedDeterministically: boolean;
  readonly operationConfirmedByUser: boolean;
  readonly entityResolution?: AskEntityResolutionResult | null;
  readonly result: AskOperationResult;
}

export interface CommandPreviewAdmissionVerdict {
  readonly admitted: boolean;
  readonly applicable: boolean;
  readonly reasonCode:
    | 'NOT_A_COMMAND_PREVIEW'
    | 'CERTIFIED_OR_USER_CONFIRMED_COMMAND'
    | 'COMMAND_PREVIEW_ADMITTED'
    | 'COMMAND_JOB_UNREGISTERED'
    | 'COMMAND_TARGET_ENTITY_UNRESOLVED'
    | 'COMMAND_REQUIRED_SLOTS_MISSING'
    | 'COMMAND_PARAMETERS_INVALID';
  readonly missingSlots: readonly string[];
}

const UNSAFE_PARAMETER_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'rawWhere', 'prismaWhere']);

function hasValidCommandParameters(result: AskOperationResult): boolean {
  const confirmationParams = (result.confirmation as { parameters?: unknown } | null | undefined)?.parameters;
  const topParams = result.parameters;
  const candidate = confirmationParams ?? topParams;
  if (candidate === undefined || candidate === null) return false;
  if (typeof candidate !== 'object' || Array.isArray(candidate)) return false;
  const keys = Object.keys(candidate as Record<string, unknown>);
  if (keys.some((key) => UNSAFE_PARAMETER_KEYS.has(key))) return false;
  return true;
}

/** "inventory_itemId" (the entity resolver's slot spelling) -> "inventoryItemId" (the handler's parameter spelling). */
function slotParameterKey(slot: string): string {
  return slot.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

/**
 * The entity resolver only matches words in the message (MENTION_ONLY); the handler then does the authorized lookup. When the
 * preview's own parameters carry the resolved id for that slot, the handler found the record and the slot is filled
 * (browser run 2026-12-13: "replace my furnace" was blocked with "Needed details: inventory_itemId" though the furnace resolved).
 */
function resultCarriesSlot(result: AskOperationResult, slot: string): boolean {
  // "maintenance_taskId" is carried as maintenanceTaskId, or as taskId inside the preview's own record (maintenanceUpdate.taskId); "reschedule the
  // chimney sweep to may" matched its task but was blocked as missing one (browser re-run 2026-12-13).
  const keys = new Set([slotParameterKey(slot), slot.includes('_') ? slot.slice(slot.indexOf('_') + 1) : slot]);
  const roots = [result.parameters, (result.confirmation as { parameters?: unknown } | null | undefined)?.parameters];
  const visit = (value: unknown, depth: number): boolean => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 2) return false;
    for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
      if (keys.has(entryKey) && typeof entryValue === 'string' && entryValue.trim()) return true;
      if (visit(entryValue, depth + 1)) return true;
    }
    return false;
  };
  return roots.some((root) => visit(root, 0));
}

/** The parameter that names the one record a command's preview acts on, by the command's artifact type. */
const ARTIFACT_TARGET_SLOT: Readonly<Record<string, string>> = Object.freeze({
  INVENTORY_ITEM: 'inventoryItemId',
  INVENTORY_ROOM: 'inventoryRoomId',
});

const SLOT_DESCRIPTIONS: Readonly<Record<string, string>> = Object.freeze({
  propertyId: 'which home this is for',
  inventoryItemId: 'which recorded item you mean',
  maintenanceTaskId: 'which task you mean',
  quoteId: 'which quote you mean',
  decisionThreadId: 'which decision you mean',
});

/** Homeowner wording for a missing slot; never the internal field name. */
export function describeMissingCommandSlot(slot: string): string {
  return SLOT_DESCRIPTIONS[slotParameterKey(slot)] ?? 'a few more details';
}

function extractMissingCommandSlots(
  entityResolution: AskEntityResolutionResult | null | undefined,
  result: AskOperationResult,
): string[] {
  const missing: string[] = [];
  const entityMissing = (entityResolution as { missingSlots?: readonly string[] } | null | undefined)?.missingSlots ?? [];
  for (const slot of entityMissing) {
    if (slot && !missing.includes(slot) && !resultCarriesSlot(result, slot)) missing.push(slot);
  }
  const paramMissing = (result.parameters as { missingRequiredSlots?: readonly string[] } | undefined)?.missingRequiredSlots ?? [];
  for (const slot of paramMissing) {
    if (slot && !missing.includes(slot)) missing.push(slot);
  }
  return missing;
}

/**
 * Evaluates whether a command candidate that wants to open a confirmation preview
 * has validated semantic job, target entity, parameters, and required slots.
 */
export function validateCommandPreviewAdmission(
  input: CommandPreviewAdmissionInput,
): CommandPreviewAdmissionVerdict {
  const delegatedHvacStart = input.operationId === 'REPLACEMENT_GUIDANCE'
    && Boolean((input.result.parameters as { hvacDecisionStart?: unknown } | undefined)?.hvacDecisionStart);
  const commandDef = getAskDomainCommandByOperation(delegatedHvacStart ? 'HVAC_DECISION_START' : input.operationId);
  const opensPreview = input.result.status === 'NEEDS_CONFIRMATION' || Boolean(input.result.confirmation);

  if (!commandDef && !opensPreview) {
    return {
      admitted: true,
      applicable: false,
      reasonCode: 'NOT_A_COMMAND_PREVIEW',
      missingSlots: [],
    };
  }

  if (!opensPreview) {
    return {
      admitted: true,
      applicable: false,
      reasonCode: 'NOT_A_COMMAND_PREVIEW',
      missingSlots: [],
    };
  }

  // Certified deterministic command routes or explicit user-confirmed command launches
  // still require a registered domain command and valid parameter envelope.
  if (!commandDef || !commandDef.id || !commandDef.artifactType) {
    return {
      admitted: false,
      applicable: true,
      reasonCode: 'COMMAND_JOB_UNREGISTERED',
      missingSlots: [],
    };
  }

  const missingSlots = extractMissingCommandSlots(input.entityResolution, input.result);
  if (missingSlots.length > 0) {
    return {
      admitted: false,
      applicable: true,
      reasonCode: 'COMMAND_REQUIRED_SLOTS_MISSING',
      missingSlots,
    };
  }

  if (!hasValidCommandParameters(input.result)) {
    return {
      admitted: false,
      applicable: true,
      reasonCode: 'COMMAND_PARAMETERS_INVALID',
      missingSlots: [],
    };
  }

  if (input.routedDeterministically || input.operationConfirmedByUser) {
    return {
      admitted: true,
      applicable: true,
      reasonCode: 'CERTIFIED_OR_USER_CONFIRMED_COMMAND',
      missingSlots: [],
    };
  }

  // Uncertified command candidate: must have resolved target entity (or NOT_REQUIRED when property/account-scoped)
  const entityOutcome = input.entityResolution?.outcome;
  // The resolver matches words only; the handler does the authorized lookup. A preview whose own parameters carry the id of the record it
  // acts on found that record (browser run 2026-12-16: "Delete Test wine cooler RI-10 from my inventory" was blocked though the item resolved).
  const handlerResolvedTarget = ARTIFACT_TARGET_SLOT[commandDef.artifactType]
    ? resultCarriesSlot(input.result, ARTIFACT_TARGET_SLOT[commandDef.artifactType])
    : false;
  if (handlerResolvedTarget) {
    return { admitted: true, applicable: true, reasonCode: 'COMMAND_PREVIEW_ADMITTED', missingSlots: [] };
  }
  if (
    entityOutcome === 'MISSING'
    || entityOutcome === 'AMBIGUOUS'
    || (entityOutcome === undefined && commandDef.authorization === 'PROPERTY_ROLE')
  ) {
    return {
      admitted: false,
      applicable: true,
      reasonCode: 'COMMAND_TARGET_ENTITY_UNRESOLVED',
      missingSlots: [],
    };
  }

  return {
    admitted: true,
    applicable: true,
    reasonCode: 'COMMAND_PREVIEW_ADMITTED',
    missingSlots: [],
  };
}

/**
 * Enforces FR-CAP-4 on an operation result before a confirmation preview is returned.
 */
export function gateUncertifiedCommandPreview(input: CommandPreviewAdmissionInput): {
  readonly result: AskOperationResult;
  readonly verdict: CommandPreviewAdmissionVerdict;
} {
  const verdict = validateCommandPreviewAdmission(input);
  if (verdict.admitted) {
    return { result: input.result, verdict };
  }

  const slotWords = [...new Set(verdict.missingSlots.map(describeMissingCommandSlot))];
  const slotDetail = slotWords.length > 0
    ? ` Tell me ${slotWords.join(' and ')}.`
    : '';
  return {
    verdict,
    result: {
      status: 'NEEDS_CLARIFICATION',
      reasonCode: 'ASK_COMMAND_PREVIEW_ADMISSION_BLOCKED',
      confirmation: undefined,
      captureRequests: [],
      suggestions: [],
      parameters: {
        ...(input.result.parameters ?? {}),
        commandPreviewAdmission: {
          version: ASK_COMMAND_PREVIEW_ADMISSION_VERSION,
          admitted: false,
          reasonCode: verdict.reasonCode,
          missingSlots: verdict.missingSlots,
        },
      },
      blocks: [{
        type: 'SUMMARY',
        id: 'command-preview-admission-clarify',
        title: 'I need one more detail before preparing that change',
        body: `I couldn’t verify the exact home record and details for that action, so I haven’t opened a confirmation preview or changed anything.${slotDetail}`,
        tone: 'CAUTION',
        actions: [],
      }],
    },
  };
}
