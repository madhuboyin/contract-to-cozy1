import { createContext } from 'react';
import type { AskRequest } from './decode';

/** The purchase task someone last opened. What they type next about "it" is about this one. */
export interface TaskFocus { home: string; executionId: string; taskId: string; title: string }
/** Told when a purchase task's sheet is opened. */
export const TaskFocusContext = createContext<((focus: TaskFocus) => void) | null>(null);

const NAMES_TASK = /\b(?:this|that|the selected) task\b/i;
// The website's own reading of a follow-up (useAskRequest.ts), so the same words mean the same thing in both.
const ABOUT_IT = /^(?:please )?(?:(?:can|could|would) you )?(?:(?:who|what|why|how|when|is|does)\b.*\b(?:it|this|that)(?: due| important| assigned| matter| mean| involve| cost| take| to| for| now| needed)*[?.! ]*|(?:move|reschedule|assign|reassign|unassign|delay|complete|finish|mark|postpone) (?:it|this|that)(?: (?:to|until|as|done|complete)\b.*)?[?.! ]*)$/i;

/** The request for a typed follow-up about the opened task, or null when the words are about something else. A change is always shown for a yes before it is saved. */
export function taskFollowUp(typed: string, focus: TaskFocus | null): AskRequest | null {
  const message = typed.trim();
  if (!focus || !(NAMES_TASK.test(message) || ABOUT_IT.test(message))) return null;
  const words = message.replace(/^(?:please )?(?:(?:can|could|would) you (?:please )?)?/i, '');
  const operationId = /^(?:reschedule|assign|reassign|unassign|move|postpone|delay|change|update)\b|^mark\b.*\bnot needed\b/i.test(words) ? 'BUYER_TASK_UPDATE'
    : /^(?:complete|finish)\b|^mark\b.*\b(?:complete|completed|done)\b/i.test(words) ? 'BUYER_TASK_COMPLETE'
      : /^(?:who|what|when|why|how|explain|show|tell|does|is)\b/i.test(words) ? 'BUYER_PLAN_STATUS' : null;
  return operationId ? { message, launchContext: { surface: 'MOBILE_ASK', sourceExecutionId: focus.executionId, operationId, entityType: 'BUYER_TASK', entityId: focus.taskId } } : null;
}
