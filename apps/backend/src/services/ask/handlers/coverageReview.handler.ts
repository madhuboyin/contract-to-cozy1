// The coverage review read inside Ask (register P0 "Coverage Intelligence"; FRD v1.317).
//
// Reads what GET /coverage-review reads (findCurrentCoverageReview, strictly read-only since FRD v1.308): the questions worth asking about the confirmed
// facts on the household's policy, with the evidence each rests on and what is missing. It never generates a review (that is the explicit, confirmed
// action) and never reaches a conclusion about what a claim would pay. Open to every household member, as the service and the route are. Ask links to no page.
import { prisma } from '../../../lib/prisma';
import { INSURANCE_POLICY_ACTION_IDS, INSURANCE_POLICY_ENTITY_TYPE, INSURANCE_POLICY_MESSAGES } from '../support/insurancePolicyCommand';
import { type AskPresentationBlock } from '../../../productFramework/ask/ask.contract';
import { type AskOperationResult } from '../askOperationRegistry';
import { registerCapabilityHandler } from '../capabilityHandlerRegistry';
import { humanDate, maskedPolicyNumber } from '../askFormatting';
import { ensurePropertyAccess } from '../askHandlerSupport';
import { findCurrentCoverageReview } from '../../coverageReview.service';
import { ADD_POLICY_TERM_QUESTION } from '../../coverageReviewRules';
import { CoverageIntelligenceService } from '../../coverageAnalysis.service';
import { COVERAGE_PROPERTY_ANALYSIS_ACTION_ID, COVERAGE_PROPERTY_ANALYSIS_MESSAGE } from '../support/coverageAnalysisRun';
import { COVERAGE_COMMAND_ACTION_IDS, COVERAGE_COMMAND_MESSAGES, COVERAGE_PROPERTY_ENTITY_TYPE } from '../support/coverageCommand';

type ReviewResult = Awaited<ReturnType<typeof findCurrentCoverageReview>>;

const BOUNDARY: AskPresentationBlock = {
  type: 'BOUNDARY', id: 'coverage-review-boundary', title: 'Questions to ask, not advice',
  body: 'This review looks only at the confirmed deductible, policy form, dwelling limit and liability limit. It does not say whether a claim would be paid or whether your policy is right for you. Ask your insurer or a licensed professional.',
  severity: 'INFO', suggestions: [],
};

export const COVERAGE_POLICY_UPLOAD_ACTION_ID = 'coverage-policy-upload';
export const COVERAGE_PENDING_FACTS_ACTION_ID = 'coverage-review-pending-facts';
const addPolicyAction = () => ({ id: INSURANCE_POLICY_ACTION_IDS.ADD, label: 'Add an insurance policy', message: INSURANCE_POLICY_MESSAGES.ADD, style: 'PRIMARY' as const, interactionType: 'MUTATE_RECORD' as const, operationId: 'COVERAGE_COMMAND' as const });

/** The section the app draws as a list to ask from on a call; every other question is one for the household or its records. */
export const INSURER_QUESTIONS_SECTION_ID = 'insurer-questions';
type StoredQuestion = { questionKey?: string | null; plainLanguageQuestion: string; whyItMatters: string };
/**
 * The rule's question worded so it can be read out to the insurer, by its key, so a review saved earlier reads the same way. `answerable`: what the insurer says can be
 * saved on the policy. Null when the question is not one an insurer answers (a conflict between two documents, no policy on file) or is not known here.
 */
