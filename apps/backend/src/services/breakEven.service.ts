// apps/backend/src/services/breakEven.service.ts
import { hasPlanningHomeValue, homeValueRequired, resolvePlanningHomeValue, type PlanningHomeValueOutcome } from './planningHomeValue';
import { prisma } from '../lib/prisma';
import { AppreciationIndexService } from './appreciationIndex.service';
import {
  FinancialAssumptionService,
  FinancialAssumptions,
  deriveExpenseGrowthRate,
  hasFinancialAssumptionInput,
} from './financialAssumption.service';
import { buildAnnualCostSeries, buildAnnualGainSeries } from './tools/financialProjectionMath';
import { computeMonthlyPayment, principalAndInterest } from './tools/mortgageMath';
import { getCanonicalMortgage } from './canonicalFinanceAdapter.service';
import { assertMortgageRateInput, resolveMortgageRate, type MortgageRateSource } from './mortgageRate';
import {
  confidenceWithMissingCosts,
  ownershipCostConsumerProjectionService,
  type OwnershipCostConsumerProjection,
} from './ownershipCosts/ownershipCostConsumerProjection.service';

export type BreakEvenYears = 5 | 10;

export type BreakEvenInput = {
  years?: BreakEvenYears; // default 10
  assumptionSetId?: string;
  homeValueNow?: number; // optional override
  appreciationRate?: number; // decimal override
  expenseGrowthRate?: number; // optional override (decimal) for sensitivity / projection
  inflationRate?: number;
  rentGrowthRate?: number;
  interestRate?: number;
  propertyTaxGrowthRate?: number;
  insuranceGrowthRate?: number;
  maintenanceGrowthRate?: number;
  sellingCostPercent?: number;
  mortgageBalance?: number;
  mortgageAnnualRate?: number;
  remainingTermMonths?: number;
  monthlyPayment?: number;
  /** True applies the overrides to this projection only: no reusable assumption set is saved (the Ask what-if). */
  ephemeral?: boolean;
};

type Impact = 'LOW' | 'MEDIUM' | 'HIGH';

export type BreakEvenDTO = {
  assumptionSetId?: string | null;
  preferenceProfileId?: string | null;
  sharedSignalsUsed?: string[];
  financialAssumptions?: FinancialAssumptions;
  ownershipCostContext: {
    contractVersion: string;
    lens: 'OPERATING_EXPENSE';
    snapshotId: string;
    definitionVersion: string;
    methodVersion: string;
    categoryDefinitionVersion: string;
    forecastId: string | null;
    forecastMethodVersion: string;
    calculationFingerprint: string;
  };

  input: {
    propertyId: string;
    years: BreakEvenYears;
    addressLabel: string;
    state: string;
    zipCode: string;
    overrides: Record<string, number | undefined>;
  };

  current: {
    homeValueNow: number;
    appreciationRate: number; // decimal
    annualExpensesNow: number;
    debtMode: 'ON' | 'OFF';
    mortgageBalanceNow?: number | null;
    mortgageAnnualRate?: number | null;
    /** Where mortgageAnnualRate came from, and a sentence saying so. Null when no mortgage is modelled. */
    mortgageRateSource?: MortgageRateSource | null;
    mortgageRateDisclosure?: string | null;
    remainingTermMonths?: number | null;
    monthlyPayment?: number | null;
  };

  projection: Array<{
    year: number; // calendar year
    annualExpenses: number;
    annualAppreciationGain: number;
    cumulativeExpenses: number;
    cumulativeAppreciationGain: number;
    netCumulative: number;
  }>;

  breakEven: {
    status: 'ALREADY_BREAKEVEN' | 'PROJECTED' | 'NOT_REACHED';
    reached: boolean;
    breakEvenYearIndex: number | null; // 1..N
    breakEvenCalendarYear: number | null;
    netAtBreakEven: number | null;
  };

  sensitivity: {
    conservative: { breakEvenYearIndex: number | null; netAtHorizon: number };
    base: { breakEvenYearIndex: number | null; netAtHorizon: number };
    optimistic: { breakEvenYearIndex: number | null; netAtHorizon: number };
    rangeLabel: string; // e.g., "Year 6–9"
  };

  events: Array<{
    year: number;
    type:
      | 'TAX_STEP'
      | 'INSURANCE_SHOCK'
      | 'MAINTENANCE_PRESSURE'
      | 'APPRECIATION_ACCEL'
      | 'APPRECIATION_SLOWDOWN';
    description: string;
    impact: Impact;
  }>;

  rollup: {
    netAtHorizon: number;
    cumulativeExpensesAtHorizon: number;
    /** Home value growth plus, with a mortgage, the loan paid down. */
    cumulativeAppreciationAtHorizon: number;
    /** The part of it that is the loan paid down. */
    cumulativePrincipalAtHorizon?: number;
  };

  drivers: Array<{
    factor: string;
    impact: Impact;
    explanation: string;
  }>;

  nextAction?: {
    toolKey: 'sell-hold-rent' | 'capital-timeline';
    label: string;
    href: string;
    reason: string;
  };

  meta: {
    generatedAt: string;
    dataSources: string[];
    notes: string[];
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    /** Yearly costs with no amount on file, so not counted in this projection. */
    missingCosts?: string[];

    // ✅ Phase-3 additive field (safe for existing clients)
    appreciation?: {
      source: 'FHFA' | 'HEURISTIC';
      regionLevel: 'MSA' | 'STATE' | 'US';
      regionLabel: string;
      seriesKey?: string;
      asOf: string;
      annualizedRatePct: number;
      confidence: 'HIGH' | 'MEDIUM' | 'LOW';
      fallbackChain: string[];
      notes: string[];
    };
  };
};

