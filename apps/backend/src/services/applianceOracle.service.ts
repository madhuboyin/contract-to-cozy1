// apps/backend/src/services/applianceOracle.service.ts

import { completedYears, expectedLifeYears, lifecycleAgeYears } from './itemLifecycle';
import { GoogleGenAI } from "@google/genai";
import { executeGovernedAIRequest, resolveGovernedAIModel } from './ai/aiRequestGovernance.service';
import { prisma } from '../lib/prisma';
// [NEW IMPORT] Import AI constants
import { 
  LLM_MODEL_CONFIG, 
  ORACLE_RECOMMENDATION_PROMPT_TEMPLATE 
} from '../config/ai-constants';
import { estimatedReplacementCostCents } from './itemCostEstimate';
import { listPropertyApplianceInventory } from './propertyApplianceInventory.service';
import { logger } from '../lib/logger';
import { getProtectionContextDecisions } from './protection/context';
import type { FeatureDecision } from '../modules/propertyContext';

interface ApplianceFailurePrediction {
  applianceName: string;
  category: string;
  currentAge: number;
  expectedLife: number;
  remainingLife: number;
  failureRisk: number; // 0-100%
  urgency: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  estimatedFailureDate: Date;
  replacementCost: number;
  recommendations: ApplianceRecommendation[];
  maintenanceImpact: string;
  // Additive (Ask lifespan bars, FRD v1.78): the inventory item behind the prediction and the typical life range
  // (average ± variance from the lifespan table). The page ignores them.
  inventoryItemId?: string | null;
  typicalLifeYears?: { min: number; max: number };
}

interface ApplianceRecommendation {
  brand: string;
  model: string;
  features: string[];
  estimatedCost: number;
  energyRating: string;
  warranty: string;
  reasoning: string;
  confidence?: 'LOW' | 'MEDIUM';
  validation?: {
    costModel: 'REPLACEMENT_COST_BOUNDS_V1';
    baselineEstimate: number;
    costWasClamped: boolean;
    notes: string[];
  };
}

interface OracleReport {
  propertyId: string;
  propertyAddress: string;
  totalAppliances: number;
  criticalCount: number;
  highRiskCount: number;
  estimatedTotalCost: number;
  predictions: ApplianceFailurePrediction[];
  meta: {
    classification: 'EDUCATIONAL_ESTIMATE';
    financialPlanningSafe: false;
    disclaimer: string;
  };
  generatedAt: Date;
  propertyContext: { propertyId: string; contextVersion: string; decision: FeatureDecision };
  // Appliances left out because no age is recorded (the prediction needs one). Additive; the page ignores it.
  appliancesWithoutAge?: number;
  // Additive (FRD v1.78): which appliances those are, so Ask can offer to record the missing purchase date.
  appliancesWithoutAgeItems?: Array<{ inventoryItemId: string | null; applianceName: string }>;
}

const APPLIANCE_LIFESPAN_DATA = {
  'HVAC': { avgLife: 15, variance: 3, category: 'HVAC' },
  'HVAC Furnace': { avgLife: 15, variance: 3, category: 'HVAC' },
  'HVAC Air Conditioner': { avgLife: 15, variance: 3, category: 'HVAC' },
  'Water Heater': { avgLife: 10, variance: 2, category: 'PLUMBING' },
  'Water Heater (Tank)': { avgLife: 10, variance: 2, category: 'PLUMBING' },
  'Water Heater (Tankless)': { avgLife: 20, variance: 3, category: 'PLUMBING' },
  'Refrigerator': { avgLife: 13, variance: 2, category: 'APPLIANCE' },
  'Dishwasher': { avgLife: 10, variance: 2, category: 'APPLIANCE' },
  'Washer': { avgLife: 11, variance: 2, category: 'APPLIANCE' },
  'Dryer': { avgLife: 13, variance: 2, category: 'APPLIANCE' },
  'Oven': { avgLife: 15, variance: 3, category: 'APPLIANCE' },
  'Range': { avgLife: 15, variance: 3, category: 'APPLIANCE' },
  'Microwave': { avgLife: 9, variance: 1, category: 'APPLIANCE' },
  'Garbage Disposal': { avgLife: 12, variance: 2, category: 'PLUMBING' },
  'Roof': { avgLife: 20, variance: 5, category: 'ROOFING' },
};

