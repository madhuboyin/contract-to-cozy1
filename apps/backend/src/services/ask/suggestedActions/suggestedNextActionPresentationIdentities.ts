// Plan §7.3: result-card and block actions publish the same semantic identity fields to response finalization even though they
// stay rendered in their richer surface. They never become follow-up candidates; their identities only suppress an equivalent
// compact action before the response is persisted.
//
// Only a rich item action that declares a registered `outcomeKey` publishes an identity: without it the semantic key cannot be
// formed, and the plan forbids inferring an outcome from label or message.
import { suggestedNextActionSemanticKey } from './suggestedNextActionIdentity';
import { isRegisteredOutcome } from './suggestedNextActionRegistry';
import { SUGGESTED_NEXT_ACTION_INTERACTION_TYPES } from '../../../productFramework/ask/ask.contract';

type Json = unknown;

const COMPACT_INTERACTIONS = new Set<string>(SUGGESTED_NEXT_ACTION_INTERACTION_TYPES);
const MAX_DEPTH = 6;
const MAX_NODES = 2000;

/**
 * A response-level structured action is already the contextual next-action surface for that result. Only actions owned directly by a
 * top-level presentation block qualify: an action nested on a list item, table row or other record is a control for that record, not a
 * replacement for continuing the conversation after the whole answer. Nested controls still publish identities through
 * collectPresentationIdentities, so an equivalent compact action is deduplicated without suppressing the rest of the governed row.
 *
 * This deliberately reads only declared action metadata; labels and messages are never used to infer intent.
 */
export function hasContextualPresentationActions(blocks: readonly Json[]): boolean {
  return blocks.some((block) => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return false;
    const record = block as Record<string, Json>;
    return Array.isArray(record.actions) && record.actions.some((action) => {
      const candidate = action as Record<string, Json> | null;
      return Boolean(candidate
        && typeof candidate.operationId === 'string'
        && typeof candidate.interactionType === 'string'
        && COMPACT_INTERACTIONS.has(candidate.interactionType));
    });
  });
}

export function collectPresentationIdentities(blocks: readonly Json[], propertyId: string | null): Set<string> {
  const identities = new Set<string>();
  let visited = 0;
  const walk = (node: Json, depth: number): void => {
    if (depth > MAX_DEPTH || visited >= MAX_NODES || !node || typeof node !== 'object') return;
    visited += 1;
    if (Array.isArray(node)) { for (const entry of node) walk(entry, depth + 1); return; }
    const record = node as Record<string, Json>;
    const parentEntityType = typeof record.entityType === 'string' ? record.entityType : null;
    const parentEntityId = typeof record.id === 'string' ? record.id : null;
    if (Array.isArray(record.actions)) {
      for (const action of record.actions) {
        const a = action as Record<string, Json> | null;
        if (!a || typeof a.operationId !== 'string' || typeof a.outcomeKey !== 'string' || typeof a.interactionType !== 'string') continue;
        if (!COMPACT_INTERACTIONS.has(a.interactionType) || !isRegisteredOutcome(a.operationId, a.outcomeKey)) continue;
        // Item actions inherit their enclosing entity. Response-level actions
        // are intentionally entity-less unless they explicitly own a complete
        // entity pair. Never infer scope from labels, messages, or action ids.
        const actionEntityType = typeof a.entityType === 'string' ? a.entityType : null;
        const actionEntityId = typeof a.entityId === 'string' ? a.entityId : null;
        const hasActionEntity = Boolean(actionEntityType && actionEntityId);
        const hasParentEntity = Boolean(parentEntityType && parentEntityId);
        const entityType = hasActionEntity ? actionEntityType : hasParentEntity ? parentEntityType : null;
        const entityId = hasActionEntity ? actionEntityId : hasParentEntity ? parentEntityId : null;
        identities.add(suggestedNextActionSemanticKey({
          operationId: a.operationId, interactionType: a.interactionType as 'CONVERSATION_CONTINUE' | 'MUTATE_RECORD' | 'START_WORKFLOW',
          propertyId, entityType, entityId, outcomeKey: a.outcomeKey,
        }));
      }
    }
    for (const value of Object.values(record)) walk(value, depth + 1);
  };
  walk(blocks, 0);
  return identities;
}

/**
 * The words of every button the answer already shows. Owner decision 2026-12-30: a suggestion that repeats one word for word is dropped even when the
 * button carries no registered outcome, and "Ask next" may then show fewer than four. Only the exact label or question counts; meaning is never guessed.
 */
export function collectPresentedActionTexts(blocks: readonly Json[], key: (text: string) => string): Set<string> {
  const texts = new Set<string>();
  let visited = 0;
  const add = (action: Json) => {
    if (!action || typeof action !== 'object') return;
    const { label, message } = action as Record<string, Json>;
    for (const text of [label, message]) if (typeof text === 'string' && key(text)) texts.add(key(text));
  };
  const walk = (node: Json, depth: number): void => {
    if (depth > MAX_DEPTH || visited >= MAX_NODES || !node || typeof node !== 'object') return;
    visited += 1;
    if (Array.isArray(node)) { for (const entry of node) walk(entry, depth + 1); return; }
    const record = node as Record<string, Json>;
    if (Array.isArray(record.actions)) record.actions.forEach(add);
    add(record.cta);
    for (const value of Object.values(record)) walk(value, depth + 1);
  };
  walk(blocks, 0);
  return texts;
}