type DebtProjectionYear = {
  annualInterest: number;
  annualPrincipal: number;
  endingBalance: number;
};

export function clampYears(y?: number): BreakEvenYears {
  if (y === 5 || y === 10) return y;
  return 10;
}

export function toMoney(n: number) {
  return Math.round(n * 100) / 100;
}

function zipPrefix(zip: string) {
  const z = String(zip || '').replace(/\D/g, '');
  return z.length >= 3 ? z.slice(0, 3) : z;
}

export function firstBreakEvenIndex(net: number[]) {
  for (let i = 0; i < net.length; i++) {
    if (net[i] >= 0) return i + 1; // 1-based index
  }
  return null;
}

export function rangeLabel(a: number | null, b: number | null) {
  const xs = [a, b].filter((v): v is number => typeof v === 'number');
  if (!xs.length) return 'Not reached';
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  return min === max ? `Year ${min}` : `Year ${min}–${max}`;
}

export function bumpConfidence(
  cur: 'HIGH' | 'MEDIUM' | 'LOW',
  next: 'HIGH' | 'MEDIUM' | 'LOW'
): 'HIGH' | 'MEDIUM' | 'LOW' {
  const rank = { LOW: 1, MEDIUM: 2, HIGH: 3 } as const;
  return rank[next] > rank[cur] ? next : cur;
}

function ownershipCostContext(
  projection: OwnershipCostConsumerProjection,
): BreakEvenDTO['ownershipCostContext'] {
  return {
    contractVersion: projection.contractVersion,
    lens: 'OPERATING_EXPENSE',
    snapshotId: projection.snapshot.id,
    definitionVersion: projection.snapshot.definitionVersion,
    methodVersion: projection.snapshot.methodVersion,
    categoryDefinitionVersion: projection.snapshot.categoryDefinitionVersion,
    forecastId: projection.forecast.id,
    forecastMethodVersion: projection.forecast.methodVersion,
    calculationFingerprint: projection.forecast.calculationFingerprint,
  };
}

