// Insurance policies in Ask (register "Insurance policies"; FRD v1.475): the policy list on the coverage answer, and add, edit and delete behind a review
// and a confirmation. Writes are home-management's own createInsurancePolicy / updateInsurancePolicy / deleteInsurancePolicy, the calls Desktop's Insurance
// page makes. A policy belongs to the homeowner profile that recorded it: Ask lists and changes only the caller's own policies for this home, and a policy
// can be added only by the profile that owns the home record (the canonical create refuses otherwise).
import { createHash } from 'node:crypto';
import { HouseholdRole, type Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';
import type { AskOperationResult } from '../askOperationRegistry';
import type { ConfirmCapabilityContext, ConfirmCapabilityResult } from '../confirmCapabilityHandlerRegistry';
import { reconcileAskExecutionSideEffects } from '../execution/executeOperation';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { humanDate } from '../askFormatting';
import { collectionDescriptor } from '../support/collectionDescriptor';
import * as HomeManagementService from '../../home-management.service';
import { refreshOpenComparisonsForPolicy } from '../../coverageComparison.service';
import { logger } from '../../../lib/logger';
import {
  INSURANCE_POLICY_ACTION_IDS, INSURANCE_POLICY_CAPTURE_KEY, INSURANCE_POLICY_ENTITY_TYPE, INSURANCE_POLICY_MESSAGES, insurancePolicyChanges, changedPolicyTermFacts, deductibleWords, INSURANCE_COVERAGE_TYPES, insurancePolicyTermFacts, insurancePolicyTermLines, insurancePolicySeedFromMessage, unreadableInsuranceAmount, maskedPolicyNumber, money, parseInsurancePolicyAnswer,
  type InsurancePolicyEntry, type InsurancePolicyForm, type InsurancePolicyKind, nonHomePolicyKind, insurancePerilOf, INSURANCE_PERIL_GENERAL,
} from '../support/insurancePolicyCommand';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const stale = (message: string, code = 'ASK_CONFIRMATION_NOT_ACTIVE') => Object.assign(new Error(message), { code });
const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : '');

interface PolicyTermRow { verificationStatus: string; facts: Array<{ factKey: string; amountValue: unknown; textValue: string | null }> }
interface PolicyRow { id: string; carrierName: string; policyNumber: string; coverageType: string | null; premiumAmount: unknown; deductibleCents?: number | null; deductibleAmount?: unknown; personalPropertyLimitCents?: number | null; startDate: Date | null; expiryDate: Date | null; updatedAt: Date; terms?: PolicyTermRow[] }
const SELECT = { id: true, carrierName: true, policyNumber: true, coverageType: true, premiumAmount: true, deductibleCents: true, deductibleAmount: true, personalPropertyLimitCents: true, startDate: true, expiryDate: true, updatedAt: true,
  terms: { orderBy: [{ termStart: 'desc' }, { createdAt: 'desc' }], take: 10, select: { verificationStatus: true, facts: { where: { confirmationStatus: 'CONFIRMED' }, select: { factKey: true, amountValue: true, textValue: true } } } },
} satisfies Prisma.InsurancePolicySelect;
/** The confirmed terms an edit starts from: the newest verified ones, which is also what a comparison is made against. */
const termOf = (row: Pick<PolicyRow, 'terms'>) => {
  const facts = new Map(((row.terms ?? []).find((term) => term.verificationStatus === 'VERIFIED') ?? row.terms?.[0])?.facts.map((fact) => [fact.factKey, fact]) ?? []);
  const amount = (key: string) => (facts.get(key)?.amountValue != null ? Number(facts.get(key)!.amountValue) : null);
  const share = (key: string) => { const value = Number.parseFloat(facts.get(key)?.textValue ?? ''); return Number.isFinite(value) ? value : null; };
  return { deductiblePercent: share('ALL_PERIL_DEDUCTIBLE_PERCENT'), windHailPercent: share('WIND_HAIL_DEDUCTIBLE_PERCENT'), dwellingLimit: amount('DWELLING_LIMIT'), personalPropertyLimit: amount('PERSONAL_PROPERTY_LIMIT'), liabilityLimit: amount('LIABILITY_LIMIT') };
};
const formOf = (row: PolicyRow): InsurancePolicyForm => {
  const term = termOf(row);
  return {
  carrierName: row.carrierName, policyNumber: row.policyNumber, coverageType: row.coverageType || 'Homeowner', premiumAmount: Number(row.premiumAmount ?? 0), startDate: day(row.startDate), expiryDate: day(row.expiryDate),
  deductible: row.deductibleCents != null ? row.deductibleCents / 100 : row.deductibleAmount != null ? Number(row.deductibleAmount) : null,
    ...term, personalPropertyLimit: term.personalPropertyLimit ?? (row.personalPropertyLimitCents != null ? row.personalPropertyLimitCents / 100 : null),
  };
};
const versionOf = (row: PolicyRow) => sha(`insurance-policy:${row.id}:${row.updatedAt.toISOString()}`);

