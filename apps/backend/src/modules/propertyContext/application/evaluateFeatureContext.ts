import { createHash } from 'node:crypto';
import { z } from 'zod';
import { resolvePropertyAccess, ROLE_RANK } from '../../../services/propertyAccess.service';
import {
  propertyContextFeatureEvaluationDurationSeconds,
  propertyContextFeatureEvaluationsTotal,
} from '../../../lib/metrics';
import { getCaptureDefinition } from '../catalog/captureRegistry';
import { getFactDefinition, isFactApplicable } from '../catalog/factCatalog';
import {
  type DeclarativeCondition,
  type FactRequirementDefinition,
  getFeatureContextRequirement,
} from '../catalog/featureRequirementRegistry';
import type {
  EvaluatedContextRequirement,
  FeatureContextEvaluation,
  PropertyContextSnapshot,
  PropertyFact,
} from '../domain/contracts';
import { getPropertyContext } from './getPropertyContext';
import { resolveRelationalCaptureSchema } from './relationalCaptureAdapters';

export const evaluateFeatureContextInputSchema = z.object({
  featureKey: z.string().trim().min(1).max(100).transform((value) => value.toUpperCase()),
  operationKey: z.string().trim().min(1).max(100).transform((value) => value.toUpperCase()),
  operationInput: z.record(z.string(), z.unknown()).optional(),
});

export type EvaluateFeatureContextInput = z.infer<typeof evaluateFeatureContextInputSchema>;

const REQUIRED_CLASSIFICATION_RANK: Record<EvaluatedContextRequirement['classification'], number> = {
  REQUIRED_SAFETY: 0,
  REQUIRED_APPLICABILITY: 1,
  REQUIRED_CALCULATION: 2,
  ENHANCEMENT_ACCURACY: 3,
};

function applyRequirementPolicy(requirement: EvaluatedContextRequirement): EvaluatedContextRequirement {
  if (!requirement.classification.startsWith('REQUIRED_')) return requirement;
  return {
    ...requirement,
    // Required safety, applicability, and calculation facts may never be
    // bypassed with an unresolved "not sure" value.
    capture: { ...requirement.capture, allowNotSure: false },
  };
}

export function selectedItemCoverageEvidenceState(item: {
  itemWarrantyIds?: unknown[];
  insurancePolicyId?: unknown;
  coverageEvidenceStatus?: unknown;
}): PropertyFact['state'] {
  if (item.itemWarrantyIds?.length || item.insurancePolicyId) return 'KNOWN';
  // "Not sure" is an explicit unknown, not evidence that coverage exists or
  // does not exist. Keep the inline capture available so the homeowner can
  // resolve or intentionally defer the question without creating a false gap.
  return item.coverageEvidenceStatus === 'NONE' ? 'KNOWN' : 'UNKNOWN';
}

function conditionMatches(condition: DeclarativeCondition | undefined, context: PropertyContextSnapshot): boolean {
  if (!condition) return true;
  const fact = context.facts[condition.factKey];
  if (!fact || fact.state !== 'KNOWN') return false;
  return condition.operator === 'EQUALS' ? fact.value === condition.value : fact.value !== condition.value;
}

function operationInputMatches(
  condition: FactRequirementDefinition['operationInputWhen'],
  operationInput: Record<string, unknown> | undefined,
): boolean {
  if (!condition) return true;
  const actual = operationInput?.[condition.key];
  if (condition.operator === 'EQUALS') return actual === condition.value;
  if (!Array.isArray(condition.value)) return false;
  const expected = condition.value;
  if (condition.operator === 'IN') return expected.includes(actual as never);
  return Array.isArray(actual) && actual.some((value) => expected.includes(value as never));
}

