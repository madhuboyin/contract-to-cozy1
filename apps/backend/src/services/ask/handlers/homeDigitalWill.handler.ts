// Moved out of askOrchestrator.service.ts unchanged (decomposition phase 1, FRD v1.98;
// docs/architecture/ASK_ORCHESTRATOR_DECOMPOSITION_REVIEW.md). The handler registers itself, and the orchestrator
// re-exports the names below so existing imports keep working.
import { HouseholdRole } from '@prisma/client';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { humanDate, readableCode } from '../askFormatting';
import { HomeDigitalWillService, evaluateHomeDigitalWillHandoffReadiness } from '../../homeDigitalWill.service';
import { collectionDescriptor } from '../support/collectionDescriptor';
import { ensurePropertyAccess } from '../askHandlerSupport';

// Home Digital Will (Home Continuity Plan) capability-card slice (FRD v1.54): the sixth new operation for a capability
// with none. Reads HomeDigitalWillService.getByProperty, the same call the page's route makes, behind the same
// CONTRIBUTOR floor. Entries can hold access notes (gate codes, key locations) and Ask keeps its answers in the
// conversation, so the answer lists entry titles only -- never entry content or summaries -- and trusted contacts by
// name and role, without email, phone or notes. Details are not shown, and the answer links to no page: Ask never navigates to a
// desktop page (owner decision 2026-10-10). Authoring and emergency workflows are available inline through declared actions.
type DigitalWillView = Awaited<ReturnType<HomeDigitalWillService['getByProperty']>>;
const DIGITAL_WILL_MISSING_LABELS: Record<string, string> = {
  'emergency-instruction': 'Add an emergency instruction.',
  'primary-trusted-contact': 'Choose a primary trusted contact.',
  'primary-contact-method': 'Add an email or phone number for the primary contact.',
};