const ownProfileId = async (userId: string): Promise<string | null> => (await prisma.homeownerProfile.findFirst({ where: { userId }, select: { id: true } }))?.id ?? null;
const addAction = (style: 'PRIMARY' | 'SECONDARY' = 'PRIMARY') => ({ id: INSURANCE_POLICY_ACTION_IDS.ADD, label: 'Add an insurance policy', interactionType: 'START_WORKFLOW' as const, message: INSURANCE_POLICY_MESSAGES.ADD, operationId: 'COVERAGE_COMMAND' as const, style });
const backAction = { id: 'insurance-policies-show', label: 'Show my insurance policies', interactionType: 'START_WORKFLOW' as const, message: 'Show my insurance policies', operationId: 'COVERAGE_GAPS' as const, style: 'SECONDARY' as const };
const unavailable = (reasonCode: string, title: string, body: string): AskOperationResult => ({
  status: 'NOT_APPLICABLE', reasonCode, blocks: [{ type: 'SUMMARY', id: 'insurance-policy-unavailable', title, body, tone: 'CAUTION', actions: [backAction] }], suggestions: [],
});

/**
 * The read: every policy recorded for this home, so the shared-home answer is truthful, each labelled with who recorded it. A policy belongs to the
 * profile that recorded it, so Edit and Delete appear only on the caller's own, and Add appears only to the profile that owns the home record (the canonical
 * create refuses anyone else), never to a member who would be refused. Everyone else's policies are read-only.
 */