function requirementState(
  requirement: FactRequirementDefinition,
  fact: PropertyFact | undefined,
  operationInput?: Record<string, unknown>,
): PropertyFact['state'] {
  if (requirement.alwaysCapture) {
    if (fact?.state === 'CONFLICTED') return 'CONFLICTED';
    return fact?.state === 'KNOWN' ? 'STALE' : (fact?.state ?? 'UNKNOWN');
  }
  if (!fact) return 'UNKNOWN';
  if (fact.state === 'CONFLICTED') {
    // Collection conflicts are scoped to the selected relational record. A
    // conflict on policy A must not block a claim explicitly filed against
    // clean policy B. With no selected record, fail closed.
    const selectedEntityId = typeof operationInput?.insurancePolicyId === 'string'
      ? operationInput.insurancePolicyId
      : typeof operationInput?.warrantyId === 'string'
        ? operationInput.warrantyId
        : null;
    if (!selectedEntityId) return 'CONFLICTED';
    const selectedIsConflicted = (fact.conflicts ?? []).some((conflict) =>
      conflict.affectedEntityIds.includes(selectedEntityId));
    if (selectedIsConflicted) return 'CONFLICTED';
    // Continue evaluating the otherwise-known collection for the selected
    // clean record.
  } else if (fact.state !== 'KNOWN') return fact.state;
  let collectionValue = fact.value;
  if (requirement.collectionPredicate === 'ACTIVE_DATE_RANGE' && Array.isArray(collectionValue)) {
    const now = Date.now();
    collectionValue = collectionValue.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      const { startDate, expiryDate } = item as { startDate?: unknown; expiryDate?: unknown };
      if (typeof startDate !== 'string' || typeof expiryDate !== 'string') return false;
      const start = new Date(startDate).getTime();
      const expiry = new Date(expiryDate).getTime();
      return Number.isFinite(start) && Number.isFinite(expiry) && start <= now && expiry >= now;
    });
  }
  if (requirement.collectionPredicate === 'SELECTED_ITEM_LIFECYCLE_INCOMPLETE') {
    if (!Array.isArray(collectionValue)) return 'UNKNOWN';
    const itemId = operationInput?.inventoryItemId;
    if (typeof itemId !== 'string' || !itemId.trim()) return 'KNOWN';
    const item = collectionValue.find((candidate) => candidate && typeof candidate === 'object'
      && (candidate as { id?: unknown }).id === itemId) as { condition?: unknown; purchasedOn?: unknown } | undefined;
    if (!item) return 'UNKNOWN';
    const hasCondition = typeof item.condition === 'string' && item.condition !== 'UNKNOWN';
    const hasLifecycleDate = typeof item.purchasedOn === 'string';
    return hasCondition && hasLifecycleDate ? 'KNOWN' : 'UNKNOWN';
  }
  if (requirement.collectionPredicate?.startsWith('SELECTED_ITEM_')) {
    if (!Array.isArray(collectionValue)) return 'UNKNOWN';
    const itemId = operationInput?.inventoryItemId;
    if (typeof itemId !== 'string' || !itemId.trim()) return 'UNKNOWN';
    const item = collectionValue.find((candidate) => candidate && typeof candidate === 'object'
      && (candidate as { id?: unknown }).id === itemId) as Record<string, unknown> | undefined;
    if (!item) return 'UNKNOWN';
    if (requirement.collectionPredicate === 'SELECTED_ITEM_CONFIRMATION_INCOMPLETE') {
      const inferred = item.verificationSource === 'PROPERTY_DETAILS'
        || (typeof item.sourceHash === 'string' && item.sourceHash.startsWith('RISK_REPORT_SYSTEM:'))
        || (Array.isArray(item.tags) && item.tags.includes('RISK_REPORT_INFERRED'));
      return !inferred || item.isVerified === true ? 'KNOWN' : 'UNKNOWN';
    }
    if (requirement.collectionPredicate === 'SELECTED_ITEM_COVERAGE_LIFECYCLE_INCOMPLETE') {
      if ((Array.isArray(item.itemWarrantyIds) && item.itemWarrantyIds.length > 0) || item.insurancePolicyId) return 'KNOWN';
      const hasCondition = typeof item.condition === 'string' && item.condition !== 'UNKNOWN';
      const hasLifecycleDate = typeof item.purchasedOn === 'string';
      return hasCondition && hasLifecycleDate ? 'KNOWN' : 'UNKNOWN';
    }
    if (requirement.collectionPredicate === 'SELECTED_ITEM_VALUE_INCOMPLETE') {
      if ((Array.isArray(item.itemWarrantyIds) && item.itemWarrantyIds.length > 0) || item.insurancePolicyId) return 'KNOWN';
      return (typeof item.replacementCostCents === 'number' && item.replacementCostCents > 0)
        || operationInput?.hasDisclosedEstimate === true
        ? 'KNOWN'
        : 'UNKNOWN';
    }
    if (requirement.collectionPredicate === 'SELECTED_ITEM_COVERAGE_EVIDENCE_INCOMPLETE') {
      // A coverage-card edit is allowed to reopen this canonical relational
      // capture even when the item already records "no coverage" or has a
      // linked record. The current value is prefilled by the adapter, so this
      // remains an explicit correction rather than treating known data as
      // missing in ordinary feature evaluations.
      if (operationInput?.editCoverageEvidence === true) return 'STALE';
      return selectedItemCoverageEvidenceState(item);
    }
  }
  if (requirement.collectionPredicate === 'INCLUDES_OPERATION_INPUT_VALUE') {
    const inputKey = requirement.collectionOperationInputKey;
    const expected = inputKey ? operationInput?.[inputKey] : undefined;
    if (expected === undefined || expected === null || expected === '') return 'KNOWN';
    if (!Array.isArray(collectionValue) || !collectionValue.includes(expected)) return 'UNKNOWN';
  }
  if (requirement.minimumItems !== undefined && (!Array.isArray(collectionValue) || collectionValue.length < requirement.minimumItems)) return 'UNKNOWN';
  if (requirement.acceptableStates.includes('VERIFIED') && !fact.verified) return 'UNKNOWN';
  if (requirement.acceptableStates.includes('FRESH') && fact.validUntil && new Date(fact.validUntil) <= new Date()) return 'STALE';
  return 'KNOWN';
}

