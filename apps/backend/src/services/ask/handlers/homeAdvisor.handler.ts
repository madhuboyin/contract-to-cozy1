/**
 * Grounded Home Advisor (P0 Phase 2).
 *
 * Powers open-ended homeowner troubleshooting, prioritization, comparisons, and
 * natural multi-turn follow-ups grounded in:
 *  1) the selected property's live home record (rooms, inventory, warranties,
 *     open maintenance tasks), and
 *  2) the last 4 resolved turns of the current Ask session.
 *
 * Safety & grounding contract:
 *  - Only invoked AFTER deterministic safety boundaries and structured
 *    operations have had first priority.
 *  - Explicitly distinguishes facts from the home record vs. general homeowner
 *    guidance; never claims insurance coverage or overrides emergency boundaries.
 *  - Gracefully degrades to approved Knowledge Hub / curated guidance if Gemini
 *    is unavailable or times out.
 */
import { GoogleGenAI } from '@google/genai';
import { prisma } from '../../../lib/prisma';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import { resolveGovernedAIModel } from '../../ai/aiRequestGovernance.service';
import type { AskOperationResult } from '../askOperationRegistry';
import type { AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { findApprovedGeneralGuidanceText } from '../../groundedAsk.service';
import { logger } from '../../../lib/logger';
import { splitCompoundQuestion } from './homeSetupOnboarding.handler';

const ADVISOR_TIMEOUT_MS = 6_500;
const SESSION_HISTORY_LIMIT = 4;
const GENERIC_ITEM_MATCH_WORDS = new Set(['water', 'home', 'room', 'test', 'main', 'unit', 'system', 'basement', 'kitchen', 'laundry', 'garage', 'bedroom', 'safety', 'detector', 'detectors']);

export interface SessionTurnSnapshot {
  question: string;
  operationId: string | null;
  headline: string | null;
  summary: string | null;
}

export interface HomeAdvisorContext {
  propertySummary: string | null;
  rooms: string[];
  inventory: Array<{ name: string; room: string | null; category: string; brand: string | null; model: string | null; condition: string | null }>;
  warranties: Array<{ provider: string; category: string | null; expiresAt: string | null }>;
  openMaintenance: Array<{ title: string; priority: string | null; status: string; nextDueDate: string | null }>;
  recentTurns: SessionTurnSnapshot[];
}

function extractExecutionSummary(resultJson: unknown): { headline: string | null; summary: string | null } {
  if (!resultJson || typeof resultJson !== 'object') return { headline: null, summary: null };
  const blocks = (resultJson as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return { headline: null, summary: null };
  const summaryBlock = blocks.find((b): b is { type?: string; title?: string; body?: string } => Boolean(b && typeof b === 'object' && (b as { type?: string }).type === 'SUMMARY'));
  const headline = typeof summaryBlock?.title === 'string' ? summaryBlock.title.slice(0, 140) : null;
  const summary = typeof summaryBlock?.body === 'string' ? summaryBlock.body.slice(0, 320) : null;
  return { headline, summary };
}

export async function loadSessionTurnSnapshots(userId: string, sessionId: string, propertyId: string | null | undefined): Promise<SessionTurnSnapshot[]> {
  if (!sessionId) return [];
  const rows = await prisma.askExecution.findMany({
    where: {
      userId,
      sessionId,
      ...(propertyId ? { propertyId } : {}),
      status: { in: ['ANSWERED', 'COMPLETED', 'READY_WITH_LIMITATIONS'] },
    },
    orderBy: { createdAt: 'desc' },
    take: SESSION_HISTORY_LIMIT,
    select: { message: true, operationId: true, resultJson: true },
  });
  return rows.reverse().map((row) => {
    const { headline, summary } = extractExecutionSummary(row.resultJson);
    return {
      question: row.message.slice(0, 220),
      operationId: row.operationId,
      headline,
      summary,
    };
  });
}

export async function loadHomeAdvisorContext(userId: string, sessionId: string, propertyId?: string | null): Promise<HomeAdvisorContext> {
  const recentTurns = await loadSessionTurnSnapshots(userId, sessionId, propertyId);
  if (!propertyId) {
    return { propertySummary: null, rooms: [], inventory: [], warranties: [], openMaintenance: [], recentTurns };
  }
  const [property, rooms, items, warranties, tasks] = await Promise.all([
    prisma.property.findFirst({
      where: { id: propertyId },
      select: { name: true, city: true, state: true, yearBuilt: true },
    }),
    prisma.inventoryRoom.findMany({
      where: { propertyId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: 30,
      select: { name: true },
    }),
    prisma.inventoryItem.findMany({
      where: { propertyId, ...visibleInventoryItemWhere() },
      orderBy: { updatedAt: 'desc' },
      take: 35,
      select: {
        name: true, category: true, manufacturer: true, modelNumber: true, condition: true,
        room: { select: { name: true } },
      },
    }),
    prisma.warranty.findMany({
      where: { propertyId },
      orderBy: { expiryDate: 'asc' },
      take: 15,
      select: { providerName: true, category: true, expiryDate: true },
    }),
    prisma.propertyMaintenanceTask.findMany({
      where: { propertyId, status: { in: ['PENDING', 'IN_PROGRESS', 'NEEDS_REVIEW'] } },
      orderBy: [{ nextDueDate: 'asc' }],
      take: 15,
      select: { title: true, priority: true, status: true, nextDueDate: true },
    }),
  ]);

  const propParts = [
    property?.name,
    property?.yearBuilt ? `built ${property.yearBuilt}` : null,
    property?.city && property?.state ? `${property.city}, ${property.state}` : null,
  ].filter(Boolean);

  return {
    propertySummary: propParts.length ? propParts.join(' · ') : null,
    rooms: rooms.map((r) => r.name),
    inventory: items.map((item) => ({
      name: item.name,
      room: item.room?.name ?? null,
      category: String(item.category),
      brand: item.manufacturer ?? null,
      model: item.modelNumber ?? null,
      condition: item.condition ? String(item.condition) : null,
    })),
    warranties: warranties.map((w) => ({
      provider: w.providerName,
      category: w.category ? String(w.category) : null,
      expiresAt: w.expiryDate ? w.expiryDate.toISOString().slice(0, 10) : null,
    })),
    openMaintenance: tasks.map((t) => ({
      title: t.title,
      priority: t.priority ? String(t.priority) : null,
      status: String(t.status),
      nextDueDate: t.nextDueDate ? t.nextDueDate.toISOString().slice(0, 10) : null,
    })),
    recentTurns,
  };
}

interface AdvisorJsonPayload {
  title: string;
  answer: string;
  usedRecordItems?: string[];
  nextSteps?: string[];
  safetyNote?: string | null;
}

function parseAdvisorJson(raw: string): AdvisorJsonPayload | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned) as Partial<AdvisorJsonPayload>;
    if (typeof parsed.answer !== 'string' || !parsed.answer.trim()) return null;
    return {
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 110) : 'Home guidance',
      answer: parsed.answer.trim().slice(0, 2200),
      usedRecordItems: Array.isArray(parsed.usedRecordItems)
        ? parsed.usedRecordItems.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 6)
        : [],
      nextSteps: Array.isArray(parsed.nextSteps)
        ? parsed.nextSteps.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 3)
        : [],
      safetyNote: typeof parsed.safetyNote === 'string' && parsed.safetyNote.trim() ? parsed.safetyNote.trim().slice(0, 260) : null,
    };
  } catch {
    return null;
  }
}