export async function insurancePoliciesResult(userId: string, propertyId: string): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const canWrite = access.role !== HouseholdRole.VIEWER;
  const profileId = await ownProfileId(userId);
  const [rows, ownsHome]: [Array<PolicyRow & { homeownerProfileId: string; homeownerProfile: { user: { firstName: string | null } | null } | null }>, boolean] = await Promise.all([
    prisma.insurancePolicy.findMany({
      where: { propertyId }, orderBy: [{ expiryDate: 'asc' }, { id: 'asc' }], take: 50,
      select: { ...SELECT, homeownerProfileId: true, homeownerProfile: { select: { user: { select: { firstName: true } } } } },
    }) as never,
    profileId && canWrite ? prisma.property.findFirst({ where: { id: propertyId, homeownerProfileId: profileId }, select: { id: true } }).then(Boolean) : Promise.resolve(false),
  ]);
  const canAdd = canWrite && ownsHome;
  const mine = (row: { homeownerProfileId: string }) => Boolean(profileId) && row.homeownerProfileId === profileId;
  const now = Date.now();
  const status = (row: PolicyRow) => (!row.startDate || !row.expiryDate
    ? 'NEEDS_REVIEW'
    : row.startDate.getTime() > now
      ? 'STARTS_LATER'
      : row.expiryDate.getTime() < now
        ? 'EXPIRED'
        : row.expiryDate.getTime() - now <= 60 * 86_400_000 ? 'EXPIRING' : 'ACTIVE');
  const contextVersion = sha(JSON.stringify(rows.map((row) => [row.id, row.updatedAt.toISOString()])));
  const recordedBy = (row: (typeof rows)[number]) => (mine(row) ? 'Recorded by you' : row.homeownerProfile?.user?.firstName?.trim() ? `Recorded by ${row.homeownerProfile.user.firstName.trim()}` : 'Recorded by another household member');
  if (!rows.length) return {
    status: 'ANSWERED', reasonCode: 'INSURANCE_POLICIES_NONE', contextVersion,
    blocks: [{
      type: 'EMPTY_STATE', id: 'insurance-policies-empty', title: 'No insurance policy recorded for this home',
      body: canAdd ? 'Add a policy to track its renewal, premium and documents. Nothing is saved until you confirm.'
        : canWrite ? 'Only the member whose profile owns this home record can add a policy.' : 'A contributor or owner can add a policy.',
      actions: canAdd ? [addAction()] : [],
    }],
    suggestions: [],
  };
  const own = rows.filter(mine).length;
  const nextRenewal = rows.filter((row) => row.expiryDate && row.expiryDate.getTime() >= now).sort((left, right) => left.expiryDate!.getTime() - right.expiryDate!.getTime())[0] ?? null;
  const daysUntil = (date: Date) => Math.max(0, Math.ceil((date.getTime() - now) / 86_400_000));
  const summary = {
    type: 'SUMMARY' as const, id: 'insurance-policies-summary',
    title: `${rows.length} insurance ${rows.length === 1 ? 'policy' : 'policies'} recorded for this home`,
    body: [
      `${rows.filter((row) => status(row) === 'EXPIRING').length} expiring within 60 days.`,
      // Browser run 2026-12-16: name the next renewal, so "which policies expire soon" is answered even when none is inside 60 days.
      nextRenewal ? `The next renewal is ${nextRenewal.carrierName} on ${humanDate(nextRenewal.expiryDate!) ?? day(nextRenewal.expiryDate)}, in ${daysUntil(nextRenewal.expiryDate!)} days.` : null,
      own === rows.length ? (rows.length === 1 ? 'Recorded under your profile.' : 'All were recorded under your profile.') : own ? `${own} recorded under your profile; you can change only those.` : 'None were recorded under your profile, so they are shown for reading only.',
    ].filter(Boolean).join(' '),
    tone: rows.some((row) => status(row) === 'EXPIRING' || status(row) === 'EXPIRED') ? 'CAUTION' as const : 'DEFAULT' as const,
    actions: [],
  };
  const rowAction = (id: string, label: string, message: string) => ({ id, label, message, style: 'SECONDARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'COVERAGE_COMMAND' as const });
  const sections = [{
    id: 'insurance-policies', title: 'Insurance policies', count: rows.length,
    items: rows.map((row) => ({
      id: row.id, title: row.carrierName, entityType: INSURANCE_POLICY_ENTITY_TYPE, href: null,
      description: `${row.coverageType || 'Homeowner'} · policy ${maskedPolicyNumber(row.policyNumber)}`,
      status: status(row),
      meta: [
        row.premiumAmount != null ? `${money(Number(row.premiumAmount))} a year (about ${money(Number(row.premiumAmount) / 12)} a month)` : 'No premium recorded',
        row.startDate ? `Starts ${humanDate(row.startDate) ?? day(row.startDate)}` : 'No start date recorded',
        row.expiryDate ? `Expires ${humanDate(row.expiryDate) ?? day(row.expiryDate)}` : 'No expiry date recorded',
        ...((form) => [deductibleWords(form) ? `Deductible ${deductibleWords(form)}` : null, ...insurancePolicyTermLines(form).map((line) => `${line.label} ${line.value}`)])(formOf(row)).filter((line): line is string => line !== null),
        recordedBy(row),
      ],
      actions: canWrite && mine(row) ? [rowAction(INSURANCE_POLICY_ACTION_IDS.EDIT, 'Edit policy', INSURANCE_POLICY_MESSAGES.EDIT), rowAction(INSURANCE_POLICY_ACTION_IDS.DELETE, 'Delete policy', INSURANCE_POLICY_MESSAGES.DELETE)] : undefined,
    })),
  }];
  return {
    status: 'ANSWERED', reasonCode: 'INSURANCE_POLICIES_LISTED', contextVersion,
    blocks: [summary, {
      type: 'GROUPED_LIST', filters: [], id: 'insurance-policies-list', title: 'Insurance policies', sections,
      collection: collectionDescriptor({ sourceTotal: rows.length, fetchedCount: rows.length, sections, nextPageAvailable: false }),
      actions: canAdd ? [addAction('PRIMARY')] : [],
    }],
    suggestions: [],
  };
}

/**
 * "Does my policy cover flood?", "Am I covered for water damage?", "Is my home underinsured?" (browser run 2026-12-16). Ask holds the policy record
 * (company, type, dates, premium), rarely its terms, so the answer starts from the recorded policy, says plainly what it cannot tell, and adds what a
 * standard homeowners policy usually does, labelled as general.
 */
export async function insuranceCoverageQuestionResult(userId: string, propertyId: string, message: string): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  const peril = insurancePerilOf(message) ?? 'WATER';
  const general = INSURANCE_PERIL_GENERAL[peril];
  const rows = await prisma.insurancePolicy.findMany({
    where: { propertyId }, orderBy: [{ expiryDate: 'desc' }, { id: 'asc' }], take: 20,
    select: { id: true, carrierName: true, coverageType: true, expiryDate: true, coverageJson: true, personalPropertyLimitCents: true, deductibleAmount: true, deductibleCents: true, terms: SELECT.terms },
  });
  const now = Date.now();
  const current = rows.filter((row) => !row.expiryDate || row.expiryDate.getTime() >= now);
  const policies = current.length ? current : rows;
  const generalBlock = { type: 'SUMMARY' as const, id: 'insurance-coverage-general', title: 'In general', body: `${general.general} This is general information, not what your policy says.`, tone: 'DEFAULT' as const, actions: [] };
  const itemGapsAction = { id: 'coverage-item-gaps', label: 'Which items have no coverage?', message: 'Which items have coverage gaps?', operationId: 'COVERAGE_GAPS' as const, interactionType: 'START_WORKFLOW' as const, style: 'SECONDARY' as const };
  const canAdd = access.role !== HouseholdRole.VIEWER;
  if (!policies.length) {
    return {
      status: 'READY_WITH_LIMITATIONS', reasonCode: 'INSURANCE_COVERAGE_NO_POLICY',
      blocks: [{ type: 'SUMMARY', id: 'insurance-coverage-answer', title: 'No insurance policy is recorded for this home',
        body: `Without the policy on record I can’t tell whether this home is covered for ${general.noun}.`, tone: 'CAUTION', actions: canAdd ? [addAction()] : [] }, generalBlock],
      suggestions: [],
    };
  }
  const label = (row: (typeof policies)[number]) => `${row.carrierName} ${(row.coverageType || 'homeowner').toLowerCase()} policy`;
  const floodPolicy = peril === 'FLOOD' ? policies.find((row) => /flood/i.test(row.coverageType ?? '')) : undefined;
  const lead = policies[0];
  const withTerms = policies.filter((row) => row.coverageJson && typeof row.coverageJson === 'object' && Object.keys(row.coverageJson as object).length > 0);
  let title: string; let body: string;
  if (floodPolicy) {
    title = `A flood policy is recorded: ${floodPolicy.carrierName}`;
    body = `${floodPolicy.carrierName} is recorded as a flood policy${floodPolicy.expiryDate ? `, expiring ${humanDate(floodPolicy.expiryDate) ?? day(floodPolicy.expiryDate)}` : ''}. Its limits and deductible are on the policy’s declarations page.`;
  } else if (peril === 'ADEQUACY' && termOf(lead as never).dwellingLimit != null) {
    title = `Your ${label(lead)} has a dwelling limit of ${money(termOf(lead as never).dwellingLimit!)}`;
    body = `That is the most it pays to rebuild the house. Whether it is enough depends on what rebuilding would cost, which isn’t in your home record and is not the same as the market value. ${lead.carrierName} or your agent can estimate the rebuild cost to compare with it.`;
    const personal = policies.find((row) => row.personalPropertyLimitCents != null);
    title = `I can’t tell whether your ${label(lead)} is enough`;
    body = `Its dwelling coverage limit isn’t recorded in your home record, so I can’t compare it with the cost to rebuild your home.${personal ? ` The ${personal.carrierName} policy records a personal property limit of ${money((personal.personalPropertyLimitCents ?? 0) / 100)}.` : ''} Your declarations page lists the dwelling limit; ${lead.carrierName} or your agent can confirm the rebuild estimate.`;
  } else {
    title = `Your ${label(lead)} doesn’t record what it covers`;
    body = `${policies.length === 1 ? 'The policy is' : `${policies.length} policies are`} recorded, but ${withTerms.length ? 'the recorded terms don’t say' : (policies.length === 1 ? 'not its coverage terms' : 'not their coverage terms')}, so I can’t tell whether ${policies.length === 1 ? 'it covers' : 'they cover'} ${general.noun}. The declarations page${peril === 'FLOOD' ? ' (look for a flood endorsement)' : ''} or ${lead.carrierName} can confirm it.`;
  }
  return {
    status: 'READY_WITH_LIMITATIONS', reasonCode: floodPolicy ? 'INSURANCE_COVERAGE_FLOOD_POLICY_RECORDED' : 'INSURANCE_COVERAGE_TERMS_NOT_RECORDED',
    blocks: [{ type: 'SUMMARY', id: 'insurance-coverage-answer', title, body, tone: floodPolicy ? 'DEFAULT' : 'CAUTION', actions: [itemGapsAction] }, generalBlock],
    suggestions: [],
  };
}