async function evaluateRequirement(
  contractKey: string,
  requirement: FactRequirementDefinition,
  context: PropertyContextSnapshot,
  operationInput?: Record<string, unknown>,
): Promise<EvaluatedContextRequirement | null> {
  if (!conditionMatches(requirement.when, context)) return null;
  if (!operationInputMatches(requirement.operationInputWhen, operationInput)) return null;
  const state = requirementState(requirement, context.facts[requirement.factKey], operationInput);
  if (state === 'KNOWN') return null;
  const definition = getCaptureDefinition(requirement.captureKey);
  const {
    canonicalOwner: _canonicalOwner,
    answerBindings: _answerBindings,
    relationalAdapterKey: _relationalAdapterKey,
    relationalEntityInputKey: _relationalEntityInputKey,
    ...publicDefinition
  } = definition;
  const capture = definition.mode === 'RELATIONAL'
    ? { ...publicDefinition, ...(await resolveRelationalCaptureSchema(context.propertyId, definition, operationInput)) }
    : publicDefinition;
  const requirementId = createHash('sha256')
    .update(`${contractKey}:${requirement.factKey}:${requirement.captureKey}:${JSON.stringify(inputForRequirementId(operationInput))}`)
    .digest('hex')
    .slice(0, 24);
  return {
    requirementId,
    factKeys: definition.factKeys,
    classification: requirement.classification,
    state,
    reasonCode: requirement.reasonCode,
    capture,
    currentAnswer: definition.mode === 'STRUCTURED'
      ? Object.fromEntries(Object.entries(definition.answerBindings ?? {}).map(([answerKey, factKey]) => [
        answerKey,
        context.facts[factKey]?.value ?? null,
      ]))
      : definition.mode === 'RELATIONAL'
        ? null
        : { value: context.facts[requirement.factKey]?.value ?? null },
  };
}

// `skipFactKeys` only steers which question comes next, so it is excluded: a requirement keeps the same id as questions
// are skipped, and an answer captured for it is still validated against the live evaluation.
function inputForRequirementId(operationInput: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(operationInput ?? {})
    .filter(([key]) => key !== 'skipFactKeys')
    .sort(([left], [right]) => left.localeCompare(right)));
}

function skipFactKeysFrom(operationInput: Record<string, unknown> | undefined): Set<string> {
  const supplied = operationInput?.skipFactKeys;
  return new Set(Array.isArray(supplied) ? supplied.filter((key): key is string => typeof key === 'string') : []);
}