function buildDeterministicAdvisorFallback(message: string, ctx: HomeAdvisorContext): AskOperationResult | null {
  const lower = message.toLowerCase();
  const wantsRecap = /\b(?:summarize|summary|recap|what we (?:just )?(?:talked|discussed)|text (?:my )?(?:partner|spouse|wife|husband))\b/i.test(message);
  if (wantsRecap) {
    const cleanText = (s: string) => s.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const recapBullets = ctx.recentTurns.length > 0
      ? ctx.recentTurns.map((t, idx) => ({
          label: `${idx + 1}. ${cleanText(t.headline ?? t.question)}`,
          body: t.headline ? cleanText(t.question) : 'Discussed in this conversation.',
        }))
      : [{ label: 'Current snapshot', body: 'We haven’t covered specific topics in this thread yet, so here’s your current home snapshot.' }];
    const topTask = ctx.openMaintenance[0];
    const priorityLine = topTask
      ? `First thing to tackle: ${cleanText(topTask.title)}${topTask.nextDueDate ? ` (due ${topTask.nextDueDate})` : ''}.`
      : 'First thing to tackle: review your upcoming seasonal tasks or open any expiring warranty.';
    return {
      status: 'ANSWERED',
      blocks: [
        {
          type: 'SUMMARY',
          id: 'home-advisor-fallback',
          title: 'Quick recap of our conversation',
          headline: 'Quick recap of our conversation',
          supportLine: `Here’s a summary you can share. ${priorityLine}`,
          body: `Here’s a summary you can share. ${priorityLine}`,
          bullets: recapBullets,
          tone: 'DEFAULT',
          actions: [],
        },
        {
          type: 'EVIDENCE',
          id: 'home-advisor-evidence',
          title: 'From this conversation',
          items: ctx.recentTurns.length > 0
            ? ctx.recentTurns.map((t) => ({ label: cleanText(t.headline ?? t.question), source: 'Recent conversation', observedAt: new Date().toISOString() }))
            : [{ label: ctx.propertySummary ?? 'Your home record', source: 'Home snapshot', observedAt: new Date().toISOString() }],
        },
      ],
      suggestions: ['What needs my attention right now?', 'Find a local pro'],
    };
  }

  const isMainWaterShutoff = /\b(?:main water|water shut.?off|shut off (?:my |the )?(?:main )?water|water valve|turn off (?:my |the )?(?:main )?water)\b/i.test(message);
  if (isMainWaterShutoff) {
    return {
      status: 'ANSWERED',
      blocks: [
        {
          type: 'SUMMARY',
          id: 'home-advisor-fallback',
          title: 'How to shut off your main water valve',
          headline: 'How to shut off your main water valve',
          supportLine: 'Follow these 4 steps to stop water flow safely in an emergency:',
          body: 'Follow these 4 steps to stop water flow safely in an emergency:',
          bullets: [
            { label: '1. Locate the valve', body: 'Check where the main water pipe enters your home—usually in the basement, crawlspace, utility room, or garage along the street-facing wall (or in a meter box near the curb).' },
            { label: '2. Turn it off', body: 'For a lever (ball) valve, turn the handle a quarter-turn perpendicular to the pipe. For a round wheel (gate) valve, turn clockwise until it stops without forcing it.' },
            { label: '3. Relieve pipe pressure', body: 'Open the lowest cold-water faucet (such as a basement sink) to drain remaining water from the lines.' },
            { label: '4. Active leak or stuck valve?', body: 'Shut off water at the curb meter box and call a licensed plumber right away.' },
          ],
          tone: 'DEFAULT',
          actions: [],
        },
        {
          type: 'EVIDENCE',
          id: 'home-advisor-evidence',
          title: 'Home safety guidance',
          items: [{ label: 'Emergency water shut-off steps', source: 'Homeowner safety guide', observedAt: new Date().toISOString() }],
        },
      ],
      suggestions: ['Find a plumber near me', 'Save my shut-off valve location as a note'],
    };
  }

  const matchedItem = ctx.inventory.find((item) => lower.includes(item.name.toLowerCase()))
    ?? ctx.inventory.find((item) => {
      const words = item.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC_ITEM_MATCH_WORDS.has(w));
      return words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower));
    });
  const isLeakOrTrouble = /\b(?:leak|leaking|water|not working|broken|noise|smell|error|cold air|won't start|dripping)\b/i.test(message);
  if (matchedItem || isLeakOrTrouble) {
    const itemDesc = matchedItem
      ? `Your recorded ${matchedItem.name}${matchedItem.room ? ` (${matchedItem.room})` : ''}${matchedItem.brand ? ` · ${matchedItem.brand}` : ''}${matchedItem.condition ? ` · Condition: ${matchedItem.condition.toLowerCase()}` : ''}`
      : null;
    const body = isLeakOrTrouble
      ? `${itemDesc ? `${itemDesc}. ` : ''}Start by turning off power to the unit and shutting off its water supply valve if there is active water. Check visible hoses, door seals/gaskets, and drain filters for clogs or loose connections, and place towels to protect surrounding flooring. If the leak continues or involves electrical components, call a qualified repair technician.`
      : `${itemDesc}. You can check its warranty coverage, review past maintenance, or find a local service provider if it needs inspection or repair.`;
    const blocks: AskPresentationBlock[] = [{
      type: 'SUMMARY',
      id: 'home-advisor-fallback',
      title: matchedItem ? `Next steps for your ${matchedItem.name}` : 'Immediate troubleshooting steps',
      body,
      tone: 'DEFAULT',
      actions: [],
    }];
    if (matchedItem) {
      blocks.push({
        type: 'EVIDENCE',
        id: 'home-advisor-evidence',
        title: 'From your home record',
        items: [{ label: `${matchedItem.name}${matchedItem.room ? ` (${matchedItem.room})` : ''}`, source: 'Your home inventory', observedAt: null }],
      });
    }
    return {
      status: 'ANSWERED',
      blocks,
      suggestions: ['Check if my warranty covers this', 'Find an appliance repair pro near me'],
    };
  }
  return null;
}