/** The form's own answers: a percentage deductible is entered as one, so the dollars worked out from it are not shown as an entry. */
function entryAnswer(entered: InsurancePolicyEntry): Record<string, unknown> {
  const percent = entered.deductiblePercent != null;
  return { ...entered, premiumPeriod: entered.premiumPeriod ?? 'YEAR', deductibleKind: percent ? 'PERCENT' : 'AMOUNT', ...(percent ? { deductible: null } : {}) };
}

const LIMITS_GROUP = { id: 'limits', title: 'What it pays, at most', description: 'From the declarations page. Leave a limit blank if you don’t have it.', fieldKeys: ['dwellingLimit', 'personalPropertyLimit', 'liabilityLimit'] };

function formCapture(kind: 'ADD' | 'EDIT', contextVersion: string, entered: InsurancePolicyEntry = {}, limitsFirst = false): AskCaptureRequest {
  // IP-09: the date inputs take { precision, value }; a bare "2027-06-30" left both dates blank in the edit form. validateInsurancePolicyForm accepts either shape.
  const answer = Object.fromEntries(Object.entries(entryAnswer(entered)).filter(([key, value]) => value !== undefined && value !== null && value !== '' && (value !== 0 || key === 'deductible'))
    .map(([key, value]) => ((key === 'startDate' || key === 'expiryDate') && typeof value === 'string' ? [key, { precision: 'EXACT_DATE', value: value.slice(0, 10) }] : [key, value])));
  return {
    requirementId: 'insurance-policy-inputs', captureKey: INSURANCE_POLICY_CAPTURE_KEY, classification: 'WORKFLOW_INPUT', state: 'UNKNOWN', sensitivity: 'FINANCIAL', saves: 'AFTER_REVIEW',
    title: kind === 'ADD' ? 'Add an insurance policy' : 'Change this insurance policy', question: kind === 'ADD' ? 'What does the policy say?' : 'What should change?',
    helpText: kind === 'ADD' ? 'Nothing is saved until you review and confirm.' : 'Change only what is wrong; you will review the changes before they are saved.',
    inputSchema: { type: 'GROUP', fields: [
      { key: 'carrierName', label: 'Insurance company', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 120 } },
      { key: 'policyNumber', label: 'Policy number', required: true, inputSchema: { type: 'SHORT_TEXT', maxLength: 60 } },
      { key: 'coverageType', label: 'Coverage type', helpText: 'Choose one, or type what the policy calls it.', required: false, inputSchema: { type: 'SHORT_TEXT', maxLength: 60, suggestions: INSURANCE_COVERAGE_TYPES } },
      { key: 'premiumAmount', label: 'Premium', required: true, inputSchema: { type: 'NUMBER', min: 0.01, max: 10_000_000, unit: 'USD' } },
      { key: 'premiumPeriod', label: 'The premium is for', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [{ label: 'A year', value: 'YEAR' }, { label: 'A month', value: 'MONTH' }] } },
      { key: 'startDate', label: 'Policy starts', required: true, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: ['EXACT_DATE'], allowFuture: true } },
      { key: 'expiryDate', label: 'Policy expires', required: true, inputSchema: { type: 'APPROXIMATE_DATE', allowedPrecisions: ['EXACT_DATE'], allowFuture: true } },
      { key: 'deductibleKind', label: 'The deductible is', required: true, inputSchema: { type: 'SINGLE_SELECT', options: [{ label: 'A dollar amount', value: 'AMOUNT' }, { label: 'A percentage', value: 'PERCENT' }] } },
      { key: 'deductible', label: 'Deductible', required: false, inputSchema: { type: 'NUMBER', min: 0, max: 10_000_000, unit: 'USD' }, when: { fieldKey: 'deductibleKind', operator: 'EQUALS', value: 'AMOUNT' } },
      { key: 'deductiblePercent', label: 'Deductible (%)', helpText: 'A share of the dwelling limit. With that limit filled in, the dollar amount is worked out for you.', required: true, inputSchema: { type: 'NUMBER', min: 0.01, max: 100, unit: '%' }, when: { fieldKey: 'deductibleKind', operator: 'EQUALS', value: 'PERCENT' } },
      { key: 'dwellingLimit', label: 'Dwelling limit', helpText: 'The most the policy pays to rebuild the house. Often “Coverage A”.', required: false, inputSchema: { type: 'NUMBER', min: 1, max: 100_000_000, unit: 'USD' } },
      { key: 'personalPropertyLimit', label: 'Belongings limit', helpText: 'Personal property, often “Coverage C”.', required: false, inputSchema: { type: 'NUMBER', min: 0, max: 100_000_000, unit: 'USD' } },
      { key: 'liabilityLimit', label: 'Liability limit', helpText: 'Personal liability, often “Coverage E”.', required: false, inputSchema: { type: 'NUMBER', min: 0, max: 100_000_000, unit: 'USD' } },
      { key: 'windHailPercent', label: 'Wind and hail deductible (%)', helpText: 'Only if the policy has a separate one.', required: false, inputSchema: { type: 'NUMBER', min: 0.01, max: 100, unit: '%' } },
    ], groups: [
      ...(limitsFirst ? [LIMITS_GROUP] : []),
      { id: 'policy', title: 'The policy', fieldKeys: ['carrierName', 'policyNumber', 'coverageType', 'startDate', 'expiryDate'] },
      { id: 'cost', title: 'What you pay', fieldKeys: ['premiumAmount', 'premiumPeriod', 'deductibleKind', 'deductible', 'deductiblePercent', 'windHailPercent'] },
      ...(limitsFirst ? [] : [LIMITS_GROUP]),
    ] } as unknown as AskCaptureRequest['inputSchema'],
    currentAnswer: { coverageType: 'Homeowner', ...answer }, allowNotSure: false, destinationLabel: null, confirmationText: null, expectedContextVersion: contextVersion,
  } as AskCaptureRequest;
}