export function insurerQuestion(question: StoredQuestion, missingKeys: readonly string[]): { ask: string; why: string; answerable: boolean } | null {
  switch (question.questionKey) {
    case 'TERM_EXPIRED':
      return { ask: 'Can you send me the declarations page for my current policy?', why: 'The policy on file has ended, so its amounts may be out of date.', answerable: true };
    case 'HIGH_DEDUCTIBLE_AFFORDABILITY': {
      const amount = /\$[\d,]+/.exec(question.plainLanguageQuestion)?.[0];
      return amount ? { ask: `What would I pay each year with a deductible lower than ${amount}?`, why: `Your deductible is ${amount}. You pay that much yourself before insurance pays for a covered loss.`, answerable: false } : null;
    }
    case 'CONFIRM_POLICY_FORM':
      return { ask: 'Which policy form do I have, and does it pay replacement cost or actual cash value?', why: 'It decides what is covered and how a loss is paid. It isn’t in your policy record yet.', answerable: true };
    case 'CONFIRM_MATERIAL_LIMITS': {
      const names = [missingKeys.includes('DWELLING_LIMIT') ? 'dwelling' : null, missingKeys.includes('LIABILITY_LIMIT') ? 'personal liability' : null].filter(Boolean);
      const one = names.length === 1;
      return { ask: one ? `What is my ${names[0]} limit?` : 'What are my dwelling and personal liability limits?', why: `${one ? 'It is' : 'They are'} the most the policy would pay. ${one ? 'It isn’t' : 'They aren’t'} in your policy record yet.`, answerable: true };
    }
    case 'CONFIRM_REVIEWED_FIELDS':
      return { ask: 'What are my deductible, policy form, dwelling limit and liability limit?', why: 'These four details aren’t in your policy record yet.', answerable: true };
    default: return null;
  }
}