export function projectDebtByYear(args: {
  balanceNow: number;
  annualRate: number;
  remainingTermMonths: number;
  monthlyPayment?: number | null;
  years: number;
}): { yearly: DebtProjectionYear[]; monthlyPayment: number } {
  const monthlyRate = Math.max(0, args.annualRate) / 12;
  const monthsToSimulate = Math.min(Math.max(0, args.remainingTermMonths), args.years * 12);
  const payment = args.monthlyPayment ?? computeMonthlyPayment({
    balanceNow: args.balanceNow,
    annualRate: args.annualRate,
    remainingTermMonths: args.remainingTermMonths,
    monthlyPayment: null,
  });

  const yearly: DebtProjectionYear[] = [];
  let balance = Math.max(0, args.balanceNow);
  let annualInterest = 0;
  let annualPrincipal = 0;

  for (let month = 0; month < monthsToSimulate; month += 1) {
    const interest = balance * monthlyRate;
    const principal = Math.max(0, payment - interest);
    const actualPrincipal = Math.min(principal, balance);
    balance = Math.max(0, balance - actualPrincipal);

    annualInterest += interest;
    annualPrincipal += actualPrincipal;

    const endOfYear = (month + 1) % 12 === 0 || month === monthsToSimulate - 1;
    if (endOfYear) {
      yearly.push({
        annualInterest: annualInterest,
        annualPrincipal: annualPrincipal,
        endingBalance: balance,
      });
      annualInterest = 0;
      annualPrincipal = 0;
    }

    if (balance <= 0) break;
  }

  while (yearly.length < args.years) {
    yearly.push({
      annualInterest: 0,
      annualPrincipal: 0,
      endingBalance: 0,
    });
  }

  return { yearly, monthlyPayment: payment };
}

export class BreakEvenService {
  private appreciation = new AppreciationIndexService();
  private financialAssumptionService = new FinancialAssumptionService();

  /** The entry point for callers: "a home value is needed" is a typed outcome, not an exception (see SellHoldRentService.estimateOutcome). */
  async computeOutcome(
    propertyId: string,
    input: BreakEvenInput = {},
    userId?: string
  ): Promise<PlanningHomeValueOutcome<BreakEvenDTO>> {
    assertMortgageRateInput(input.interestRate, 'interestRate');
    assertMortgageRateInput(input.mortgageAnnualRate, 'mortgageAnnualRate');
    if (!(await hasPlanningHomeValue(propertyId, input.homeValueNow))) return homeValueRequired();
    return { status: 'OK', value: await this.compute(propertyId, input, userId) };
  }

