import type { AskExecutionResponse, AskPresentationBlock } from './contracts';

/** Blocks this build renders natively (Phase 1 first set). Everything else gets the update notice. */
export const SUPPORTED_BLOCK_TYPES = ['SUMMARY', 'GROUPED_LIST', 'EVIDENCE', 'EMPTY_STATE', 'ERROR_STATE', 'BOUNDARY'] as const;
export type SupportedBlockType = (typeof SUPPORTED_BLOCK_TYPES)[number];
export type SupportedBlock = Extract<AskPresentationBlock, { type: SupportedBlockType }>;
export type AskAction = Extract<AskPresentationBlock, { type: 'SUMMARY' }>['actions'][number];

export interface DecodedAnswer {
  executionId: string;
  sessionId: string;
  question: string;
  status: string;
  blocks: SupportedBlock[];
  suggestions: string[];
  /** Server content this build cannot show or act on yet. */
  unsupported: { blockTypes: string[]; pendingKinds: string[] };
  raw: AskExecutionResponse;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const arr = (v: unknown): v is unknown[] => Array.isArray(v);

// Minimal structural checks: a block that claims a supported type but is malformed is treated as unknown.
const VALID: Record<SupportedBlockType, (b: Record<string, unknown>) => boolean> = {
  SUMMARY: b => str(b.title) && str(b.body) && arr(b.actions),
  GROUPED_LIST: b => str(b.title) && arr(b.sections) && b.sections.every(s => isObject(s) && str(s.title) && arr(s.items)),
  EVIDENCE: b => str(b.title) && arr(b.items),
  EMPTY_STATE: b => str(b.title) && str(b.body) && arr(b.actions),
  ERROR_STATE: b => str(b.title) && str(b.body) && arr(b.actions),
  BOUNDARY: b => str(b.title) && str(b.body) && arr(b.suggestions),
};

/**
 * Runtime decode of an execution response (plan Phase 1, "Permanent fallback"). Never trusts the static
 * type: an older build receiving newer payloads renders what it recognizes and reports the rest.
 * Returns null only when the response is not an execution at all.
 */
export function decodeExecution(raw: unknown): DecodedAnswer | null {
  if (!isObject(raw) || !str(raw.executionId) || !str(raw.sessionId) || !str(raw.status)) return null;
  const blocks: SupportedBlock[] = [];
  const unsupportedBlocks: string[] = [];
  for (const block of arr(raw.blocks) ? raw.blocks : []) {
    const type = isObject(block) && str(block.type) ? block.type : 'UNKNOWN';
    const check = VALID[type as SupportedBlockType];
    if (check && isObject(block) && str(block.id) && check(block)) blocks.push(block as unknown as SupportedBlock);
    else unsupportedBlocks.push(type);
  }
  // Pending interactions (clarification, confirmation, capture) arrive in Phase 2. Until then they are
  // shown as needing an update, and nothing that depends on them can be confirmed from this build.
  const pendingKinds: string[] = [];
  if (isObject(raw.clarification)) pendingKinds.push('CLARIFICATION');
  if (isObject(raw.confirmation)) pendingKinds.push('CONFIRMATION');
  if (arr(raw.captureRequests) && raw.captureRequests.length > 0) pendingKinds.push('CAPTURE');
  return {
    executionId: raw.executionId,
    sessionId: raw.sessionId,
    question: str(raw.question) ? raw.question : '',
    status: raw.status,
    blocks,
    suggestions: arr(raw.suggestions) ? raw.suggestions.filter(str).slice(0, 4) : [],
    unsupported: { blockTypes: unsupportedBlocks, pendingKinds },
    raw: raw as unknown as AskExecutionResponse,
  };
}

export type ActionSupport = { kind: 'prompt'; message: string } | { kind: 'unsupported'; reason: 'LINK' | 'WORKFLOW' | 'PENDING' };

/**
 * What a server action does on this build. Ask never opens desktop pages, so a link is never followed.
 * A plain follow-up question is sent as a new Ask message. Workflows and file intake come in Phase 2.
 */
export function actionSupport(action: AskAction, hasUnsupportedPending: boolean): ActionSupport {
  if (action.href) return { kind: 'unsupported', reason: 'LINK' };
  if (action.interactionType) return { kind: 'unsupported', reason: 'WORKFLOW' };
  if (hasUnsupportedPending && action.operationId) return { kind: 'unsupported', reason: 'PENDING' };
  if (action.message && action.message.trim()) return { kind: 'prompt', message: action.message.trim() };
  return { kind: 'unsupported', reason: 'WORKFLOW' };
}

/** Short homeowner-facing text for statuses that carry no blocks of their own. */
export function statusFallback(status: string): string | null {
  switch (status) {
    case 'FAILED_RETRYABLE': return 'Something went wrong answering that. Try asking again.';
    case 'FAILED_TERMINAL': return 'Ask Cozy couldn’t answer that one.';
    case 'OUT_OF_SCOPE': case 'NOT_APPLICABLE': return 'That’s outside what Ask Cozy can help with.';
    case 'UNAVAILABLE': return 'That isn’t available right now.';
    case 'EXPIRED': case 'CANCELLED': return 'This answer is no longer active.';
    case 'RUNNING': case 'RECEIVED': case 'ROUTING': return 'Still working on it…';
    default: return null;
  }
}