/** Pure: the answer from the read, exported for tests. */
export function coverageReviewFromView(read: ReviewResult, canGenerate: boolean, propertyId: string, canAddPolicy = false, pendingFactCount = 0): AskOperationResult {
  const review = read.review as null | {
    overallState: string; scopeStatus: string; generatedAt: Date | string;
    policyTerm: { insurancePolicy: { id?: string; carrierName: string; policyNumber: string }; sourceDocument: { title: string } | null } | null;
    questions: Array<{ id: string; questionKey?: string | null; plainLanguageQuestion: string; whyItMatters: string; priority: number | string; questionType: string; missingEvidenceJson: unknown; professionalBoundary: string }>;
  };
  const generate = canGenerate ? [{
    id: COVERAGE_COMMAND_ACTION_IDS.REVIEW, label: review ? 'Refresh the review' : 'Review my coverage', interactionType: 'START_WORKFLOW' as const, message: COVERAGE_COMMAND_MESSAGES.REVIEW,
    operationId: 'COVERAGE_COMMAND' as const, entityType: COVERAGE_PROPERTY_ENTITY_TYPE, entityId: propertyId,
    // A review that is still current has nothing to gain from a refresh, so its questions lead instead.
    style: review && read.isCurrent && review.overallState === 'QUESTIONS' ? 'SECONDARY' as const : 'PRIMARY' as const,
  }] : [];
  if (!review) {
    return {
      status: 'ANSWERED', reasonCode: 'COVERAGE_REVIEW_NOT_GENERATED',
      blocks: [{
        type: 'SUMMARY', id: 'coverage-review-summary', title: 'No coverage review yet',
        body: canGenerate
          ? 'A review turns the confirmed facts on your policy into a short list of questions worth asking. Nothing is prepared until you ask for it.'
          : 'A review turns the confirmed facts on your policy into a short list of questions worth asking. A contributor or owner can prepare one.',
        tone: 'DEFAULT', actions: generate,
      }, BOUNDARY],
      suggestions: [],
    };
  }
  const questions = review.questions.slice(0, 3);
  const missingOf = (question: { missingEvidenceJson: unknown }) => (Array.isArray(question.missingEvidenceJson)
    ? (question.missingEvidenceJson as Array<{ factKey?: unknown }>).map((entry) => String(entry?.factKey ?? '')).filter(Boolean) : []);
  const asked = questions.map((question) => insurerQuestion(question, missingOf(question)));
  const forInsurer = questions.length > 0 && asked.every(Boolean);
  const policyId = review.policyTerm?.insurancePolicy.id;
  const stateTitle = review.overallState === 'CONFLICTED' ? 'A policy detail needs to be resolved'
    : review.overallState === 'HEALTHY_SCOPED' ? 'No question within the reviewed fields'
      : review.scopeStatus === 'UNSUPPORTED' ? (review.policyTerm ? 'Your policy is on file, but its key details aren’t confirmed yet' : 'I need your policy details to review your coverage')
        : `${questions.length} question${questions.length === 1 ? '' : 's'} ${forInsurer ? 'for your insurer' : 'to review'}`;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'coverage-review-summary', title: stateTitle,
    body: [
      review.overallState === 'CONFLICTED' ? 'A newly uploaded policy document disagrees with what is already confirmed on file. Resolve which value is correct before relying on this review.'
        // What the review looks at is said once, in the note under it.
        : review.scopeStatus === 'SUPPORTED' || review.scopeStatus === 'PARTIAL' ? null
            // Browser run 2026-12-13: "does not support a determination" read as contradicting "Your verified policy is on file". A policy can be on file
            // while the four details this review checks are not yet confirmed; say which.
            : 'This review checks four details from your policy: the deductible, the policy form, the dwelling limit and the liability limit. None of them is confirmed yet, so there is nothing to review.',
      review.policyTerm ? `${review.policyTerm.insurancePolicy.carrierName}, policy ${maskedPolicyNumber(review.policyTerm.insurancePolicy.policyNumber)}.` : null,
      `Reviewed ${humanDate(new Date(review.generatedAt))}${read.isCurrent ? '' : '. Your policy details have changed since, so refresh it first'}.`,
      pendingFactCount > 0 ? `${pendingFactCount} ${pendingFactCount === 1 ? 'detail' : 'details'} read from your policy ${pendingFactCount === 1 ? 'is' : 'are'} waiting for you to confirm; the review uses only confirmed details.` : null,
    ].filter(Boolean).join(' '),
    tone: review.overallState === 'CONFLICTED' || !read.isCurrent ? 'CAUTION' : 'DEFAULT',
    // With no policy term on file the review is waiting for the declarations page itself: Ask's own file intake, preselected to a policy, is the way to supply it.
    // Owner-only for now (product decision): the same gate as the manual Add. The intake routes themselves accept a contributor and the staged term is recorded under the
    // home's canonical owner profile, so widening this later needs no backend change. Refreshing before the upload would only repeat the same answer.
    actions: canGenerate && pendingFactCount > 0
      ? [{ id: COVERAGE_PENDING_FACTS_ACTION_ID, label: `Confirm ${pendingFactCount === 1 ? 'the detail' : `${pendingFactCount} details`} from your policy`, interactionType: 'START_WORKFLOW' as const, message: 'Show document facts waiting for review', operationId: 'DOCUMENT_PROMOTION_REVIEW' as const, style: 'PRIMARY' as const }, ...generate.map((action) => ({ ...action, style: 'SECONDARY' as const }))]
      : canAddPolicy && read.isCurrent && !review.policyTerm && review.overallState !== 'CONFLICTED'
      ? [{ id: COVERAGE_POLICY_UPLOAD_ACTION_ID, label: 'Upload a declarations page', interactionType: 'OPEN_FILE_INTAKE' as const, intakeKind: 'INSURANCE_POLICY' as const, style: 'PRIMARY' as const }, ...generate.map((action) => ({ ...action, style: 'SECONDARY' as const }))]
      : generate,
  }];
  if (review.overallState === 'HEALTHY_SCOPED') {
    blocks.push({ type: 'LIMITATION', id: 'coverage-review-healthy', severity: 'INFO', title: 'Healthy within the limited scope', body: 'No question was raised for the limited confirmed fields. This does not mean the policy has no gaps or that a claim would be covered.' });
  } else if (questions.length) {
    blocks.push({
      type: 'GROUPED_LIST', filters: [], id: 'coverage-review-questions', title: forInsurer && review.policyTerm ? `Questions for ${review.policyTerm.insurancePolicy.carrierName}` : 'Questions to review',
      description: forInsurer && read.isCurrent ? null : !review.policyTerm ? 'No confirmed policy details back these yet; what is missing is listed with each.'
        : read.isCurrent ? 'Each rests on a fact confirmed on your policy; what is missing is listed with it.'
          : 'These come from an earlier version of your policy facts. Refresh the review to check them again.',
      sections: [{
        id: forInsurer ? INSURER_QUESTIONS_SECTION_ID : 'coverage-review-questions-all', title: 'Questions', count: questions.length,
        items: questions.map((question, index) => {
          const missing = missingOf(question).map((key) => key.toLowerCase().replace(/_/g, ' '));
          const worded = forInsurer ? asked[index] : null;
          return {
            id: question.id, title: worded?.ask ?? question.plainLanguageQuestion, description: worded?.why ?? question.whyItMatters,
            // The note under the answer says this is not advice; a row says only what it is waiting for, unless its own reason already does.
            meta: worded ? [] : [question.questionType === 'GENERAL' ? 'General question' : 'About a confirmed fact', ...(missing.length ? [`Missing: ${missing.join(', ')}`] : []), question.professionalBoundary].slice(0, 4),
            status: null, href: null,
            // With no policy term on file the question asks for the policy itself; Ask's own Add flow is the way to supply it (home-record owner only).
            ...(canAddPolicy && read.isCurrent && question.plainLanguageQuestion === ADD_POLICY_TERM_QUESTION ? { actions: [addPolicyAction()] }
              : canAddPolicy && worded?.answerable && policyId ? { actions: [{ ...addPolicyAction(), id: INSURANCE_POLICY_ACTION_IDS.EDIT, label: 'Add the answer', message: INSURANCE_POLICY_MESSAGES.EDIT, ...(question.questionKey ? { actionId: question.questionKey } : {}), style: 'SECONDARY' as const, entityType: INSURANCE_POLICY_ENTITY_TYPE, entityId: policyId }] } : {}),
          };
        }),
      }],
      actions: [],
    });
  }
  blocks.push(BOUNDARY);
  return { status: read.isCurrent ? 'ANSWERED' : 'READY_WITH_LIMITATIONS', reasonCode: read.isCurrent ? undefined : 'COVERAGE_REVIEW_OUT_OF_DATE', blocks, suggestions: [] };
}