// IW-PRES-020 (FRD v1.94): whether the Home Continuity Plan can be handed off, as a ring over the three requirements the
// handoff check itself keeps (an emergency instruction, a primary trusted contact, a way to reach that contact). The plan's
// own `completionPercent` is self-reported (the client sets it and publishing forces it to 100), so it is not used. With
// no primary contact the contact-method requirement is unmet as well, though the check lists only the first. The next steps
// are the unmet requirements in the plan's own words; no entry or contact detail is repeated here.
export function digitalWillHandoffProgress(
  missingRequirements: readonly string[],
  entryCount: number,
  targets?: { emergencySectionId?: string; planId?: string; primaryContactId?: string },
): Extract<AskPresentationBlock, { type: 'PROGRESS' }> {
  const requirements = ['emergency-instruction', 'primary-trusted-contact', 'primary-contact-method'];
  const unmet = requirements.filter((code) => missingRequirements.includes(code) || (code === 'primary-contact-method' && missingRequirements.includes('primary-trusted-contact')));
  const met = requirements.length - unmet.length;
  return {
    type: 'PROGRESS', id: 'digital-will-progress', title: 'Ready to hand off',
    description: 'Counts the three things the plan needs before someone else can take over: an emergency instruction, a primary trusted contact, and a way to reach that contact. Other entries are not counted.',
    percent: Math.round((met / requirements.length) * 100),
    basis: `${met} of ${requirements.length} handoff requirements met`,
    metrics: [
      { label: 'Met', value: String(met), tone: 'DEFAULT' },
      { label: 'Missing', value: String(unmet.length), tone: unmet.length ? 'CAUTION' : 'DEFAULT' },
      { label: 'Entries', value: String(entryCount), tone: 'DEFAULT' },
    ],
    nextSteps: unmet.map((code) => ({ id: code === 'emergency-instruction' ? targets?.emergencySectionId ?? `handoff-${code}` : code === 'primary-trusted-contact' ? targets?.planId ?? `handoff-${code}` : targets?.primaryContactId ?? targets?.planId ?? `handoff-${code}`, title: DIGITAL_WILL_MISSING_LABELS[code] ?? readableCode(code), description: code === 'primary-contact-method' && !targets?.primaryContactId ? 'Waiting for a primary trusted contact' : 'Handoff requirement not met yet', meta: [], status: code === 'primary-contact-method' && !targets?.primaryContactId ? 'WAITING' : 'MISSING', href: null, entityType: code === 'emergency-instruction' ? 'HOME_DIGITAL_WILL_SECTION' : code === 'primary-trusted-contact' || !targets?.primaryContactId ? 'HOME_DIGITAL_WILL' : 'HOME_DIGITAL_WILL_CONTACT', actions: code === 'emergency-instruction' && targets?.emergencySectionId ? [{ id: 'ENTRY_CREATE', label: 'Add emergency instruction', interactionType: 'MUTATE_RECORD' as const, message: 'Add an emergency instruction to my home continuity plan', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' as const }] : code === 'primary-trusted-contact' && targets?.planId ? [{ id: 'CONTACT_CREATE', label: 'Add trusted contact', interactionType: 'MUTATE_RECORD' as const, message: 'Add a trusted contact to my home continuity plan', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' as const }] : code === 'primary-contact-method' && targets?.primaryContactId ? [{ id: 'CONTACT_EDIT', label: 'Add contact method', interactionType: 'MUTATE_RECORD' as const, message: 'Edit my primary trusted contact', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' as const }] : [] })),
    actions: [],
  };
}

export function digitalWillFromView(will: DigitalWillView, propertyId: string, canContribute = true): AskOperationResult {
  const boundary: AskPresentationBlock = {
    type: 'BOUNDARY', id: 'digital-will-boundary', title: 'A home knowledge plan, not a legal will',
    body: 'Not a legal will or estate document. Sensitive entry and contact details are not repeated in the conversation.',
    detail: 'The Home Continuity Plan records how this home runs so someone else can take over. It is not a legal will or estate document. Entry details and contact information, including access notes such as gate codes and key locations, are kept out of the conversation and are not repeated in conversation history; open an entry or the emergency view to see them.',
    severity: 'INFO', suggestions: [],
  };
  if (!will) {
    return {
      status: 'ANSWERED', reasonCode: 'DIGITAL_WILL_NOT_STARTED',
      blocks: [{
        type: 'SUMMARY', id: 'digital-will-summary', title: 'No Home Continuity Plan yet',
        body: 'A Home Continuity Plan records emergency instructions, key contacts, utilities and how the home runs, for whoever needs to take over. ' + (canContribute
          ? 'None has been started for this home. Choose Create my plan to begin: it starts as a private draft, and you add the details one at a time.'
          : 'None has been started for this home. An owner or contributor can create it.'),
        tone: 'DEFAULT',
        // Creating the plan needs the CONTRIBUTOR floor, so a viewer is never offered it (the server check stays authoritative).
        actions: canContribute ? [{ id: 'home-continuity-create', label: 'Create my plan', interactionType: 'START_WORKFLOW', message: 'Create my home continuity plan', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' }] : [],
      }, boundary],
      suggestions: [],
    };
  }
  const handoff = evaluateHomeDigitalWillHandoffReadiness(will);
  const planActions = [
    { id: 'home-continuity-emergency', label: 'Emergency view', interactionType: 'START_WORKFLOW' as const, message: 'Open my home continuity plan emergency view', operationId: 'HOME_DIGITAL_WILL_CREATE' as const, entityType: 'HOME_DIGITAL_WILL_EMERGENCY', entityId: will.id, style: 'PRIMARY' as const },
    { id: 'home-continuity-metadata', label: 'Edit details', interactionType: 'START_WORKFLOW' as const, message: 'Edit my home continuity plan details', operationId: 'HOME_DIGITAL_WILL_CREATE' as const, entityType: 'HOME_DIGITAL_WILL_METADATA', entityId: will.id, style: 'SECONDARY' as const },
    ...(will.status !== 'ACTIVE' && handoff.state === 'READY' ? [{ id: 'home-continuity-publish', label: 'Mark plan ready', interactionType: 'START_WORKFLOW' as const, message: 'Publish my home continuity plan', operationId: 'HOME_DIGITAL_WILL_CREATE' as const, entityType: 'HOME_DIGITAL_WILL_PUBLISH', entityId: will.id, style: 'PRIMARY' as const }] : []),
  ];
  const enabled = will.sections.filter((section) => section.isEnabled);
  const savedTitle = will.title && will.title.trim() && will.title.trim() !== 'Home Continuity Plan' ? will.title.trim() : null;
  const entryCount = enabled.reduce((sum, section) => sum + section.entries.length, 0);
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'digital-will-summary',
    // The product name is the headline. The stored plan title (often the legacy "Home Digital Will") is a label on the status line, and the
    // plan's own completionPercent is self-reported, so it is not shown: the governed handoff readiness below is the one figure.
    title: 'Home Continuity Plan',
    body: [
      `${savedTitle ? `${savedTitle} · ` : ''}${will.status === 'ACTIVE' ? 'Published' : readableCode(will.status).replace(/^./, (c) => c.toUpperCase())}, with ${entryCount} entr${entryCount === 1 ? 'y' : 'ies'} across ${enabled.length} section${enabled.length === 1 ? '' : 's'} and ${will.trustedContacts.length} trusted contact${will.trustedContacts.length === 1 ? '' : 's'}.`,
      will.lastReviewedAt ? `Last reviewed ${humanDate(new Date(will.lastReviewedAt))}.` : 'Not reviewed yet.',
    ].join(' '),
    tone: handoff.state === 'READY' ? 'DEFAULT' : 'CAUTION',
    // The plan header (FRD v1.393): product name, the saved title as a label, and status, last-reviewed and handoff readiness as separate chips.
    headline: 'Home Continuity Plan',
    supportLine: `${savedTitle ? `${savedTitle} · ` : ''}${entryCount} entr${entryCount === 1 ? 'y' : 'ies'} across ${enabled.length} section${enabled.length === 1 ? '' : 's'} and ${will.trustedContacts.length} trusted contact${will.trustedContacts.length === 1 ? '' : 's'}.`,
    chips: [
      { label: will.status === 'ACTIVE' ? 'Published' : handoff.state === 'READY' ? 'Draft · ready to publish' : 'Draft', tone: will.status === 'ACTIVE' ? 'POSITIVE' as const : 'DEFAULT' as const },
      { label: will.lastReviewedAt ? `Last reviewed ${humanDate(new Date(will.lastReviewedAt))}` : 'Not reviewed yet', tone: will.lastReviewedAt ? 'DEFAULT' as const : 'CAUTION' as const },
      { label: digitalWillHandoffProgress(handoff.missingRequirements, entryCount).basis, tone: handoff.state === 'READY' ? 'POSITIVE' as const : 'CAUTION' as const },
    ],
    // A calm answer drops summary actions, so the plan's own operations live on the plan toolbar (the list header) whenever the list exists.
    actions: will.sections.length || will.trustedContacts.length ? [] : planActions,
  }];
  // IW-PRES-020 (FRD v1.94): the handoff requirements as a ring, ahead of the not-ready note and the plan's sections.
  blocks.push(digitalWillHandoffProgress(handoff.missingRequirements, entryCount, { emergencySectionId: will.sections.find((section) => section.type === 'EMERGENCY')?.id, planId: will.id, primaryContactId: will.trustedContacts.find((contact) => contact.isPrimary)?.id }));
  const sections = [
    ...will.sections.map((section) => ({
      id: `digital-will-section-${section.id}`, title: `${section.title || readableCode(section.type)}${section.isEnabled ? '' : ' — Disabled'}`, count: section.isEnabled ? section.entries.length : 0,
      items: [{ id: section.id, title: 'Manage section', description: section.description, meta: [section.isEnabled ? 'Enabled' : 'Disabled', `type:${section.type}`], status: section.isEnabled ? 'ENABLED' : 'DISABLED', href: null, entityType: 'HOME_DIGITAL_WILL_SECTION', actions: [
        { id: 'ENTRY_CREATE', label: 'Add entry', interactionType: 'MUTATE_RECORD' as const, message: 'Add an entry to this home continuity plan section', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' as const },
        { id: 'SECTION_EDIT', label: 'Edit section', interactionType: 'MUTATE_RECORD' as const, message: 'Edit this home continuity plan section', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
        { id: 'SECTION_MOVE_UP', label: 'Move up', interactionType: 'MUTATE_RECORD' as const, message: 'Move this home continuity plan section up', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
        { id: 'SECTION_MOVE_DOWN', label: 'Move down', interactionType: 'MUTATE_RECORD' as const, message: 'Move this home continuity plan section down', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
        { id: 'SECTION_DELETE', label: 'Delete section', interactionType: 'MUTATE_RECORD' as const, message: 'Delete this home continuity plan section', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
      ] }, ...(section.isEnabled ? section.entries : []).map((entry) => ({
        id: entry.id,
        title: entry.title,
        description: null,
        meta: [
          readableCode(entry.entryType),
          ...(entry.priority === 'HIGH' || entry.priority === 'CRITICAL' ? [`${readableCode(entry.priority)} priority`] : []),
          ...(entry.isEmergency ? ['Emergency'] : []),
          ...(entry.isPinned ? ['Pinned'] : []),
        ],
        status: String(entry.priority),
        href: null,
        entityType: 'HOME_DIGITAL_WILL_ENTRY',
        actions: [
          { id: 'ENTRY_EDIT', label: 'Edit', interactionType: 'MUTATE_RECORD' as const, message: 'Edit this home continuity plan entry', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' as const },
          { id: 'ENTRY_MOVE_UP', label: 'Move up', interactionType: 'MUTATE_RECORD' as const, message: 'Move this home continuity plan entry up', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
          { id: 'ENTRY_MOVE_DOWN', label: 'Move down', interactionType: 'MUTATE_RECORD' as const, message: 'Move this home continuity plan entry down', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
          { id: 'ENTRY_DELETE', label: 'Delete', interactionType: 'MUTATE_RECORD' as const, message: 'Delete this home continuity plan entry', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
        ],
      }))],
    })),
    ...(will.trustedContacts.length ? [{
      id: 'digital-will-contacts', title: 'Trusted contacts', count: will.trustedContacts.length,
      items: will.trustedContacts.map((contact) => ({
        id: contact.id,
        title: contact.name,
        description: null,
        meta: [
          readableCode(contact.role),
          `${readableCode(contact.accessLevel)} access`,
          ...(contact.isPrimary ? ['Primary'] : []),
        ],
        status: contact.isPrimary ? 'PRIMARY' : 'CONTACT',
        href: null,
        entityType: 'HOME_DIGITAL_WILL_CONTACT',
        actions: [
          { id: 'CONTACT_EDIT', label: 'Edit', interactionType: 'MUTATE_RECORD' as const, message: 'Edit this trusted contact', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'PRIMARY' as const },
          ...(!contact.isPrimary ? [{ id: 'CONTACT_PRIMARY', label: 'Make primary', interactionType: 'MUTATE_RECORD' as const, message: 'Make this my primary trusted contact', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const }] : []),
          { id: 'CONTACT_DELETE', label: 'Delete', interactionType: 'MUTATE_RECORD' as const, message: 'Delete this trusted contact', operationId: 'HOME_DIGITAL_WILL_CREATE', style: 'SECONDARY' as const },
        ],
      })),
    }] : []),
  ];
  if (sections.length) {
    const deliveredCount = sections.reduce((sum, section) => sum + section.items.length, 0);
    blocks.push({ type: 'GROUPED_LIST', filters: [], id: 'digital-will-items', title: 'What the plan holds', description: 'Entry titles by section and who can see the plan. Entry details are not shown here.', sections,
      collection: collectionDescriptor({ sourceTotal: deliveredCount, fetchedCount: deliveredCount, sections, nextPageAvailable: false }), actions: ([
        ...planActions,
        // The readiness checklist owns "Add trusted contact" until a primary contact exists; after that it is a general management action.
        ...(handoff.missingRequirements.includes('primary-trusted-contact') ? [] : [
          { id: 'home-continuity-add-contact', label: 'Add trusted contact', interactionType: 'START_WORKFLOW', message: 'Add a trusted contact to my home continuity plan', operationId: 'HOME_DIGITAL_WILL_CREATE', entityType: 'HOME_DIGITAL_WILL_EDITOR', entityId: will.id, actionId: 'CONTACT_CREATE', style: 'PRIMARY' },
        ]),
        ...(will.sections.length < 8 ? [{ id: 'home-continuity-restore-section', label: 'Restore section', interactionType: 'START_WORKFLOW' as const, message: 'Restore a section in my home continuity plan', operationId: 'HOME_DIGITAL_WILL_CREATE' as const, entityType: 'HOME_DIGITAL_WILL_EDITOR', entityId: will.id, actionId: 'SECTION_CREATE', style: 'SECONDARY' as const }] : []),
      ] as Extract<AskPresentationBlock, { type: 'GROUPED_LIST' }>['actions']).map((action) => (action.id === 'home-continuity-publish' ? action : { ...action, style: 'SECONDARY' as const })) });  // one primary on the toolbar: Mark plan ready, when eligible
  }
  blocks.push(boundary);
  return {
    status: 'ANSWERED',
    reasonCode: handoff.state === 'READY' ? 'DIGITAL_WILL_READY' : 'DIGITAL_WILL_NEEDS_CONTEXT',
    blocks,
    suggestions: [],
  };
}

async function digitalWillResult(userId: string, propertyId: string, role?: HouseholdRole): Promise<AskOperationResult> {
  const access = role ? { role } : await ensurePropertyAccess(userId, propertyId);
  return digitalWillFromView(await new HomeDigitalWillService().getByProperty(propertyId), propertyId, access.role !== HouseholdRole.VIEWER);
}

registerCapabilityHandler('home-digital-will.read', async (envelope, deps) => digitalWillResult(envelope.userId, envelope.propertyId!, deps?.propertyAccess?.role));
