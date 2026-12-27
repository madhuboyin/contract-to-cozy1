/**
 * Guided Home Setup & Compound Question Support (P2).
 *
 * 1) Guided 2-minute home setup ("Set up my home", "Help me get started",
 *    "What did I miss setting up?"): inspects live property completeness
 *    (rooms, inventory, warranties, insurance policies, maintenance tasks,
 *    documents) and returns a personalized checklist with 1-tap actions for
 *    only what's missing.
 * 2) Compound / multi-intent prompt detection: detects two-part questions
 *    ("... and also ...", "..., and ...") so Home Advisor answers BOTH parts
 *    explicitly using the live home snapshot rather than dropping the second.
 */
import { prisma } from '../../../lib/prisma';
import { visibleInventoryItemWhere } from '../../riskAssetApplicability';
import type { AskOperationResult } from '../askOperationRegistry';
import { ROOM_ADD_MESSAGE, WARRANTY_ADD_MESSAGE } from './homeRecordWrites.handler';

const HOME_SETUP_PATTERN = /\b(?:set\s*up\s+my\s+home|help\s+me\s+get\s+started|get\s+started\s+with\s+(?:cozy|my\s+home)|home\s+setup\s+(?:checklist|guide|walkthrough)|what\s+(?:did\s+i\s+miss|is\s+missing\s+from\s+my\s+home\s+setup|should\s+i\s+set\s+up\s+first))\b/i;

const COMPOUND_SPLIT_PATTERN = /(?:\s*,\s*and\s+(?:also\s+)?|\s+and\s+also\s+|\s*\?\s+(?:and\s+|also\s+)?)/i;

export function splitCompoundQuestion(message: string): [string, string] | null {
  const trimmed = message.trim();
  if (trimmed.length < 24) return null;
  const parts = trimmed.split(COMPOUND_SPLIT_PATTERN).map((p) => p.trim()).filter((p) => p.length >= 10);
  if (parts.length !== 2) return null;
  return [parts[0], parts[1]];
}

export async function tryGuidedHomeSetupResult(input: {
  propertyId?: string | null;
  message: string;
}): Promise<AskOperationResult | null> {
  if (!input.propertyId || !HOME_SETUP_PATTERN.test(input.message)) return null;
  const propertyId = input.propertyId;

  const [roomCount, itemCount, warrantyCount, policyCount, taskCount, legacyDocCount, recordDocCount] = await Promise.all([
    prisma.inventoryRoom.count({ where: { propertyId } }),
    prisma.inventoryItem.count({ where: { propertyId, ...visibleInventoryItemWhere() } }),
    prisma.warranty.count({ where: { propertyId } }),
    prisma.insurancePolicy.count({ where: { propertyId } }),
    prisma.propertyMaintenanceTask.count({ where: { propertyId } }),
    prisma.document.count({ where: { propertyId } }),
    prisma.propertyRecord.count({ where: { propertyId, lifecycleStatus: 'ACTIVE' } }),
  ]);
  const docCount = Math.max(legacyDocCount, recordDocCount);

  const checklist = [
    {
      id: 'setup-rooms',
      title: 'Add your rooms',
      done: roomCount > 0,
      meta: roomCount > 0 ? [`${roomCount} room${roomCount === 1 ? '' : 's'} recorded`] : ['Kitchen, bedrooms, basement, garage'],
      action: { id: 'setup-add-room', label: 'Add a room', message: ROOM_ADD_MESSAGE, operationId: 'ROOM_CREATE' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const },
    },
    {
      id: 'setup-inventory',
      title: 'Record major appliances & systems',
      done: itemCount >= 3,
      meta: itemCount > 0 ? [`${itemCount} item${itemCount === 1 ? '' : 's'} recorded`] : ['HVAC, water heater, fridge, washer'],
      action: { id: 'setup-add-item', label: 'Add an item', message: 'Add an item to my home inventory.', operationId: 'INVENTORY_ITEM_CREATE' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const },
    },
    {
      id: 'setup-warranties',
      title: 'Log active warranties',
      done: warrantyCount > 0,
      meta: warrantyCount > 0 ? [`${warrantyCount} warrant${warrantyCount === 1 ? 'y' : 'ies'} on file`] : ['Home warranty or appliance plans'],
      action: { id: 'setup-add-warranty', label: 'Add a warranty', message: WARRANTY_ADD_MESSAGE, operationId: 'CAPTURE_WARRANTY_CONFIRM' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const },
    },
    {
      id: 'setup-insurance',
      title: 'Link homeowners insurance',
      done: policyCount > 0,
      meta: policyCount > 0 ? [`${policyCount} polic${policyCount === 1 ? 'y' : 'ies'} on file`] : ['Carrier, renewal date, deductible'],
      action: { id: 'setup-view-insurance', label: 'Review coverage', message: 'What insurance policies do I have?', operationId: 'COVERAGE_GAPS' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const },
    },
    {
      id: 'setup-maintenance',
      title: 'Start a seasonal maintenance plan',
      done: taskCount > 0,
      meta: taskCount > 0 ? [`${taskCount} task${taskCount === 1 ? '' : 's'} tracked`] : ['Filter swaps, gutter checks, winter prep'],
      action: { id: 'setup-seasonal', label: 'See seasonal care', message: 'Get ready for this season', operationId: 'SEASONAL_HOME_CARE' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const },
    },
    {
      id: 'setup-documents',
      title: 'Save key receipts or manuals',
      done: docCount > 0,
      meta: docCount > 0 ? [`${docCount} document${docCount === 1 ? '' : 's'} saved`] : ['Use + in the chat bar to upload'],
      action: { id: 'setup-docs', label: 'View documents', message: 'Show my saved documents', operationId: 'DOCUMENT_LOOKUP' as const, interactionType: 'CONVERSATION_CONTINUE' as const, style: 'SECONDARY' as const },
    },
  ];

  const completedCount = checklist.filter((step) => step.done).length;
  const remaining = checklist.filter((step) => !step.done);
  const ordered = [...remaining, ...checklist.filter((step) => step.done)];

  return {
    status: 'ANSWERED',
    blocks: [
      {
        type: 'SUMMARY',
        id: 'home-setup-summary',
        title: remaining.length === 0 ? 'Your home record is all set up' : `${completedCount} of ${checklist.length} home setup steps done`,
        body: remaining.length === 0
          ? 'You’ve got rooms, appliances, warranties, insurance, maintenance, and documents recorded. Ask Cozy anything about your home anytime.'
          : `Here’s the fastest way to finish setting up your home. Tap any remaining step below—you can also snap a photo of a receipt or appliance label using the + button.`,
        tone: 'DEFAULT',
        actions: [],
      },
      {
        type: 'GROUPED_LIST',
        id: 'home-setup-checklist',
        title: 'Home setup checklist',
        description: null,
        filters: [],
        actions: [],
        sections: [{
          id: 'setup-steps',
          title: 'Setup steps',
          count: checklist.length,
          items: ordered.map((step) => ({
            id: step.id,
            title: step.title,
            description: null,
            entityType: 'PROPERTY',
            meta: step.meta,
            status: step.done ? 'DONE' : 'TO_DO',
            tone: step.done ? 'POSITIVE' as const : 'DEFAULT' as const,
            href: null,
            actions: step.done ? [] : [step.action],
          })),
        }],
      },
    ],
    suggestions: remaining.length > 0 ? ['Add an item to my home inventory', 'What maintenance is due soon?'] : ['What needs my attention right now?', 'Check my coverage gaps'],
  };
}