const ANALYSIS_STATE_LABELS: Record<string, string> = {
  COST_EXPOSURE_EXCEEDS_PLAN_COST: 'The modeled repair cost is more than the plan costs', COSTS_ARE_CLOSE: 'The plan cost and the modeled repair cost are close',
  PLAN_COST_EXCEEDS_MODELED_EXPOSURE: 'The plan costs more than the modeled repairs', INSUFFICIENT_DATA: 'Not enough recorded to compare',
};
type AnalysisRead = { exists: false } | { exists: true; analysis: { id: string; status: string; computedAt: string; confidence: string; scenarioState: string; summary?: string; insuranceReviewState: string; nextSteps?: Array<{ title: string; detail?: string; action?: { targetTool?: string } }> } };

/** A saved comparison keeps the words of the day it ran, so the older ones are put plainly here. */
function plainStep(step: { title: string; detail?: string }): { title: string; description: string | null } {
  const gaps = /^(\d+) high-value item\(s\)/.exec(step.detail ?? '');
  if (gaps) return { title: 'Check what protects your valuable items', description: gaps[1] === '1' ? '1 valuable item has no warranty or insurance recorded.' : `${gaps[1]} valuable items have no warranty or insurance recorded.` };
  if (/^Review optional protection add-ons/.test(step.title)) return { title: 'Ask about optional cover when you renew', description: 'Your insurance or warranty company can say what each extra costs.' };
  if (/^Review deductible vs/.test(step.title)) return { title: 'Check that you could pay your deductible', description: 'It is large compared with your savings on record. A lower one costs more each year.' };
  if (/^Re-evaluate warranty spend/.test(step.title)) return { title: 'Check whether each warranty is worth its cost', description: 'The repairs expected cost less than the warranties do each year.' };
  if (/^Add your primary homeowner policy/.test(step.title)) return { title: 'Add your homeowners policy', description: 'Its premium and deductible make this comparison more accurate.' };
  return { title: step.title, description: step.detail ?? null };
}

