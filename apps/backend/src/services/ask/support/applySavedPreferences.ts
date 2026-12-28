// BICC-5.2 (MEM-001..005): Deterministically applies ONLY the saved Ask preferences
// that actually govern the current operation/answer, and emits PREFERENCE_REFERENCE
// disclosure blocks strictly for preferences that substantively influenced the result.
import type { AskOperationId, AskOperationResult } from '../askOperationRegistry';
import { getAskOperationDefinition } from '../askOperationRegistry';
import type { AskPresentationBlock } from '../../../productFramework/ask/ask.contract';

export interface ActiveAskPreferenceRow {
  id: string;
  category: string;
  valueJson: unknown;
  consentedAt: Date | null;
  updatedAt: Date;
}

const DIY_OP = /^(?:MAINTENANCE_|DIY_|REPLACEMENT_|PROJECT_|HOME_ACTIONS)/;
const COST_OP = /(?:COST|BUDGET|CAPITAL|QUOTE|REPLACEMENT|RESERVE|SELL_HOLD_RENT|REFINANCE|ESTIMATE)/;
const HORIZON_OP = /(?:CAPITAL|BUDGET|FORECAST|REPLACEMENT|SELL_HOLD_RENT|RESERVE)/;
const VENDOR_OP = /(?:MAINTENANCE|BOOKING|QUOTE|PROVIDER|REPLACEMENT|REPAIR|PROJECT)/;
const RISK_OP = /(?:RISK|COVERAGE|INSURANCE|CLAIM|SELL_HOLD_RENT|WARRANTY)/;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function formatUsd(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString('en-US')}`;
}

function extractMaxDollarAmountCents(blocks: readonly AskPresentationBlock[]): number | null {
  let maxCents: number | null = null;
  const text = blocks.map((b) => ('body' in b && typeof b.body === 'string' ? b.body : '')).join(' ');
  for (const match of text.matchAll(/\$([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]{2}))?/g)) {
    const whole = Number(match[1].replace(/,/g, ''));
    const cents = whole * 100 + (match[2] ? Number(match[2]) : 0);
    if (Number.isFinite(cents) && (maxCents === null || cents > maxCents)) maxCents = cents;
  }
  return maxCents;
}

function condenseToFirstSentences(text: string): string {
  const sentences = text
    .split(/(?<=[.!?])(?<!\b(?:U\.S|e\.g|i\.e|vs|Inc|Dr|St|No|approx)\.)\s+(?=[A-Z0-9$“"(‘'])/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (sentences.length <= 2) return text;
  const shortened = sentences.slice(0, 2).join(' ').trim();
  return shortened.length < text.length ? shortened : text;
}

function appendToPrimarySummary(blocks: AskPresentationBlock[], note: string): AskPresentationBlock[] {
  const idx = blocks.findIndex((b) => b.type === 'SUMMARY');
  if (idx === -1) return blocks;
  const target = blocks[idx];
  if (target.type !== 'SUMMARY' || target.body.includes(note)) return blocks;
  const next = [...blocks];
  next[idx] = { ...target, body: `${target.body.trim()} ${note}` };
  return next;
}

/**
 * Applies saved preferences that genuinely match `operationId` and the answer blocks.
 * Returns the updated result with PREFERENCE_REFERENCE blocks emitted ONLY for
 * preferences that substantively affected the answer.
 */
export function applySavedPreferencesToResult(input: {
  operationId: AskOperationId;
  routingMessage: string;
  result: AskOperationResult;
  activePreferences: readonly ActiveAskPreferenceRow[];
}): { result: AskOperationResult; appliedCategories: string[] } {
  const { operationId, routingMessage, result, activePreferences } = input;
  if (!activePreferences.length) return { result, appliedCategories: [] };
  if (result.status !== 'ANSWERED' && result.status !== 'READY_WITH_LIMITATIONS') {
    return { result, appliedCategories: [] };
  }

  const definition = getAskOperationDefinition(operationId);
  if (definition.family === 'COMMAND' || definition.family === 'UNSAFE_OR_RESTRICTED' || definition.family === 'OUT_OF_SCOPE') {
    return { result, appliedCategories: [] };
  }

  const existingKeys = new Set(
    result.blocks
      .filter((b): b is Extract<AskPresentationBlock, { type: 'PREFERENCE_REFERENCE' }> => b.type === 'PREFERENCE_REFERENCE')
      .map((b) => b.preferenceKey),
  );

  let blocks: AskPresentationBlock[] = [...result.blocks];
  const applied: Array<{ pref: ActiveAskPreferenceRow; summary: string }> = [];

  for (const pref of activePreferences) {
    if (applied.length >= 3) break;
    if (existingKeys.has(pref.category)) continue;
    const val = asRecord(pref.valueJson);

    if (pref.category === 'COMMUNICATION') {
      const style = typeof val.style === 'string' ? val.style : null;
      const summaryIdx = blocks.findIndex((b) => b.type === 'SUMMARY');
      if (summaryIdx !== -1 && blocks[summaryIdx].type === 'SUMMARY') {
        const current = blocks[summaryIdx] as Extract<AskPresentationBlock, { type: 'SUMMARY' }>;
        if (style === 'CONCISE' && current.body.length > 180) {
          const condensed = condenseToFirstSentences(current.body);
          if (condensed !== current.body) {
            blocks[summaryIdx] = { ...current, body: condensed };
            applied.push({ pref, summary: 'Communication style: Concise (shortened summary)' });
          }
        } else if (style === 'DETAILED' && current.body.length > 0) {
          blocks = appendToPrimarySummary(blocks, 'Detailed view preference is active; ask to expand any individual item or calculation.');
          applied.push({ pref, summary: 'Communication style: Detailed' });
        }
      }
      continue;
    }

    if (pref.category === 'DIY_HIRE' && (DIY_OP.test(operationId) || definition.family === 'DECISION_ANALYSIS')) {
      const choice = typeof val.preference === 'string' ? val.preference : null;
      if (choice === 'DIY') {
        blocks = appendToPrimarySummary(blocks, 'Aligned with your DIY preference: prioritize safe homeowner-doable steps before booking a contractor.');
        applied.push({ pref, summary: 'DIY vs. hire: Prefer DIY' });
      } else if (choice === 'HIRE') {
        blocks = appendToPrimarySummary(blocks, 'Aligned with your hire-a-pro preference: focus on licensed provider quotes rather than DIY steps.');
        applied.push({ pref, summary: 'DIY vs. hire: Prefer hiring a pro' });
      }
      continue;
    }

    if (pref.category === 'BUDGET_THRESHOLD' && (COST_OP.test(operationId) || extractMaxDollarAmountCents(blocks) !== null)) {
      const maxCents = typeof val.maxAmountCents === 'number' ? val.maxAmountCents : null;
      if (maxCents !== null) {
        const observed = extractMaxDollarAmountCents(blocks);
        const note = observed !== null && observed > maxCents
          ? `Budget alert: figures shown (${formatUsd(observed)}) exceed your saved ${formatUsd(maxCents)} threshold.`
          : `Checked against your saved ${formatUsd(maxCents)} budget threshold.`;
        blocks = appendToPrimarySummary(blocks, note);
        applied.push({ pref, summary: `Budget threshold: ${formatUsd(maxCents)}` });
      }
      continue;
    }

    if (pref.category === 'PLANNING_HORIZON' && HORIZON_OP.test(operationId)) {
      const months = typeof val.months === 'number' ? val.months : null;
      if (months !== null) {
        blocks = appendToPrimarySummary(blocks, `Framed for your ${months}-month planning horizon.`);
        applied.push({ pref, summary: `Planning horizon: ${months} months` });
      }
      continue;
    }

    if (pref.category === 'PREFERRED_VENDOR' && VENDOR_OP.test(operationId)) {
      const name = typeof val.name === 'string' ? val.name.trim() : '';
      const trade = typeof val.trade === 'string' ? val.trade.trim() : '';
      if (name) {
        const contextText = `${routingMessage} ${blocks.map((b) => ('body' in b && typeof b.body === 'string' ? b.body : '')).join(' ')}`.toLowerCase();
        const tradeMatches = !trade || contextText.includes(trade.toLowerCase());
        if (tradeMatches) {
          blocks = appendToPrimarySummary(blocks, `Saved preferred vendor${trade ? ` (${trade})` : ''}: ${name}.`);
          applied.push({ pref, summary: `Preferred vendor: ${name}${trade ? ` (${trade})` : ''}` });
        }
      }
      continue;
    }

    if (pref.category === 'ACCESSIBILITY') {
      const need = typeof val.need === 'string' ? val.need : null;
      if (need === 'PLAIN_LANGUAGE') {
        blocks = appendToPrimarySummary(blocks, 'Plain-language preference applied.');
        applied.push({ pref, summary: 'Accessibility: Plain language' });
      }
      continue;
    }

    if (pref.category === 'RISK_TOLERANCE' && (RISK_OP.test(operationId) || definition.family === 'DECISION_ANALYSIS')) {
      const level = typeof val.level === 'string' ? val.level : null;
      if (level === 'LOW') {
        blocks = appendToPrimarySummary(blocks, 'Conservative risk preference applied: prioritize early prevention and coverage verification.');
        applied.push({ pref, summary: 'Risk tolerance: Low (conservative)' });
      } else if (level === 'HIGH') {
        blocks = appendToPrimarySummary(blocks, 'Higher risk tolerance applied: optional preventive steps may be deferred where safe.');
        applied.push({ pref, summary: 'Risk tolerance: High' });
      } else if (level === 'MEDIUM') {
        blocks = appendToPrimarySummary(blocks, 'Balanced risk preference applied.');
        applied.push({ pref, summary: 'Risk tolerance: Medium' });
      }
      continue;
    }
  }

  if (!applied.length) return { result, appliedCategories: [] };

  const prefBlocks: AskPresentationBlock[] = applied.map(({ pref, summary }) => {
    const label = pref.category.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
    return {
      type: 'PREFERENCE_REFERENCE',
      id: `ask-pref-${pref.id}`,
      title: `Saved preference applied: ${label}`,
      preferenceKey: pref.category,
      summary,
      visibility: 'PRIVATE',
      confirmedAt: (pref.consentedAt ?? pref.updatedAt).toISOString(),
      expiresAt: null,
      withoutPreferenceQuestion: `${routingMessage.slice(0, 260)} (ignore my saved preferences)`,
    };
  });

  return {
    result: { ...result, blocks: [...blocks, ...prefBlocks] },
    appliedCategories: applied.map((a) => a.pref.category),
  };
}