/** A premium given by the month says how the year was worked out. */
const annual = (form: InsurancePolicyForm, monthly?: number) => `${money(form.premiumAmount)}${monthly != null ? ` (${money(monthly)} a month × 12)` : ''}`;

type Launch = { kind: InsurancePolicyKind; entityId?: string | null; sourceExecutionId?: string | null; /** The insurer question the form was opened to answer. */ answering?: string | null };

/** The questions whose answer is a limit, so the limits come first on the form. */
const LIMIT_QUESTIONS = new Set(['CONFIRM_MATERIAL_LIMITS', 'CONFIRM_REVIEWED_FIELDS']);

export async function insurancePolicyCommandResult(userId: string, propertyId: string, launch: Launch, supplied?: Record<string, unknown>, message = ''): Promise<AskOperationResult> {
  const access = await ensurePropertyAccess(userId, propertyId);
  if (access.role === HouseholdRole.VIEWER) return { status: 'BLOCKED', reasonCode: 'ASK_PERMISSION_REQUIRED', blocks: [{ type: 'SUMMARY', id: 'insurance-policy-permission', title: 'A contributor or owner can change insurance policies', body: 'Your role can view this home but not change it. Nothing has changed.', tone: 'CAUTION', actions: [backAction] }], suggestions: [] };
  const profileId = await ownProfileId(userId);
  if (!profileId) return unavailable('INSURANCE_NO_HOMEOWNER_PROFILE', 'Policies are kept under a homeowner profile', 'This account has no homeowner profile to record a policy under. Nothing has changed.');
  const base = { sourceExecutionId: launch.sourceExecutionId ?? null, confirmationVersion: 1, confirmationExpiresAt: new Date(Date.now() + 30 * 60_000).toISOString() };
  const launchParameters = { insurancePolicyLaunch: { kind: launch.kind, entityId: launch.entityId ?? null, sourceExecutionId: launch.sourceExecutionId ?? null } };
  const confirmation = (id: string, title: string, description: string, confirmLabel: string, fields: Array<{ label: string; value: string }>) => ({
    confirmationId: `insurance-policy-${id}-1`, version: 1, title, description, fields, editableFields: [], confirmLabel, consentText: 'I authorize this change to the shared home record.', expiresAt: base.confirmationExpiresAt,
  });
  const review = (title: string, tone: 'DEFAULT' | 'CAUTION', body: string) => [{ type: 'SUMMARY' as const, id: 'insurance-policy-review', title, body, tone, actions: [] }];
  const invalid = (parsed: { reason: 'INVALID' | 'DATE_ORDER' }) => unavailable(parsed.reason === 'DATE_ORDER' ? 'INSURANCE_POLICY_DATE_ORDER' : 'INSURANCE_POLICY_INVALID', 'Check the policy',
    parsed.reason === 'DATE_ORDER' ? 'The policy must expire after it starts. Nothing has changed.' : 'Enter the company, a policy number, a premium above zero and valid dates. Nothing has changed.');

  if (launch.kind === 'ADD') {
    const ownsHome = await prisma.property.findFirst({ where: { id: propertyId, homeownerProfileId: profileId }, select: { id: true } });
    if (!ownsHome) return unavailable('INSURANCE_POLICY_NOT_HOME_OWNER', 'Only the home record\'s owner can add a policy', 'A policy is recorded under the profile that owns this home record, and yours does not. Nothing has changed.');
    const contextVersion = sha(`insurance-policy-add:${propertyId}`);
    const otherKind = !supplied ? nonHomePolicyKind(message) : null;
    if (otherKind) return {
      status: 'NOT_APPLICABLE', reasonCode: 'INSURANCE_POLICY_NOT_FOR_HOME', contextVersion, parameters: launchParameters,
      blocks: [{ type: 'SUMMARY', id: 'insurance-policy-not-home', title: `${/^[aeiou]/.test(otherKind) ? 'An' : 'A'} ${otherKind} insurance policy isn’t part of the home record`,
        body: 'Ask keeps the insurance that protects this home: homeowners, renters, flood, earthquake or umbrella cover. Nothing was opened or saved.', tone: 'CAUTION', actions: [addAction('SECONDARY')] }],
      suggestions: [],
    };
    if (!supplied) return {
      status: 'NEEDS_CONTEXT', reasonCode: 'INSURANCE_POLICY_ADD_INPUT_REQUIRED', contextVersion, parameters: launchParameters,
      blocks: [{ type: 'SUMMARY', id: 'insurance-policy-add-input', title: 'Add an insurance policy', body: 'Nothing has been saved yet. Enter the policy, then review it.', tone: 'DEFAULT', actions: [] }],
      captureRequests: [formCapture('ADD', contextVersion, insurancePolicySeedFromMessage(message))], suggestions: [],
    };
    const parsed = parseInsurancePolicyAnswer(supplied);
    if (!parsed.success) return invalid(parsed);
    const form = parsed.data;
    return {
      status: 'NEEDS_CONFIRMATION', reasonCode: 'INSURANCE_POLICY_ADD_CONFIRMATION_REQUIRED', contextVersion,
      parameters: { insurancePolicy: { kind: 'ADD', input: form }, insurancePolicyContextVersion: contextVersion, ...launchParameters, ...base },
      blocks: review(`Review the ${form.carrierName} policy`, 'DEFAULT', 'Nothing has changed yet.'),
      confirmation: confirmation(`add-${sha(`${form.carrierName}:${form.policyNumber}:${form.startDate}`).slice(0, 12)}`, `Add the ${form.carrierName} policy?`, 'This records the policy under your homeowner profile and refreshes coverage analysis. The values are saved as confirmed policy facts.', 'Add policy',
        [{ label: 'Insurance company', value: form.carrierName }, { label: 'Policy number', value: maskedPolicyNumber(form.policyNumber) }, { label: 'Coverage type', value: form.coverageType }, { label: 'Annual premium', value: annual(form, parsed.monthlyPremium) }, ...(deductibleWords(form) ? [{ label: 'Deductible', value: deductibleWords(form)! }] : []), ...insurancePolicyTermLines(form).map(({ label, value }) => ({ label, value })), { label: 'Starts', value: humanDate(new Date(`${form.startDate}T00:00:00.000Z`)) ?? form.startDate }, { label: 'Expires', value: humanDate(new Date(`${form.expiryDate}T00:00:00.000Z`)) ?? form.expiryDate }]),
      captureRequests: [formCapture('ADD', contextVersion, form)], suggestions: [],
    };
  }

  let row: PolicyRow | null = launch.entityId ? await prisma.insurancePolicy.findFirst({ where: { id: launch.entityId, propertyId, homeownerProfileId: profileId }, select: SELECT }) : null;
  if (!row && !launch.entityId) {
    const owned = await prisma.insurancePolicy.findMany({ where: { propertyId, homeownerProfileId: profileId }, orderBy: { expiryDate: 'asc' }, take: 50, select: SELECT });
    const text = message.toLowerCase();
    const named = owned.filter((candidate) => text.includes(candidate.carrierName.toLowerCase()));
    row = named.length === 1 ? named[0] : owned.length === 1 ? owned[0] : null;
  }
  if (!row) return unavailable('INSURANCE_POLICY_NOT_AVAILABLE', 'Ask can only change policies you recorded', 'This policy is gone or was recorded by another household member. Nothing has changed.');
  const contextVersion = versionOf(row);
  const current = formOf(row);

  if (launch.kind === 'DELETE') return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INSURANCE_POLICY_DELETE_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { insurancePolicy: { kind: 'DELETE', policyId: row.id }, insurancePolicyContextVersion: contextVersion, ...launchParameters, ...base },
    blocks: review(`Review deleting the ${row.carrierName} policy`, 'CAUTION', 'Nothing has changed yet. Deleting cannot be undone.'),
    confirmation: confirmation(`delete-${row.id}`, `Delete the ${row.carrierName} policy?`, 'This permanently removes the policy, and coverage analysis and the risk premium view are refreshed without it. Documents stay in Home Records.', 'Delete policy',
      [{ label: 'Insurance company', value: row.carrierName }, { label: 'Policy number', value: maskedPolicyNumber(row.policyNumber) }, { label: 'Expires', value: humanDate(row.expiryDate) ?? 'Not recorded' }]),
    suggestions: [],
  };

  const unreadable = supplied ? null : unreadableInsuranceAmount(message);
  if (!supplied) return {
    status: 'NEEDS_CONTEXT', reasonCode: 'INSURANCE_POLICY_EDIT_INPUT_REQUIRED', contextVersion, parameters: launchParameters,
    blocks: [{ type: 'SUMMARY', id: 'insurance-policy-edit-input', title: `Change the ${row.carrierName} policy`,
      body: `${unreadable ? `“${unreadable.text}” isn’t an amount, so the ${unreadable.label} was not changed. ` : ''}The form shows what is recorded. Change what is wrong, then review the changes.`,
      tone: unreadable ? 'CAUTION' : 'DEFAULT', actions: [] }],
    captureRequests: [formCapture('EDIT', contextVersion, { ...current, ...insurancePolicySeedFromMessage(message) }, LIMIT_QUESTIONS.has(launch.answering ?? ''))], suggestions: [],
  };
  const parsed = parseInsurancePolicyAnswer(supplied);
  if (!parsed.success) return invalid(parsed);
  const changes = insurancePolicyChanges(current, parsed.data);
  if (!changes.length) return unavailable('INSURANCE_POLICY_NO_CHANGE', 'Nothing to change', 'The details match what is already recorded. Nothing has changed.');
  const patch: Record<string, unknown> = Object.fromEntries(changes.map((change) => [change.field, parsed.data[change.field]]));
  // The dollars and the percentage are one answer.
  if ('deductible' in patch) patch.deductiblePercent = parsed.data.deductiblePercent ?? null;
  const shown = changes.map((change) => (change.field === 'premiumAmount' ? { ...change, after: annual(parsed.data, parsed.monthlyPremium) } : change));
  return {
    status: 'NEEDS_CONFIRMATION', reasonCode: 'INSURANCE_POLICY_EDIT_CONFIRMATION_REQUIRED', contextVersion,
    parameters: { insurancePolicy: { kind: 'EDIT', policyId: row.id, patch }, insurancePolicyContextVersion: contextVersion, ...launchParameters, ...base },
    blocks: review(`Review changes to the ${row.carrierName} policy`, 'DEFAULT', 'Nothing has changed yet.'),
    confirmation: confirmation(`edit-${row.id}`, `Save ${changes.length === 1 ? '1 change' : `${changes.length} changes`} to the ${row.carrierName} policy?`,
      'This updates the policy record and the terms a coverage review and a comparison use.', 'Save changes',
      [{ label: 'Policy', value: row.carrierName }, ...shown.map((change) => ({ label: change.label, value: `${change.before} → ${change.after}` }))]),
    captureRequests: [formCapture('EDIT', contextVersion, parsed.data)], suggestions: [],
  };
}