/** Pure: the latest saved whole-home analysis beside the review (Desktop's Coverage Intelligence page), with the on-demand run for a contributor or owner. Text only; no link. */
export function coverageAnalysisBlocks(read: AnalysisRead | null, canRun: boolean, propertyId: string, canAddPolicy = false): AskPresentationBlock[] {
  const run = canRun ? [{
    id: COVERAGE_PROPERTY_ANALYSIS_ACTION_ID, label: read?.exists ? 'Run a new analysis' : 'Run a coverage analysis', interactionType: 'START_WORKFLOW' as const, message: COVERAGE_PROPERTY_ANALYSIS_MESSAGE,
    operationId: 'COVERAGE_ANALYSIS_RUN' as const, actionId: COVERAGE_PROPERTY_ANALYSIS_ACTION_ID, entityType: COVERAGE_PROPERTY_ENTITY_TYPE, entityId: propertyId, style: 'SECONDARY' as const,
  }] : [];
  if (!read) return [];
  if (!read.exists) {
    return [{ type: 'SUMMARY', id: 'coverage-analysis-summary', title: 'No coverage analysis has been run', body: 'An analysis compares the cost of your warranty and insurance with the modeled cost of repairs, from what is recorded. It is an estimate.', tone: 'DEFAULT', actions: run }];
  }
  const a = read.analysis;
  const computed = humanDate(new Date(a.computedAt));
  const stale = a.status === 'STALE';
  // A comparison of costs run months ago is not part of the questions above it.
  const earlier = Date.now() - new Date(a.computedAt).getTime() > 30 * 86_400_000;
  const blocks: AskPresentationBlock[] = [{
    type: 'SUMMARY', id: 'coverage-analysis-summary', title: `${earlier ? 'Earlier cost comparison' : 'Coverage analysis'}${computed ? ` · ${computed}` : ''}`,
    body: `${ANALYSIS_STATE_LABELS[a.scenarioState] ?? 'Not enough recorded to compare'}. Confidence: ${String(a.confidence).toLowerCase()}. It is an estimate from what is recorded, not advice.`,
    tone: stale ? 'CAUTION' : 'DEFAULT', actions: run,
  }];
  if (stale) blocks.push({ type: 'LIMITATION', id: 'coverage-analysis-stale', severity: 'CAUTION', title: 'Your records have changed since this ran', body: 'Run a new analysis to include what changed.' });
  const steps = (a.nextSteps ?? []).slice(0, 4);
  if (steps.length) {
    blocks.push({ type: 'GROUPED_LIST', filters: [], id: 'coverage-analysis-next-steps', title: 'What the analysis suggests', description: null,
      sections: [{ id: 'coverage-analysis-steps', title: 'Next steps', count: steps.length, items: steps.map((step, index) => ({ id: `coverage-analysis-step-${index}`, ...plainStep(step), meta: [], status: null, href: null,
        // The service points this step at the Insurance page; Ask offers its own Add flow instead (owner of the home record only, as the add refuses anyone else).
        ...(canAddPolicy && step.action?.targetTool === 'insurance' ? { actions: [addPolicyAction()] } : {}) })) }], actions: [] });
  }
  return blocks;
}

registerCapabilityHandler('coverage.review-status', async (envelope, deps) => {
  const propertyId = envelope.propertyId!;
  const access = deps.propertyAccess ?? await ensurePropertyAccess(envelope.userId, propertyId);
  const canWrite = access.role !== 'VIEWER';
  const canAddPolicy = canWrite && Boolean(await prisma.property.findFirst({ where: { id: propertyId, homeownerProfile: { userId: envelope.userId } }, select: { id: true } }).catch(() => null));
  const pendingFactCount = await prisma.insurancePolicyFact.count({ where: { confirmationStatus: 'PENDING', policyTerm: { propertyId } } }).catch(() => 0);
  const result = coverageReviewFromView(await findCurrentCoverageReview(propertyId, envelope.userId), canWrite, propertyId, canAddPolicy, pendingFactCount);
  // The saved analysis is an addition to the review answer; if it cannot be read (for example a policy conflict the review already explains), the answer is given without it.
  const analysis = await new CoverageIntelligenceService().getLatest(propertyId, envelope.userId).catch(() => null) as AnalysisRead | null;
  // A saved analysis keeps the advice of the day it ran. "Add your policy" is left out once a current policy is on file.
  const hasPolicy = analysis?.exists && analysis.analysis.nextSteps?.some((step) => step.action?.targetTool === 'insurance')
    ? await prisma.insurancePolicy.count({ where: { propertyId, OR: [{ expiryDate: null }, { expiryDate: { gte: new Date() } }] } }).then((count) => count > 0).catch(() => false) : false;
  const extra = coverageAnalysisBlocks(hasPolicy && analysis?.exists
    ? { ...analysis, analysis: { ...analysis.analysis, nextSteps: analysis.analysis.nextSteps?.filter((step) => !(step.action?.targetTool === 'insurance' && /^add your\b/i.test(step.title))) } }
    : analysis, canWrite, propertyId, canAddPolicy);
  if (!extra.length) return result;
  const last = result.blocks[result.blocks.length - 1];
  return last?.type === 'BOUNDARY' ? { ...result, blocks: [...result.blocks.slice(0, -1), ...extra, last] } : { ...result, blocks: [...result.blocks, ...extra] };
});