async function evaluateFeatureContextInternal(
  propertyId: string,
  userId: string,
  rawInput: EvaluateFeatureContextInput,
): Promise<FeatureContextEvaluation> {
  const input = evaluateFeatureContextInputSchema.parse(rawInput);
  const contract = getFeatureContextRequirement(input.featureKey, input.operationKey);
  const factKeys = [...contract.required, ...contract.enhancements]
    .flatMap((requirement) => [requirement.factKey, requirement.when?.factKey])
    .filter((key): key is string => Boolean(key));
  if (contract.notApplicableWhen) factKeys.push(contract.notApplicableWhen.factKey);
  const scopes = [...new Set(factKeys.map((key) => getFactDefinition(key).scope))];
  const [access, context] = await Promise.all([
    resolvePropertyAccess(userId, propertyId),
    getPropertyContext(propertyId, { userId }, { scopes }),
  ]);
  const contractKey = `${contract.featureKey}:${contract.operationKey}:${contract.policyVersion}`;
  // Area-capture contracts only: leave out facts that do not apply to this property and facts skipped this session. A
  // skipped fact is not treated as known; it is simply not the next question.
  const skipFactKeys = contract.areaCapture ? skipFactKeysFrom(input.operationInput) : new Set<string>();
  const editing = contract.areaCapture === true && input.operationInput?.edit === true;
  const selectable = (requirement: FactRequirementDefinition): boolean => !contract.areaCapture
    || (!skipFactKeys.has(requirement.factKey) && isFactApplicable(getFactDefinition(requirement.factKey), context.facts));
  const required = (await Promise.all(contract.required
    .filter(selectable)
    .sort((left, right) => left.priority - right.priority)
    .map((requirement) => evaluateRequirement(contractKey, requirement, context, input.operationInput))))
    .filter((value): value is EvaluatedContextRequirement => Boolean(value))
    .map(applyRequirementPolicy)
    .sort((left, right) => {
      const preferredCaptureKey = typeof input.operationInput?.preferredCaptureKey === 'string'
        ? input.operationInput.preferredCaptureKey
        : null;
      if (preferredCaptureKey) {
        if (left.capture.captureKey === preferredCaptureKey && right.capture.captureKey !== preferredCaptureKey) return -1;
        if (right.capture.captureKey === preferredCaptureKey && left.capture.captureKey !== preferredCaptureKey) return 1;
      }
      return REQUIRED_CLASSIFICATION_RANK[left.classification] - REQUIRED_CLASSIFICATION_RANK[right.classification];
    });
  const enhancements = (await Promise.all(contract.enhancements
    .filter(selectable)
    .sort((left, right) => left.priority - right.priority)
    // Editing an area asks about what is already recorded too, with its value filled in.
    .map((requirement) => evaluateRequirement(contractKey, editing ? { ...requirement, alwaysCapture: true } : requirement, context, input.operationInput))))
    .filter((value): value is EvaluatedContextRequirement => Boolean(value));
  const canWrite = Boolean(access && ROLE_RANK[access.role] >= ROLE_RANK.CONTRIBUTOR);
  const notApplicable = Boolean(contract.notApplicableWhen && conditionMatches(contract.notApplicableWhen, context));
  const conflict = required.some((requirement) => requirement.state === 'CONFLICTED');
  const readiness = !canWrite && required.length
    ? 'PERMISSION_REQUIRED'
    : notApplicable
      ? 'NOT_APPLICABLE'
      : conflict
        ? 'CONFLICT_REVIEW_REQUIRED'
        : required.length
          ? 'NEEDS_REQUIRED_CONTEXT'
          : enhancements.length
            ? 'READY_WITH_LIMITATIONS'
            : 'READY';
  const requirements = required.length ? [required[0]] : enhancements.length ? [enhancements[0]] : [];
  const usedFactKeys = factKeys.filter((key) => context.facts[key]?.state === 'KNOWN');
  return {
    propertyId,
    contextVersion: context.contextVersion,
    featureKey: contract.featureKey,
    operationKey: contract.operationKey,
    policyVersion: contract.policyVersion,
    readiness,
    reasonCodes: notApplicable && contract.notApplicableReasonCode
      ? [contract.notApplicableReasonCode]
      : requirements.map((requirement) => requirement.reasonCode),
    usedFactKeys: [...new Set(usedFactKeys)],
    requirements: readiness === 'PERMISSION_REQUIRED' ? requirements.map((requirement) => ({
      ...requirement,
      capture: { ...requirement.capture, actionKey: 'PERMISSION_REQUIRED' },
    })) : requirements,
    canExecute: readiness === 'READY' || readiness === 'READY_WITH_LIMITATIONS',
  };
}

export async function evaluateFeatureContext(
  propertyId: string,
  userId: string,
  rawInput: EvaluateFeatureContextInput,
): Promise<FeatureContextEvaluation> {
  // Parse before attaching labels so arbitrary invalid input can never create
  // unbounded metric cardinality.
  const input = evaluateFeatureContextInputSchema.parse(rawInput);
  getFeatureContextRequirement(input.featureKey, input.operationKey);
  const labels = { feature_key: input.featureKey, operation_key: input.operationKey };
  const stopTimer = propertyContextFeatureEvaluationDurationSeconds.startTimer(labels);
  try {
    const evaluation = await evaluateFeatureContextInternal(propertyId, userId, input);
    propertyContextFeatureEvaluationsTotal.inc({ ...labels, outcome: evaluation.readiness });
    return evaluation;
  } catch (error) {
    propertyContextFeatureEvaluationsTotal.inc({ ...labels, outcome: 'ERROR' });
    throw error;
  } finally {
    stopTimer();
  }
}