export class ApplianceOracleService {
  private ai: GoogleGenAI;

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      logger.warn('[APPLIANCE-ORACLE] GEMINI_API_KEY not set - recommendations will be basic');
    }
    this.ai = apiKey ? new GoogleGenAI({ apiKey }) : null as any;
  }

  // includeRecommendations: false skips the per-appliance Gemini product recommendations and returns only the calculated
  // failure risk (Ask, FRD v1.70). The page's route keeps the default.
  async generateOracleReport(propertyId: string, userId: string, options: { includeRecommendations?: boolean } = {}): Promise<OracleReport> {
    const includeRecommendations = options.includeRecommendations ?? true;
    const protectionContext = await getProtectionContextDecisions(propertyId, userId, 'APPLIANCE_ORACLE');
    // Get property with all appliance data
    const property = await prisma.property.findFirst({
      where: { id: propertyId, homeownerProfile: { userId } },
      include: {
        homeownerProfile: true,
      }
    });

    if (!property) {
      throw new Error('Property not found or access denied');
    }
    
    const applianceInventory = await listPropertyApplianceInventory(propertyId);

    if (!Array.isArray(applianceInventory) || applianceInventory.length === 0) {
      return {
        propertyId,
        propertyAddress: property.address,
        totalAppliances: 0,
        criticalCount: 0,
        highRiskCount: 0,
        estimatedTotalCost: 0,
        predictions: [],
        meta: {
          classification: 'EDUCATIONAL_ESTIMATE',
          financialPlanningSafe: false,
          disclaimer:
            'Replacement costs and product recommendations are educational estimates based on national baseline data. ' +
            'Actual costs vary by region, installer, and current market conditions. ' +
            'Obtain contractor bids before making purchasing or budgeting decisions.',
        },
        generatedAt: new Date(),
        propertyContext: {
          propertyId,
          contextVersion: protectionContext.contextVersion,
          decision: protectionContext.decisions.applianceOracle,
        },
      };
    }

    // Analyze each appliance
    const predictions: ApplianceFailurePrediction[] = [];
    let appliancesWithoutAge = 0;
    const appliancesWithoutAgeItems: Array<{ inventoryItemId: string | null; applianceName: string }> = [];

    // The item's own recorded costs, so this and Repair or Replace give one figure.
    const costs = new Map((await prisma.inventoryItem.findMany({
      where: { propertyId, id: { in: applianceInventory.map((asset) => asset.id) } },
      select: { id: true, name: true, replacementCostCents: true, purchaseCostCents: true },
    })).map((item) => [item.id, item]));

    for (const appliance of applianceInventory) {
      const cost = costs.get(appliance.id);
      const asset = { ...appliance, itemName: cost?.name, replacementCostCents: cost?.replacementCostCents, purchaseCostCents: cost?.purchaseCostCents };
      const prediction = await this.analyzeSingleAppliance(asset, property, includeRecommendations);
      if (prediction) {
        predictions.push(prediction);
      } else {
        appliancesWithoutAge += 1;
        appliancesWithoutAgeItems.push({ inventoryItemId: asset.id ?? null, applianceName: asset.assetType || 'Unknown' });
      }
    }

    // Sort by urgency and failure risk
    predictions.sort((a, b) => {
      const urgencyOrder = { 'CRITICAL': 4, 'HIGH': 3, 'MEDIUM': 2, 'LOW': 1 };
      const urgencyDiff = urgencyOrder[b.urgency] - urgencyOrder[a.urgency];
      if (urgencyDiff !== 0) return urgencyDiff;
      return b.failureRisk - a.failureRisk;
    });

    // Calculate summary stats
    const criticalCount = predictions.filter(p => p.urgency === 'CRITICAL').length;
    const highRiskCount = predictions.filter(p => p.urgency === 'HIGH').length;
    const estimatedTotalCost = predictions
      .filter(p => p.urgency === 'CRITICAL' || p.urgency === 'HIGH')
      .reduce((sum, p) => sum + p.replacementCost, 0);

    return {
      propertyId,
      propertyAddress: property.address,
      totalAppliances: predictions.length,
      criticalCount,
      highRiskCount,
      estimatedTotalCost,
      predictions,
      meta: {
        classification: 'EDUCATIONAL_ESTIMATE',
        financialPlanningSafe: false,
        disclaimer:
          'Replacement costs and product recommendations are educational estimates based on national baseline data. ' +
          'Actual costs vary by region, installer, and current market conditions. ' +
          'Obtain contractor bids before making purchasing or budgeting decisions.',
      },
      generatedAt: new Date(),
      propertyContext: {
        propertyId,
        contextVersion: protectionContext.contextVersion,
        decision: protectionContext.decisions.applianceOracle,
      },
      appliancesWithoutAge,
      appliancesWithoutAgeItems,
    };
  }

  private async analyzeSingleAppliance(
    asset: any, 
    property: any,
    includeRecommendations = true,
  ): Promise<ApplianceFailurePrediction | null> {
    const applianceName = asset.assetType || asset.name || asset.type || 'Unknown';
    // Calculate age from installationYear if available
    const currentYear = new Date().getFullYear();
    // Only a missing date means "no age". An appliance bought this calendar year is age 0 and is analysed (FRD v1.78:
    // it used to be skipped as if no date were recorded). A future year is treated as no usable age.
    const purchasedOn: Date | null = asset.purchasedOn ? new Date(asset.purchasedOn) : null;
    const exactAge = purchasedOn && purchasedOn.getTime() <= Date.now() ? lifecycleAgeYears(purchasedOn) : null;
    // Counted from the recorded day, as the Status Board and the item card do: a year alone reads up to a year out.
    const age: number | null = exactAge !== null ? completedYears(exactAge) : asset.installationYear != null
      ? currentYear - asset.installationYear
      : (typeof asset.age === 'number' ? asset.age : null);

    if (age === null || age < 0) return null; // Skip if no age data

    // Get lifespan data
    const lifespanData = this.getLifespanData(applianceName);
    // The shared expected-life table (itemLifecycle.ts), so this risk agrees with the Status Board and repair-or-replace.
    const expectedLife = expectedLifeYears({ name: applianceName, category: 'APPLIANCE' });
    const category = lifespanData.category;

    // Calculate remaining life and failure risk
    const remainingLife = Math.max(0, expectedLife - age);
    const ageRatio = (exactAge ?? age) / expectedLife;
    
    // Failure risk calculation (exponential curve)
    let failureRisk = 0;
    if (ageRatio < 0.5) {
      failureRisk = ageRatio * 10; // 0-5% risk in first half of life
    } else if (ageRatio < 0.75) {
      failureRisk = 5 + (ageRatio - 0.5) * 40; // 5-15% in 50-75% range
    } else if (ageRatio < 1.0) {
      failureRisk = 15 + (ageRatio - 0.75) * 100; // 15-40% in 75-100% range
    } else {
      failureRisk = 40 + Math.min(60, (ageRatio - 1.0) * 120); // 40-100% past expected life
    }

    failureRisk = Math.min(100, Math.max(0, failureRisk));

    // Determine urgency
    let urgency: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    if (failureRisk >= 75 || remainingLife <= 0) {
      urgency = 'CRITICAL';
    } else if (failureRisk >= 50 || remainingLife <= 2) {
      urgency = 'HIGH';
    } else if (failureRisk >= 25 || remainingLife <= 5) {
      urgency = 'MEDIUM';
    } else {
      urgency = 'LOW';
    }

    // Estimate failure date
    const monthsRemaining = remainingLife * 12;
    const estimatedFailureDate = exactAge !== null && remainingLife > 0 ? new Date(purchasedOn!) : new Date();
    if (exactAge !== null && remainingLife > 0) estimatedFailureDate.setFullYear(estimatedFailureDate.getFullYear() + expectedLife);
    else estimatedFailureDate.setMonth(estimatedFailureDate.getMonth() + Math.max(0, monthsRemaining));

    // Get replacement cost
    const replacementCost = Math.round(estimatedReplacementCostCents({ category: 'APPLIANCE', name: asset.itemName, assetType: applianceName, replacementCostCents: asset.replacementCostCents, purchaseCostCents: asset.purchaseCostCents }) / 100);

    // Generate AI recommendations
    const recommendations = includeRecommendations
      ? await this.getAIRecommendations(applianceName, category, replacementCost, property)
      : [];

    // Maintenance impact
    // Counted to the estimated date, not in whole birthdays: with 13 months left it is one year, not two.
    const yearsLeft = Math.max(0, (estimatedFailureDate.getTime() - Date.now()) / (365.25 * 24 * 60 * 60 * 1000));
    const maintenanceImpact = this.getMaintenanceImpact(urgency, Math.round(yearsLeft));

    return {
      applianceName,
      category,
      currentAge: age,
      expectedLife,
      remainingLife,
      failureRisk: Math.round(failureRisk),
      urgency,
      estimatedFailureDate,
      replacementCost,
      recommendations,
      maintenanceImpact,
      inventoryItemId: asset.id ?? null,
      typicalLifeYears: { min: Math.max(0, expectedLife - lifespanData.variance), max: expectedLife + lifespanData.variance },
    };
  }

  private getLifespanData(applianceName: string): { avgLife: number; variance: number; category: string } {
    // Try exact match first
    if (APPLIANCE_LIFESPAN_DATA[applianceName as keyof typeof APPLIANCE_LIFESPAN_DATA]) {
      return APPLIANCE_LIFESPAN_DATA[applianceName as keyof typeof APPLIANCE_LIFESPAN_DATA];
    }

    // Try partial match
    const nameLower = applianceName.toLowerCase();
    for (const [key, value] of Object.entries(APPLIANCE_LIFESPAN_DATA)) {
      if (nameLower.includes(key.toLowerCase()) || key.toLowerCase().includes(nameLower)) {
        return value;
      }
    }

    // Default
    return { avgLife: 12, variance: 2, category: 'APPLIANCE' };
  }

  private async getAIRecommendations(
    applianceName: string,
    category: string,
    budget: number,
    property: any
  ): Promise<ApplianceRecommendation[]> {
    if (!this.ai) {
      // Fallback recommendations without AI
      return this.getBasicRecommendations(applianceName, budget);
    }

    try {
      // [REFACTORED] Use imported template function
      const prompt = ORACLE_RECOMMENDATION_PROMPT_TEMPLATE(applianceName, budget, property);

      const model = resolveGovernedAIModel('ADVANCED');
      const response = await executeGovernedAIRequest({ routeId: 'ai:appliance-oracle', model, structuredOutputRequired: true, structuredOutputConfigured: true, work: () => this.ai.models.generateContent({
        // [REFACTORED] Use constant for model
        model,
        contents: [{
          role: "user",
          parts: [{ text: prompt }]
        }],
        config: {
          // [REFACTORED] Use constant for maxOutputTokens
          maxOutputTokens: LLM_MODEL_CONFIG.ORACLE_MAX_TOKENS,
          // [REFACTORED] Use constant for temperature
          temperature: LLM_MODEL_CONFIG.RECOMMENDATION_TEMPERATURE,
          responseMimeType: 'application/json',
        }
      }) });

      const text = response.text;
      if (!text) {
        throw new Error('AI service returned an empty response');
      }
      const cleanedText = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const recommendations = JSON.parse(cleanedText);

      return this.applyReplacementCostGuardrails(
        recommendations.slice(0, 3),
        applianceName,
        budget,
      );
    } catch (error) {
      logger.error({ err: error }, '[APPLIANCE-ORACLE] AI recommendation error');
      return this.getBasicRecommendations(applianceName, budget);
    }
  }

  private applyReplacementCostGuardrails(
    recommendations: ApplianceRecommendation[],
    applianceName: string,
    baselineEstimate: number,
  ): ApplianceRecommendation[] {
    const minCost = Math.round(baselineEstimate * 0.6);
    const maxCost = Math.round(baselineEstimate * 1.6);

    return recommendations.map((rec) => {
      const raw = Number(rec.estimatedCost);
      const bounded = Math.max(minCost, Math.min(maxCost, Number.isFinite(raw) && raw > 0 ? Math.round(raw) : baselineEstimate));
      const costWasClamped = bounded !== raw;
      const notes: string[] = [];
      if (costWasClamped) {
        notes.push(`Cost adjusted to baseline range for ${applianceName} (±60% of national estimate).`);
      }
      return {
        ...rec,
        estimatedCost: bounded,
        confidence: costWasClamped ? 'LOW' : 'MEDIUM',
        validation: {
          costModel: 'REPLACEMENT_COST_BOUNDS_V1',
          baselineEstimate,
          costWasClamped,
          notes,
        },
      };
    });
  }

  private getBasicRecommendations(applianceName: string, budget: number): ApplianceRecommendation[] {
    // Fallback recommendations
    const nameLower = applianceName.toLowerCase();
    
    if (nameLower.includes('hvac') || nameLower.includes('furnace')) {
      return [
        {
          brand: 'Carrier',
          model: 'Infinity Series',
          features: ['Variable speed', 'Smart thermostat compatible', 'SEER 20+'],
          estimatedCost: Math.round(budget),
          energyRating: 'Energy Star Certified',
          warranty: '10 year parts',
          reasoning: 'Industry-leading efficiency and reliability'
        }
      ];
    }

    if (nameLower.includes('water heater')) {
      return [
        {
          brand: 'Rheem',
          model: 'Performance Platinum',
          features: ['50 gallon capacity', 'Self-cleaning', 'Leak detection'],
          estimatedCost: Math.round(budget),
          energyRating: 'Energy Factor 0.95',
          warranty: '10 year tank, 1 year parts',
          reasoning: 'Excellent value with long warranty'
        }
      ];
    }

    // Generic recommendation
    return [
      {
        brand: 'Major Brand',
        model: 'Premium Model',
        features: ['Energy efficient', 'Reliable', 'Good warranty'],
        estimatedCost: Math.round(budget),
        energyRating: 'Energy Star',
        warranty: '5-10 years',
        reasoning: 'Consult a professional for specific recommendations'
      }
    ];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // POST-VERIFICATION LIFESPAN RECALCULATION
  // Called fire-and-forget after item verification or relevant field updates.
  // Never throws — all errors are caught and logged internally.
  // ═══════════════════════════════════════════════════════════════════════════

  private static readonly PREMIUM_MANUFACTURERS = new Set(
    ['carrier', 'trane', 'lennox', 'rheem', 'bosch']
  );

  async recalculateLifespan(itemId: string): Promise<void> {
    try {
      const item = await prisma.inventoryItem.findUnique({
        where: { id: itemId },
      });

      if (!item) {
        logger.error(`[LIFESPAN] Item ${itemId} not found — skipping recalculation`);
        return;
      }

      // Get base lifespan from category/name lookup
      const lifespanData = this.getLifespanData(item.name);
      let adjustedLife = lifespanData.avgLife;

      // Check technicalSpecs for precision adjustments
      const specs = (item.technicalSpecs as Record<string, any>) || {};
      let usedPrecision = false;

      // HVAC: SEER rating adjustments
      if (lifespanData.category === 'HVAC' && specs.seer_rating != null) {
        const seer = Number(specs.seer_rating);
        if (!isNaN(seer)) {
          if (seer >= 16) {
            adjustedLife += 2;
            usedPrecision = true;
          } else if (seer < 13) {
            adjustedLife -= 2;
            usedPrecision = true;
          }
        }
      }

      // Water Heater: tankless vs tank, tank size
      const nameLower = item.name.toLowerCase();
      if (nameLower.includes('water heater') || nameLower.includes('water_heater')) {
        if (nameLower.includes('tankless') || specs.type === 'tankless') {
          adjustedLife = 20; // Tankless base
          usedPrecision = true;
        } else if (specs.tank_gallons != null) {
          const gallons = Number(specs.tank_gallons);
          if (!isNaN(gallons) && gallons > 50) {
            adjustedLife -= 1; // Larger tanks degrade faster
            usedPrecision = true;
          }
        }
      }

      // Premium manufacturer bonus
      const manufacturer = (specs.manufacturer || item.manufacturer || '').toLowerCase().trim();
      if (manufacturer && ApplianceOracleService.PREMIUM_MANUFACTURERS.has(manufacturer)) {
        adjustedLife += 1;
        usedPrecision = true;
      }

      if (usedPrecision) {
        logger.info(`[LIFESPAN] Precision calculation for item ${itemId} — adjusted life: ${adjustedLife}yr`);
      } else {
        logger.info(`[LIFESPAN] Category default calculation for item ${itemId} — base life: ${adjustedLife}yr`);
      }

      // Determine base date from the canonical inventory item.
      const baseDate = item.purchasedOn;

      if (!baseDate) {
        logger.info(`[LIFESPAN] No base date for item ${itemId} — cannot compute expiry`);
        return;
      }

      const expectedExpiryDate = new Date(baseDate);
      expectedExpiryDate.setFullYear(expectedExpiryDate.getFullYear() + adjustedLife);

      await prisma.inventoryItem.update({
        where: { id: itemId },
        data: { expectedExpiryDate },
      });

      logger.info(`[LIFESPAN] Updated expectedExpiryDate for item ${itemId} → ${expectedExpiryDate.toISOString()}`);
    } catch (err) {
      logger.error({ err }, `[LIFESPAN] Recalculation failed for item ${itemId}`);
    }
  }

  // Said beside "About N years left", so it must agree with N.
  private getMaintenanceImpact(urgency: string, remainingLife: number): string {
    if (urgency === 'CRITICAL') {
      return 'Plan the replacement now, before it fails';
    }
    if (urgency === 'HIGH') {
      return remainingLife <= 1 ? 'Plan to replace it within a year' : `Plan to replace it within about ${remainingLife} years`;
    }
    if (urgency === 'MEDIUM') {
      return 'Start setting money aside for a replacement';
    }
    return 'Monitor condition. No immediate action needed';
  }
}

export const applianceOracleService = new ApplianceOracleService();