const GENERAL_HOW_TO_QUESTION = /^\s*(?:how\s+often|how\s+(?:do|can|should)\s+(?:i|we)|how\s+to|when\s+should\s+(?:i|we)|what(?:'s|’s| is)\s+the\s+best\s+way\s+to)\b/i;
const ADVISOR_TROUBLE_WORDING = /\b(?:leak|leaking|not working|broken|noise|smell|error|won't start|dripping|stopped|fix)\b/i;

function curatedGuidanceResult(approved: { title: string; text: string; steps?: readonly { label: string; body: string }[]; source: string }): AskOperationResult {
  const hasSteps = Boolean(approved.steps && approved.steps.length > 0);
  return {
    status: 'ANSWERED',
    blocks: [
      {
        type: 'SUMMARY',
        id: 'home-advisor-curated',
        title: approved.title,
        headline: approved.title,
        ...(hasSteps
          ? {
              supportLine: 'Quick steps to follow:',
              body: approved.text,
              bullets: approved.steps!.map((s) => ({ label: s.label, body: s.body })),
            }
          : { body: approved.text }),
        tone: 'DEFAULT',
        actions: [],
      },
      { type: 'EVIDENCE', id: 'home-advisor-curated-source', title: 'Source used', items: [{ label: approved.title, source: approved.source, observedAt: null }] },
    ],
    suggestions: [],
  };
}

export async function runHomeAdvisorFallback(input: {
  userId: string;
  sessionId: string;
  message: string;
  propertyId?: string | null;
}): Promise<AskOperationResult | null> {
  const ctx = await loadHomeAdvisorContext(input.userId, input.sessionId, input.propertyId);
  // Fast deterministic path for conversation recap requests so they never time out waiting on remote generation.
  if (/\b(?:summarize|summary|recap|what we (?:just )?(?:talked|discussed)|text (?:my )?(?:partner|spouse|wife|husband))\b/i.test(input.message)) {
    const recap = buildDeterministicAdvisorFallback(input.message, ctx);
    if (recap) return recap;
  }
  // Browser run 2026-12-28 (AM-02): "How often should I check my HVAC filter?" is a general how-to question. Matching the word "HVAC" to a recorded item gave
  // a generic "Next steps for your HVAC Furnace" card that never said how often. Approved general guidance answers it first; trouble reports keep the item path.
  if (GENERAL_HOW_TO_QUESTION.test(input.message) && !ADVISOR_TROUBLE_WORDING.test(input.message)) {
    const approved = await findApprovedGeneralGuidanceText(input.message);
    if (approved) return curatedGuidanceResult(approved);
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const det = buildDeterministicAdvisorFallback(input.message, ctx);
    if (det) return det;
    const approved = await findApprovedGeneralGuidanceText(input.message);
    if (!approved) return null;
    return curatedGuidanceResult(approved);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const advisorModel = process.env.GEMINI_ASK_ADVISOR_MODEL || resolveGovernedAIModel('FAST');
    const systemPrompt = [
      'You are Cozy, a warm, practical, trustworthy homeowner assistant for Contract to Cozy.',
      'Rules:',
      '1. Ground your answer in the Home Record Snapshot and Recent Conversation Turns provided below whenever relevant.',
      '2. Clearly distinguish facts from the homeowner\'s record vs. general homeowner advice. Never invent appliances, dates, warranties, or policy terms that are not in the snapshot.',
      '3. Never claim a repair or loss is covered by insurance or warranty — suggest checking coverage details instead.',
      '4. For gas, electrical, structural, mold, or active leak hazards, give safe immediate steps (e.g., shut off water/breaker if safe) and advise contacting a licensed professional.',
      '5. Keep the response concise, clear, and homeowner-friendly (no jargon or robotic disclaimers).',
      '6. If compoundParts are provided, make sure you clearly address BOTH parts of the homeowner\'s question.',
      '7. Respond ONLY with valid JSON matching: {"title":"Short clear headline","answer":"Helpful conversational answer (2-5 sentences or brief numbered steps)","usedRecordItems":["Exact item/room/task/warranty names referenced from the snapshot"],"nextSteps":["1-3 short actionable follow-up prompts the homeowner can ask Cozy next"],"safetyNote":"Optional 1-sentence safety/pro reminder if relevant, else null"}',
    ].join('\n');

    const compoundParts = splitCompoundQuestion(input.message);
    const userPayload = JSON.stringify({
      question: input.message,
      ...(compoundParts ? { compoundParts } : {}),
      homeRecordSnapshot: {
        property: ctx.propertySummary,
        rooms: ctx.rooms,
        inventory: ctx.inventory,
        warranties: ctx.warranties,
        openMaintenance: ctx.openMaintenance,
      },
      recentConversationTurns: ctx.recentTurns,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ADVISOR_TIMEOUT_MS);
    try {
      const response = await ai.models.generateContent({
        model: advisorModel,
        contents: [
          { role: 'user', parts: [{ text: `${systemPrompt}\n\nContext & Question:\n${userPayload}` }] },
        ],
        config: {
          temperature: 0.25,
          maxOutputTokens: 700,
          responseMimeType: 'application/json',
        },
      });
      const text = response.text ?? '';
      const parsed = parseAdvisorJson(text);
      if (!parsed) return buildDeterministicAdvisorFallback(input.message, ctx);

      const blocks: AskPresentationBlock[] = [{
        type: 'SUMMARY',
        id: 'home-advisor-answer',
        title: parsed.title,
        body: parsed.answer,
        tone: 'DEFAULT',
        actions: [],
      }];
      if (parsed.usedRecordItems && parsed.usedRecordItems.length > 0) {
        blocks.push({
          type: 'EVIDENCE',
          id: 'home-advisor-evidence',
          title: 'From your home record',
          items: parsed.usedRecordItems.map((label) => ({ label, source: 'Your home record', observedAt: null })),
        });
      }
      if (parsed.safetyNote) {
        blocks.push({
          type: 'BOUNDARY',
          id: 'home-advisor-safety',
          title: 'Safety note',
          body: parsed.safetyNote,
          severity: 'INFO',
          suggestions: [],
        });
      }
      return {
        status: 'ANSWERED',
        blocks,
        suggestions: parsed.nextSteps ?? [],
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    logger.warn({ error: (error as Error).message }, '[Ask] Home Advisor fallback failed; falling back to deterministic/curated guidance');
    const det = buildDeterministicAdvisorFallback(input.message, ctx);
    if (det) return det;
    const approved = await findApprovedGeneralGuidanceText(input.message);
    if (!approved) return null;
    return curatedGuidanceResult(approved);
  }
}
