// What a homeowner typed about a policy, kept as confirmed facts on its term. A coverage review and a comparison read the term, so an edit that only
// changed the policy row left them on the old premium and without any limit.
import type { Prisma } from '@prisma/client';

export type PolicyTermFactValues = Record<string, { amount: number } | { text: string } | null>;
export interface HomeownerPolicyTerms {
  confirmedByUserId: string;
  /** Only what changed. Null: the homeowner cleared it. */
  changed: PolicyTermFactValues;
  /** Every value, for a policy that has no term yet. */
  all: PolicyTermFactValues;
}

export const policyFactValue = (value: { amount: number } | { text: string }) => ('amount' in value
  ? { valueType: 'AMOUNT', amountValue: value.amount, textValue: null, currency: 'USD' }
  : { valueType: 'TEXT', amountValue: null, textValue: value.text, currency: null });

const HOMEOWNER = /^HOMEOWNER_/;

export async function saveHomeownerPolicyTerms(
  tx: Prisma.TransactionClient,
  policy: { id: string; propertyId: string | null; premiumAmount: unknown; startDate: Date | null; expiryDate: Date | null },
  { confirmedByUserId, changed, all }: HomeownerPolicyTerms,
): Promise<void> {
  if (!policy.propertyId) return;
  const confirmedAt = new Date();
  const confirmed = { confirmationStatus: 'CONFIRMED', confirmedByUserId, confirmedAt };
  const terms = await tx.insurancePolicyTerm.findMany({
    where: { insurancePolicyId: policy.id }, orderBy: [{ termStart: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, verificationStatus: true, facts: { select: { id: true, factKey: true, extractionMethod: true } } },
  });
  // The one a comparison would use, or the newest when none is verified.
  const term = terms.find((candidate) => candidate.verificationStatus === 'VERIFIED') ?? terms[0];
  let termId: string;
  if (!term) {
    const facts = Object.entries(all).flatMap(([factKey, value]) => (value ? [{ factKey, ...policyFactValue(value), extractionMethod: 'HOMEOWNER_ENTRY', ...confirmed }] : []));
    const created = await tx.insurancePolicyTerm.create({
      data: {
        insurancePolicyId: policy.id, propertyId: policy.propertyId, termStart: policy.startDate, termEnd: policy.expiryDate,
        annualPremium: policy.premiumAmount as Prisma.Decimal, status: 'REVIEWED', verificationStatus: 'VERIFIED', verifiedAt: confirmedAt, facts: { create: facts },
      },
    });
    termId = created.id;
  } else {
    termId = term.id;
    const byKey = new Map(term.facts.map((fact) => [fact.factKey, fact]));
    for (const [factKey, value] of Object.entries(changed)) {
      const existing = byKey.get(factKey);
      const ownEntry = !!existing && HOMEOWNER.test(existing.extractionMethod);
      if (value) {
        // A value read from a document keeps where it was read; what it says is now the homeowner's.
        if (existing) await tx.insurancePolicyFact.update({ where: { id: existing.id }, data: { ...policyFactValue(value), extractionMethod: ownEntry ? existing.extractionMethod : 'HOMEOWNER_CORRECTION', confidence: null, ...confirmed } });
        else await tx.insurancePolicyFact.create({ data: { policyTermId: term.id, factKey, ...policyFactValue(value), extractionMethod: 'HOMEOWNER_ENTRY', ...confirmed } });
      } else if (ownEntry) await tx.insurancePolicyFact.delete({ where: { id: existing.id } });
      else if (existing) await tx.insurancePolicyFact.update({ where: { id: existing.id }, data: { ...confirmed, confirmationStatus: 'REJECTED' } });
    }
    const [pending, kept] = await Promise.all([
      tx.insurancePolicyFact.count({ where: { policyTermId: term.id, confirmationStatus: 'PENDING' } }),
      tx.insurancePolicyFact.count({ where: { policyTermId: term.id, confirmationStatus: 'CONFIRMED' } }),
    ]);
    const verified = pending === 0 && kept > 0;
    await tx.insurancePolicyTerm.update({
      where: { id: term.id },
      data: {
        status: pending > 0 ? 'PENDING_CONFIRMATION' : 'REVIEWED', verificationStatus: verified ? 'VERIFIED' : 'UNVERIFIED', verifiedAt: verified ? confirmedAt : null,
        ...(changed.ANNUAL_PREMIUM && 'amount' in changed.ANNUAL_PREMIUM ? { annualPremium: changed.ANNUAL_PREMIUM.amount } : {}),
        // Dates read from a document stay with that document's term.
        ...(term.facts.every((fact) => HOMEOWNER.test(fact.extractionMethod)) ? { termStart: policy.startDate, termEnd: policy.expiryDate } : {}),
      },
    });
  }
  await tx.auditLog.create({
    data: {
      userId: confirmedByUserId, action: 'insurance_policy_term_confirmed', entityType: 'InsurancePolicyTerm', entityId: termId,
      newValues: { policyId: policy.id, propertyId: policy.propertyId, source: 'HOMEOWNER_EDIT', factKeys: Object.keys(term ? changed : all) },
    },
  });
}