const toCents = (value: unknown) => (typeof value === 'number' ? Math.round(value * 100) : null);

export async function confirmInsurancePolicy(ctx: ConfirmCapabilityContext): Promise<ConfirmCapabilityResult | null> {
  const { execution, userId, parameters, access } = ctx;
  const stored = parameters.insurancePolicy as { kind?: string; policyId?: string; input?: unknown; patch?: Record<string, unknown> } | undefined;
  if (!stored?.kind) return null;
  if (access.role === HouseholdRole.VIEWER) throw stale('A contributor or owner is required to change insurance policies.', 'ASK_PERMISSION_REQUIRED');
  const propertyId = execution.propertyId!;
  const profileId = await ownProfileId(userId);
  if (!profileId) throw stale('This account has no homeowner profile to change policies under.');
  let artifactId: string; let title: string; let description: string; let reasonCode: string; let carrier: string;
  if (stored.kind === 'ADD') {
    const parsed = parseInsurancePolicyAnswer(stored.input);
    if (!parsed.success) throw stale('The policy to add is invalid.');
    const form = parsed.data;
    try {
      const created = await HomeManagementService.createInsurancePolicy(profileId, { propertyId, carrierName: form.carrierName, policyNumber: form.policyNumber, coverageType: form.coverageType, premiumAmount: form.premiumAmount, deductibleCents: toCents(form.deductible), personalPropertyLimitCents: toCents(form.personalPropertyLimit), startDate: new Date(`${form.startDate}T12:00:00.000Z`), expiryDate: new Date(`${form.expiryDate}T12:00:00.000Z`) }, userId, insurancePolicyTermFacts(form));
      artifactId = created.id;
    } catch (error) {
      if (error instanceof Error && /does not belong to this homeowner/.test(error.message)) throw stale('Only the profile that owns this home record can add a policy.', 'ASK_CONTEXT_VERSION_CONFLICT');
      throw error;
    }
    carrier = form.carrierName; title = 'Policy added'; description = `The ${form.carrierName} policy was recorded. Your coverage results will update too.`; reasonCode = 'INSURANCE_POLICY_ADDED';
  } else {
    const row: PolicyRow | null = stored.policyId ? await prisma.insurancePolicy.findFirst({ where: { id: stored.policyId, propertyId, homeownerProfileId: profileId }, select: SELECT }) : null;
    if (!row) throw stale('This policy is no longer available. It may have been removed.', 'ASK_CONTEXT_VERSION_CONFLICT');
    if (parameters.insurancePolicyContextVersion !== versionOf(row)) throw stale('This policy changed while confirmation was open. Review it and try again.', 'ASK_CONTEXT_VERSION_CONFLICT');
    artifactId = row.id; carrier = row.carrierName;
    if (stored.kind === 'DELETE') {
      await HomeManagementService.deleteInsurancePolicy(row.id, profileId);
      title = 'Policy deleted'; description = `The ${row.carrierName} policy was deleted. Your coverage results will update too.`; reasonCode = 'INSURANCE_POLICY_DELETED';
    } else if (stored.kind === 'EDIT') {
      const patch: Record<string, unknown> = {};
      for (const key of ['carrierName', 'policyNumber', 'coverageType', 'premiumAmount'] as const) if (stored.patch && key in stored.patch) patch[key] = stored.patch[key];
      for (const key of ['startDate', 'expiryDate'] as const) if (stored.patch && typeof stored.patch[key] === 'string') patch[key] = new Date(`${stored.patch[key]}T12:00:00.000Z`);
      if (stored.patch && 'deductible' in stored.patch) patch.deductibleCents = toCents(stored.patch.deductible);
      if (stored.patch && 'personalPropertyLimit' in stored.patch) patch.personalPropertyLimitCents = toCents(stored.patch.personalPropertyLimit);
      const merged = { ...formOf(row), ...Object.fromEntries(Object.entries(stored.patch ?? {})) } as InsurancePolicyForm;
      const checked = parseInsurancePolicyAnswer(merged);
      if (!checked.success) throw Object.assign(new Error('The policy must expire after it starts and keep a premium above zero.'), { code: 'ASK_INVALID_CONFIRMATION_EDIT' });
      await HomeManagementService.updateInsurancePolicy(row.id, profileId, patch as never, { confirmedByUserId: userId, changed: changedPolicyTermFacts(formOf(row), checked.data), all: insurancePolicyTermFacts(checked.data) });
      // The policy is saved by now; a comparison that could not follow must not say otherwise.
      await refreshOpenComparisonsForPolicy(row.id).catch((error) => logger.warn({ err: error, policyId: row.id }, '[ask-insurance-policy] open comparisons were not refreshed'));
      title = 'Policy updated'; description = `The ${merged.carrierName} policy was updated. Your coverage results will update too.`; reasonCode = 'INSURANCE_POLICY_UPDATED';
    } else throw stale('The change to make is invalid.');
  }
  const result: AskOperationResult = {
    status: 'COMPLETED', reasonCode,
    blocks: [{ type: 'WORKFLOW_PROGRESS', id: `insurance-policy-${stored.kind.toLowerCase()}-${artifactId}`, title, status: 'COMPLETED', description, details: [{ label: 'Insurance company', value: carrier }], actions: [backAction] }], suggestions: [],
  };
  const refresh = await reconcileAskExecutionSideEffects(userId, execution, parameters);
  if (refresh.attemptedAndFailed) {
    result.blocks.push({ type: 'LIMITATION', id: `insurance-policy-refresh-failed-${artifactId}`, severity: 'CAUTION', title: 'Saved; view could not refresh', body: 'The change was saved. The answer you were viewing could not refresh automatically, so ask "Show my insurance policies" to see the current state.' });
  }
  return { result, artifactType: 'INSURANCE_POLICY', artifactId, refreshedExecutions: refresh.refreshedExecutions };
}
