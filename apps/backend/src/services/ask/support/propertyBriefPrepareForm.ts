import { z } from 'zod';
import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';
import {
  PROPERTY_BRIEF_PURPOSES, PROPERTY_BRIEF_SECTIONS, PROPERTY_BRIEF_TEMPLATES, type PropertyBriefPurposeInput, type PropertyBriefSectionInput,
} from '../../../propertyBrief/propertyBrief.contracts';
import { PROPERTY_BRIEF_PREPARE_CAPTURE_KEY } from './propertyBriefConstants';

// The form that prepares a report (owner review 2026-12-31). Who it is for comes first, and the sections shown are the ones that reader may have,
// with that reader's usual ones chosen. Private records are their own question, and agreeing to include them is part of the final review, which
// names them; the form no longer asks for an acknowledgement that may not apply.
export const BRIEF_SECTION_LABELS: Record<PropertyBriefSectionInput, string> = {
  PROPERTY_FACTS: 'Home facts', VERIFIED_HISTORY: 'Confirmed history', DOCUMENTS: 'Documents', OPEN_UNKNOWNS: 'What isn’t known yet', CLAIMS: 'Insurance claims',
  INSURANCE: 'Insurance policies', WARRANTIES: 'Warranties', MATERIAL_SPECS: 'Paint and materials', PERMITS: 'Permits', EMERGENCY_INFO: 'Emergency contacts and instructions',
};
const NEVER_SHARED: Partial<Record<PropertyBriefPurposeInput, string>> = {
  CONTRACTOR_SERVICE_PROFESSIONAL: 'A contractor never sees your claims, insurance or emergency details.',
  PROSPECTIVE_BUYER: 'A buyer never sees your claims, insurance or emergency details.',
  LISTING_AGENT: 'An agent never sees your claims, insurance or emergency details.',
  INSURER_CLAIM_SUPPORT: 'An insurer never sees your emergency details.',
};
const sectionsKey = (purpose: PropertyBriefPurposeInput) => `sections_${purpose}`;
const privateKey = (purpose: PropertyBriefPurposeInput) => `private_${purpose}`;
const offered = (purpose: PropertyBriefPurposeInput) => {
  const { allowedSections, sensitiveSections } = PROPERTY_BRIEF_TEMPLATES[purpose];
  return {
    open: allowedSections.filter((section) => !sensitiveSections.includes(section)),
    // Documents are chosen by name, which is what includes them.
    private: allowedSections.filter((section) => sensitiveSections.includes(section) && section !== 'DOCUMENTS'),
  };
};
const choices = (sections: PropertyBriefSectionInput[]) => sections.map((value) => ({ value, label: BRIEF_SECTION_LABELS[value] }));

export const PropertyBriefPrepareInputSchema = z.object({
  purpose: z.enum(PROPERTY_BRIEF_PURPOSES), title: z.string().trim().max(160).nullish(), documentIds: z.array(z.string().uuid()).nullish(),
}).catchall(z.unknown()).transform((answer, ctx) => {
  const sections = z.array(z.enum(PROPERTY_BRIEF_SECTIONS)).nullish();
  const open = sections.safeParse(answer[sectionsKey(answer.purpose)]);
  const priv = sections.safeParse(answer[privateKey(answer.purpose)]);
  const { open: mayOpen, private: mayPrivate } = offered(answer.purpose);
  if (!open.success || !priv.success || (open.data ?? []).some((section) => !mayOpen.includes(section)) || (priv.data ?? []).some((section) => !mayPrivate.includes(section))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'These sections are not available for this reader.' });
    return z.NEVER;
  }
  const documentIds = answer.documentIds ?? [];
  const privateSections = [...(priv.data ?? []), ...(documentIds.length ? ['DOCUMENTS' as const] : [])];
  const selectedSections = PROPERTY_BRIEF_SECTIONS.filter((section) => (open.data ?? []).includes(section) || privateSections.includes(section));
  if (!selectedSections.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose at least one section.' });
    return z.NEVER;
  }
  // Agreed to on the review, which lists the private sections and says so in the consent line.
  return { purpose: answer.purpose, title: answer.title ?? null, selectedSections, documentIds, acknowledgeSensitiveSections: privateSections.length > 0 };
});
export type PropertyBriefPrepareInput = z.infer<typeof PropertyBriefPrepareInputSchema>;

export const privateBriefSections = (purpose: PropertyBriefPurposeInput, sections: readonly PropertyBriefSectionInput[]): string[] =>
  sections.filter((section) => PROPERTY_BRIEF_TEMPLATES[purpose].sensitiveSections.includes(section)).map((section) => BRIEF_SECTION_LABELS[section]);

export function propertyBriefPrepareCapture(documents: ReadonlyArray<{ id: string; name: string }>, purpose: PropertyBriefPurposeInput | null = null): AskCaptureRequest {
  const when = (value: PropertyBriefPurposeInput) => ({ fieldKey: 'purpose', operator: 'EQUALS' as const, value });
  const usual = (value: PropertyBriefPurposeInput, sections: PropertyBriefSectionInput[]) => PROPERTY_BRIEF_TEMPLATES[value].defaultSections.filter((section) => sections.includes(section));
  return {
    requirementId: 'property-brief-prepare-input', captureKey: PROPERTY_BRIEF_PREPARE_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', presentation: 'FORM',
    title: 'Prepare a property brief', question: 'Who is this brief for, and what should it include?',
    helpText: 'The usual sections for that reader are already chosen. Nothing is shared: you can read the finished brief first.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'purpose', label: 'Who it’s for', required: true, inputSchema: { type: 'SINGLE_SELECT', options: PROPERTY_BRIEF_PURPOSES.map((value) => ({ value, label: PROPERTY_BRIEF_TEMPLATES[value].label })) } },
      ...PROPERTY_BRIEF_PURPOSES.map((value) => ({
        key: sectionsKey(value), label: 'What to include', required: true, when: when(value), ...(NEVER_SHARED[value] ? { helpText: NEVER_SHARED[value] } : {}),
        inputSchema: { type: 'MULTI_SELECT' as const, options: choices(offered(value).open), maxItems: offered(value).open.length },
      })),
      ...PROPERTY_BRIEF_PURPOSES.filter((value) => offered(value).private.length).map((value) => ({
        key: privateKey(value), label: 'Private records to include', required: false, when: when(value), helpText: 'Left out unless you choose them. The review lists them before anything is created.',
        inputSchema: { type: 'MULTI_SELECT' as const, options: choices(offered(value).private), maxItems: offered(value).private.length },
      })),
      ...(documents.length ? [{ key: 'documentIds', label: 'Documents to include', required: false, helpText: 'Only documents that have been checked can be included.', inputSchema: { type: 'MULTI_SELECT' as const, options: documents.map((document) => ({ value: document.id, label: document.name })), maxItems: 25 } }] : []),
      { key: 'title', label: 'Name for this brief', required: false, inputSchema: { type: 'SHORT_TEXT' as const, maxLength: 160 } },
    ] },
    currentAnswer: {
      purpose: purpose ?? 'HOMEOWNER_REFERENCE', documentIds: [],
      ...Object.fromEntries(PROPERTY_BRIEF_PURPOSES.flatMap((value) => {
        const { open, private: priv } = offered(value);
        return [[sectionsKey(value), usual(value, open)], ...(priv.length ? [[privateKey(value), usual(value, priv)]] : [])];
      })),
    },
    allowNotSure: false, sensitivity: 'SECURITY', destinationLabel: 'Saved as a brief after you confirm; not shared', confirmationText: null, expectedContextVersion: 'property-brief-live',
  };
}