  async compute(
    propertyId: string,
    input: BreakEvenInput = {},
    userId?: string
  ): Promise<BreakEvenDTO> {
    const years = clampYears(input.years);
    if (!userId) throw new Error('Authentication is required for Break-Even.');
    // A rate that cannot be a mortgage rate (6.5 for 6.5%, 0.0006 for 6.5%) is refused, never rescaled or clamped.
    assertMortgageRateInput(input.interestRate, 'interestRate');
    assertMortgageRateInput(input.mortgageAnnualRate, 'mortgageAnnualRate');

    const property = await prisma.property.findUnique({
      where: { id: propertyId },
      select: {
        id: true,
        address: true,
        city: true,
        state: true,
        zipCode: true,
        lastAppraisedValue: true,
        financingProfile: {
          select: { purchasePriceCents: true },
        },
      },
    });
    if (!property) throw new Error('Property not found');

    const state = String(property.state || '').toUpperCase().trim();
    const zipCode = String(property.zipCode || '');
    const addressLabel = `${property.address}, ${property.city} ${property.state} ${property.zipCode}`;
    const nowYear = new Date().getFullYear();
    const canonicalMortgage = await getCanonicalMortgage(propertyId);

    const notes: string[] = [];
    const dataSources: string[] = [
      'Recorded home address and location',
      'Ownership Cost Intelligence versioned snapshot and forecast',
      'AssumptionSet + PreferenceProfile (shared financial assumptions)',
    ];

    const ownershipCosts = await ownershipCostConsumerProjectionService
      .getProjection({
        propertyId,
        userId,
        lens: 'OPERATING_EXPENSE',
        horizonYears: years,
      });
    const planningHomeValue = resolvePlanningHomeValue({
      overrideDollars: input.homeValueNow,
      overrideLabel: 'the home value in your what-if',
      appraisedCents: property.lastAppraisedValue,
      purchasePriceCents: property.financingProfile?.purchasePriceCents,
    });
    const homeValueNow = planningHomeValue.valueDollars;
    let appreciationRate = input.appreciationRate ?? 0.035;
    const annualExpensesNow = ownershipCosts.currentAnnualDollars;
    const missingCosts = ownershipCosts.missingCosts ?? [];
    const canonicalForwardExpenses = ownershipCosts.forwardAnnualDollars
      .map((period) => period.base);
    dataSources.push(
      planningHomeValue.source === 'APPRAISAL' ? 'Property latest appraisal'
        : planningHomeValue.source === 'PURCHASE_PRICE_FALLBACK' ? 'PropertyFinancingProfile purchase price (appraisal not on record)'
          : 'Home value entered for this analysis',
    );
    notes.push(planningHomeValue.disclosure);
    dataSources.push(
      `Ownership-cost lens: ${ownershipCosts.lens}`,
      `Ownership-cost snapshot: ${ownershipCosts.snapshot.id}`,
      `Ownership-cost forecast: ${ownershipCosts.forecast.id ?? ownershipCosts.forecast.calculationFingerprint}`,
    );

    const mortgageBalanceNow =
      input.mortgageBalance ?? canonicalMortgage?.mortgageBalance ?? null;
    const remainingTermMonths =
      input.remainingTermMonths ?? canonicalMortgage?.remainingTermMonths ?? null;
    // The same resolver as Sell/Hold/Rent: a scenario value, then the financing profile's rate, then a disclosed assumption only when a mortgage is otherwise known.
    const mortgageRate = resolveMortgageRate({
      scenarioOverride: input.mortgageAnnualRate ?? input.interestRate,
      canonicalRate: canonicalMortgage?.interestRate,
      assumeIfMissing: mortgageBalanceNow !== null && remainingTermMonths !== null && remainingTermMonths > 0,
    });
    const mortgageAnnualRate = mortgageRate.rate;
    for (const issue of mortgageRate.ignored) notes.push(issue.detail);
    const monthlyPaymentInput =
      input.monthlyPayment
      ?? (mortgageBalanceNow !== null && mortgageAnnualRate !== null && remainingTermMonths
        ? principalAndInterest({ balanceNow: mortgageBalanceNow, annualRate: mortgageAnnualRate, remainingTermMonths }, canonicalMortgage?.monthlyPayment).payment
        : null);
    const debtMode: 'ON' | 'OFF' =
      mortgageBalanceNow !== null &&
      mortgageAnnualRate !== null &&
      remainingTermMonths !== null &&
      remainingTermMonths > 0
        ? 'ON'
        : 'OFF';

    // Overall confidence starts low; we bump based on data
    let confidence: BreakEvenDTO['meta']['confidence'] = 'LOW';
    if (input.homeValueNow !== undefined || input.appreciationRate !== undefined || input.expenseGrowthRate !== undefined) {
      confidence = bumpConfidence(confidence, 'MEDIUM');
    }
    if (debtMode === 'ON') {
      dataSources.push('PropertyFinancingProfile + mortgage amortization context');
      notes.push('Mortgage interest and principal are included using the financing details available for this projection.');
      if (mortgageRate.disclosure) notes.push(mortgageRate.disclosure);
      confidence = bumpConfidence(confidence, 'MEDIUM');
    } else if (canonicalMortgage) {
      notes.push('Canonical financing profile is partial; add missing mortgage fields to enable debt-aware break-even.');
    } else {
      notes.push('No canonical financing profile found; break-even runs without debt context until mortgage details are added.');
    }

    // ✅ Phase-3: swap appreciationRate to real comps when user did NOT override appreciationRate
    let appreciationMeta: BreakEvenDTO['meta']['appreciation'] | undefined;

    if (input.appreciationRate === undefined) {
      try {
        const comp = await this.appreciation.getAnnualizedAppreciation({
          city: String(property.city || ''),
          state,
          zipCode,
          years,
        });

        if (Number.isFinite(comp.annualizedRate) && comp.annualizedRate !== 0) {
          appreciationRate = comp.annualizedRate;

          dataSources.push('Federal Housing Finance Agency home-price history');
          notes.push(
            `Appreciation rate derived from ${comp.regionLevel} repeat-sale index: ${comp.regionLabel} (as of ${comp.asOf}).`
          );

          appreciationMeta = {
            source: 'FHFA',
            regionLevel: comp.regionLevel,
            regionLabel: comp.regionLabel,
            seriesKey: comp.seriesKey,
            asOf: comp.asOf,
            annualizedRatePct: comp.annualizedRatePct,
            confidence: comp.confidence,
            fallbackChain: comp.fallbackChain,
            notes: comp.notes,
          };

          // bump confidence according to FHFA match strength
          confidence = bumpConfidence(confidence, comp.confidence);
        } else {
          notes.push('Local home-price history was not sufficient for this time period, so the projection uses a clearly labeled 3.5% planning assumption.');
          appreciationMeta = {
            source: 'HEURISTIC',
            regionLevel: 'STATE',
            regionLabel: state || 'Unknown',
            asOf: new Date().toISOString(),
            annualizedRatePct: Math.round(appreciationRate * 1000) / 10,
            confidence: 'LOW',
            fallbackChain: ['Explicit national planning fallback'],
            notes: ['Suitable local home-price history was unavailable; using a 3.5% planning assumption.'],
          };
        }
      } catch {
        notes.push('Home-price history is temporarily unavailable, so the projection uses a clearly labeled 3.5% planning assumption.');
        appreciationMeta = {
          source: 'HEURISTIC',
          regionLevel: 'STATE',
          regionLabel: state || 'Unknown',
          asOf: new Date().toISOString(),
          annualizedRatePct: Math.round(appreciationRate * 1000) / 10,
          confidence: 'LOW',
          fallbackChain: ['Explicit national planning fallback'],
          notes: ['Home-price history was unavailable; using a 3.5% planning assumption.'],
        };
      }
    } else {
      notes.push('Used the appreciation rate you provided for this projection.');
    }

    const firstForecast = canonicalForwardExpenses[0] ?? annualExpensesNow;
    const lastForecast =
      canonicalForwardExpenses.at(-1) ?? firstForecast;
    const inferredExpenseGrowth =
      firstForecast > 0 && canonicalForwardExpenses.length > 1
        ? Math.pow(
          lastForecast / firstForecast,
          1 / (canonicalForwardExpenses.length - 1),
        ) - 1
        : 0;
    const sharedFinancialOverrides = {
      appreciationRate: input.appreciationRate,
      inflationRate: input.inflationRate,
      rentGrowthRate: input.rentGrowthRate,
      interestRate: input.interestRate,
      propertyTaxGrowthRate:
        input.propertyTaxGrowthRate ?? input.expenseGrowthRate,
      insuranceGrowthRate:
        input.insuranceGrowthRate ?? input.expenseGrowthRate,
      maintenanceGrowthRate:
        input.maintenanceGrowthRate ?? input.expenseGrowthRate,
      sellingCostPercent: input.sellingCostPercent,
    };

    const hasFinancialOverrideInput = hasFinancialAssumptionInput(sharedFinancialOverrides);
    const financialContext = await this.financialAssumptionService.resolveForTool({
      propertyId,
      toolKey: 'BREAK_EVEN',
      assumptionSetId: input.assumptionSetId,
      requestOverrides: sharedFinancialOverrides,
      canonicalDefaults: {
        appreciationRate,
        inflationRate: 0.035,
        rentGrowthRate: 0.03,
        interestRate: 0.065,
        propertyTaxGrowthRate: inferredExpenseGrowth,
        insuranceGrowthRate: inferredExpenseGrowth,
        maintenanceGrowthRate: inferredExpenseGrowth,
        sellingCostPercent: 0.06,
      },
      legacyFallbacks: {
        appreciationRate,
        propertyTaxGrowthRate: inferredExpenseGrowth,
        insuranceGrowthRate: inferredExpenseGrowth,
        maintenanceGrowthRate: inferredExpenseGrowth,
      },
      createdByUserId: userId ?? null,
      persistOverrides: !input.ephemeral,
    });

    appreciationRate = financialContext.assumptions.appreciationRate;
    const expenseGrowthRate =
      input.expenseGrowthRate !== undefined
        ? input.expenseGrowthRate
        : deriveExpenseGrowthRate(financialContext.assumptions);

    if (input.expenseGrowthRate !== undefined) {
      notes.push('Used the expense-growth rate you provided for this projection.');
    }
    if (hasFinancialOverrideInput && input.ephemeral) {
      notes.push('What-if assumptions were applied to this projection only; nothing was saved.');
      confidence = bumpConfidence(confidence, 'MEDIUM');
    } else if (hasFinancialOverrideInput) {
      notes.push('These planning assumptions were saved for future projections.');
      confidence = bumpConfidence(confidence, 'MEDIUM');
    }
    if (input.assumptionSetId) {
      notes.push('Input assumptions were hydrated from the provided AssumptionSet before projection.');
    }
    if (financialContext.savingsRealizationAnnual !== null && financialContext.savingsRealizationAnnual > 0) {
      notes.push(
        `Savings realization context applied (~$${Math.round(financialContext.savingsRealizationAnnual).toLocaleString()}/yr).`
      );
      confidence = bumpConfidence(confidence, 'MEDIUM');
    }
    if (financialContext.sharedSignalsUsed.length > 0) {
      dataSources.push('SignalService (shared financial signal context)');
    }

    // Project base ownership + appreciation series
    const baseAnnualExpenses = input.expenseGrowthRate !== undefined
      ? buildAnnualCostSeries(annualExpensesNow, expenseGrowthRate, years)
      : [annualExpensesNow, ...canonicalForwardExpenses].slice(0, years);
    const baseAnnualAppGain = buildAnnualGainSeries(homeValueNow, appreciationRate, years);

    // Debt-aware add-ons (interest as cost, principal as equity gain)
    let debtMonthlyPayment: number | null = monthlyPaymentInput;
    const annualDebtInterest = Array.from({ length: years }, () => 0);
    const annualPrincipalPaydown = Array.from({ length: years }, () => 0);

    if (debtMode === 'ON') {
      const debtProjection = projectDebtByYear({
        balanceNow: mortgageBalanceNow as number,
        annualRate: mortgageAnnualRate as number,
        remainingTermMonths: remainingTermMonths as number,
        monthlyPayment: monthlyPaymentInput,
        years,
      });
      debtMonthlyPayment = debtProjection.monthlyPayment;
      for (let i = 0; i < years; i += 1) {
        annualDebtInterest[i] = debtProjection.yearly[i]?.annualInterest ?? 0;
        annualPrincipalPaydown[i] = debtProjection.yearly[i]?.annualPrincipal ?? 0;
      }
    }

    const annualExpenses = baseAnnualExpenses.map((value, idx) =>
      toMoney(value + annualDebtInterest[idx])
    );
    const annualAppGain = baseAnnualAppGain.map((value, idx) =>
      toMoney(value + annualPrincipalPaydown[idx])
    );

    // Cumulative + net
    const projectionOut: BreakEvenDTO['projection'] = [];
    let cumExp = 0;
    let cumGain = 0;

    for (let i = 0; i < years; i++) {
      cumExp += annualExpenses[i];
      cumGain += annualAppGain[i];
      const net = cumGain - cumExp;

      projectionOut.push({
        year: nowYear + i,
        annualExpenses: toMoney(annualExpenses[i]),
        annualAppreciationGain: toMoney(annualAppGain[i]),
        cumulativeExpenses: toMoney(cumExp),
        cumulativeAppreciationGain: toMoney(cumGain),
        netCumulative: toMoney(net),
      });
    }

    // Break-even status
    const netSeries = projectionOut.map((x) => x.netCumulative);
    const beIdx = firstBreakEvenIndex(netSeries);
    const reached = beIdx !== null;

    const status: BreakEvenDTO['breakEven']['status'] =
      netSeries[0] >= 0 ? 'ALREADY_BREAKEVEN' : reached ? 'PROJECTED' : 'NOT_REACHED';

    const breakEvenYearIndex = status === 'ALREADY_BREAKEVEN' ? 1 : beIdx;
    const breakEvenCalendarYear =
      breakEvenYearIndex !== null ? nowYear + (breakEvenYearIndex - 1) : null;
    const netAtBreakEven =
      breakEvenYearIndex !== null ? projectionOut[breakEvenYearIndex - 1]?.netCumulative ?? null : null;

    // Sensitivity (unchanged)
    const sens = (adj: number) => {
      let cumE = 0;
      let cumG = 0;
      const net: number[] = [];

      const ar = appreciationRate + adj;
      const er = expenseGrowthRate - adj * 0.5;

      const gains = buildAnnualGainSeries(homeValueNow, ar, years);
      const costs = adj === 0 && input.expenseGrowthRate === undefined
        ? baseAnnualExpenses
        : ownershipCosts.forwardAnnualDollars.length > 0
          ? [
              annualExpensesNow,
              ...ownershipCosts.forwardAnnualDollars.map((period) =>
                adj < 0 ? period.high : period.low),
            ].slice(0, years)
          : buildAnnualCostSeries(annualExpensesNow, er, years);
      for (let t = 0; t < years; t++) {
        cumE += costs[t] + annualDebtInterest[t];
        cumG += gains[t] + annualPrincipalPaydown[t];
        net.push(toMoney(cumG - cumE));
      }

      const idx = firstBreakEvenIndex(net);
      return { breakEvenYearIndex: idx, netAtHorizon: net[net.length - 1] };
    };

    const conservative = sens(-0.01);
    const base = sens(0);
    const optimistic = sens(+0.01);
    const range = rangeLabel(optimistic.breakEvenYearIndex, conservative.breakEvenYearIndex);

    // Events + drivers (your current impl keeps events empty; OK for now)
    const events: BreakEvenDTO['events'] = [];
    const drivers: BreakEvenDTO['drivers'] = [];

    const zp = zipPrefix(zipCode);
    if (zp) {
      drivers.push({
        factor: 'Local pricing environment',
        impact: 'LOW',
        explanation: `The projection uses broad local context for ZIP area ${zp}; it is not a property-specific valuation.`,
      });
    }

    drivers.push({
      factor: 'Appreciation rate (key driver)',
      impact: 'HIGH',
      explanation:
        input.appreciationRate !== undefined
          ? 'Uses the appreciation rate you provided for this projection.'
          : appreciationMeta?.source === 'FHFA'
            ? `Based on Federal Housing Finance Agency home-price history for ${appreciationMeta.regionLabel}.`
            : 'Uses a 3.5% planning assumption because suitable local home-price history was unavailable.',
    });
    drivers.push({
      factor: debtMode === 'ON' ? 'Debt-aware ownership math' : 'Debt context missing',
      impact: debtMode === 'ON' ? 'MEDIUM' : 'HIGH',
      explanation:
        debtMode === 'ON'
          ? 'Interest is treated as ownership cost and principal paydown as equity gain in each projected year.'
          : 'Mortgage context is unavailable, so debt carrying costs are not included in this break-even projection.',
    });

    const assumptionSetSuffix = financialContext.assumptionSetId
      ? `?assumptionSetId=${encodeURIComponent(financialContext.assumptionSetId)}`
      : '';
    const nextAction: BreakEvenDTO['nextAction'] =
      debtMode === 'OFF'
        ? {
            toolKey: 'sell-hold-rent',
            label: 'Add mortgage details for debt-aware modeling',
            href: `/dashboard/properties/${propertyId}/tools/sell-hold-rent${assumptionSetSuffix}#financing-profile`,
            reason: 'Debt context is missing, so break-even is currently directional.',
          }
        : reached
          ? {
              toolKey: 'capital-timeline',
              label: 'Plan capital events after break-even',
              href: `/dashboard/properties/${propertyId}/tools/capital-timeline${assumptionSetSuffix}`,
              reason: 'Break-even is projected; capital sequencing is the next decision.',
            }
          : {
              toolKey: 'sell-hold-rent',
              label: 'Compare Sell / Hold / Rent outcomes',
              href: `/dashboard/properties/${propertyId}/tools/sell-hold-rent${assumptionSetSuffix}`,
              reason: 'Break-even is not reached in this horizon, so disposition options should be compared.',
            };

    return {
      ownershipCostContext: ownershipCostContext(ownershipCosts),
      assumptionSetId: financialContext.assumptionSetId,
      preferenceProfileId: financialContext.preferenceProfileId,
      sharedSignalsUsed: financialContext.sharedSignalsUsed,
      financialAssumptions: financialContext.assumptions,
      input: {
        propertyId,
        years,
        addressLabel,
        state,
        zipCode,
        overrides: {
          homeValueNow: input.homeValueNow,
          appreciationRate: input.appreciationRate,
          expenseGrowthRate: input.expenseGrowthRate,
          inflationRate: input.inflationRate,
          rentGrowthRate: input.rentGrowthRate,
          interestRate: input.interestRate,
          propertyTaxGrowthRate: input.propertyTaxGrowthRate,
          insuranceGrowthRate: input.insuranceGrowthRate,
          maintenanceGrowthRate: input.maintenanceGrowthRate,
          sellingCostPercent: input.sellingCostPercent,
          mortgageBalance: input.mortgageBalance,
          mortgageAnnualRate: input.mortgageAnnualRate,
          remainingTermMonths: input.remainingTermMonths,
          monthlyPayment: input.monthlyPayment,
        },
      },

      current: {
        homeValueNow,
        appreciationRate,
        annualExpensesNow,
        debtMode,
        mortgageBalanceNow,
        mortgageAnnualRate,
        mortgageRateSource: mortgageRate.source,
        mortgageRateDisclosure: mortgageRate.disclosure,
        remainingTermMonths,
        monthlyPayment: debtMode === 'ON' ? debtMonthlyPayment : monthlyPaymentInput,
      },

      projection: projectionOut,

      breakEven: {
        status,
        reached,
        breakEvenYearIndex,
        breakEvenCalendarYear,
        netAtBreakEven,
      },

      sensitivity: { conservative, base, optimistic, rangeLabel: range },

      events,

      rollup: {
        netAtHorizon: projectionOut[projectionOut.length - 1].netCumulative,
        cumulativeExpensesAtHorizon: projectionOut[projectionOut.length - 1].cumulativeExpenses,
        cumulativeAppreciationAtHorizon: projectionOut[projectionOut.length - 1].cumulativeAppreciationGain,
        cumulativePrincipalAtHorizon: toMoney(annualPrincipalPaydown.reduce((sum, paid) => sum + paid, 0)),
      },

      drivers,
      nextAction,

      meta: {
        generatedAt: new Date().toISOString(),
        dataSources,
        notes,
        confidence: confidenceWithMissingCosts(confidence, missingCosts),
        ...(missingCosts.length ? { missingCosts: missingCosts.map(({ label }) => label) } : {}),
        appreciation: appreciationMeta,
      },
    };
  }
}
