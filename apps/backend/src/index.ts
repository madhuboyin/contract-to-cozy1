// apps/backend/src/index.ts
// Sentry MUST be initialized before any other import so its OpenTelemetry
// instrumentation can wrap Express, Prisma, and HTTP clients correctly.
import * as Sentry from '@sentry/node';
Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV ?? 'development',
  tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
  // Never log Sentry's own debug output to production logs
  debug: false,
  // beforeSend: strip any accidental PII from error events
  beforeSend(event) {
    if (event.request?.cookies) delete event.request.cookies;
    if (event.request?.headers?.['authorization']) {
      event.request.headers['authorization'] = '[Filtered]';
    }
    return event;
  },
});

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import swaggerUi from 'swagger-ui-express';
import basicAuth from 'express-basic-auth';
import { prisma } from './lib/prisma';
import { redis } from './lib/redis';
import { runDeepHealthChecks } from './lib/deepHealth';
import { resolveServiceBuildIdentity } from './config/buildIdentity';
import './productFramework/capabilities/canonicalCapabilityRegistry';

// Import swagger config
import { swaggerSpec } from './config/swagger.config';

// Import routes
import mobileAuthRoutes from './routes/mobileAuth.routes';
import { purgeExpiredRetries } from './services/mobileSession.service';
import authRoutes from './routes/auth.routes';
import providerRoutes from './routes/provider.routes';
import bookingRoutes from './routes/booking.routes';
import homeReportExportRoutes from './routes/homeReportExport.routes';
import propertyRoutes from './routes/property.routes';
import mobileRoutes from './routes/mobile.routes';
import pushRoutes from './routes/push.routes';
import userRoutes from './routes/user.routes';
import checklistRoutes from './routes/checklist.routes';
import serviceCategoryRoutes from './routes/service-category.routes';
import maintenanceRoutes from './routes/maintenance.routes';
import homeownerManagementRoutes from './routes/home-management.routes';
import riskRoutes from './routes/risk.routes';
import askRoutes from './routes/ask.routes';
import emergencyRoutes from './routes/emergency.routes';
import documentRoutes from './routes/document.routes';
import homeRecordsRoutes from './routes/homeRecords.routes';
import propertySaleCaseRoutes from './routes/propertySaleCase.routes';
import oracleRoutes from './routes/applianceOracle.routes';
import budgetRoutes from './routes/budgetForecaster.routes';
import climateRoutes from './routes/climateRisk.routes';
import modificationRoutes from './routes/homeModification.routes';
import appreciationRoutes from './routes/propertyAppreciation.routes';
import energyRoutes from './routes/energyAuditor.routes';
import visualInspectorRoutes from './routes/visualInspector.routes';
import taxAppealRoutes from './routes/taxAppeal.routes';
import movingConciergeRoutes from './routes/movingConcierge.routes';
import { communityRoutes } from './community/community.routes';
import sellerPrepRoutes from './sellerPrep/sellerPrep.routes';
import feedbackRoutes from './feedback/feedback.routes';
import localUpdatesRoutes from './localUpdates/localUpdates.routes';
import homeActionsRoutes from './routes/homeActions.routes';
import agentSpecialistRoutes from './routes/agentSpecialist.routes';
import adminEnvelopeCoverageRoutes from './routes/adminEnvelopeCoverage.routes';

// Import middleware
import { errorHandler } from './middleware/error.middleware';
import { authenticate, requireMfa, requireRole } from './middleware/auth.middleware';
import { requireCapability } from './middleware/adminCapability.middleware';
import { apiRateLimiter } from './middleware/rateLimiter.middleware';
import { csrfProtection, getCsrfToken } from './middleware/csrf.middleware';
import cspReportRoutes from './routes/cspReport.routes';
import { UserRole } from './types/auth.types';
import notificationRoutes from './routes/notification.routes';
import seasonalChecklistRoutes from './routes/seasonalChecklist.routes';
import homeBuyerTaskRoutes from './routes/homeBuyerTask.routes';
import newHomeSetupRoutes from './routes/newHomeSetup.routes';
import propertyMaintenanceTaskRoutes from './routes/propertyMaintenanceTask.routes';
import inventoryRoutes from './routes/inventory.routes';
import { insuranceQuoteRouter } from './routes/insuranceQuote.routes';
import claimsRoutes from './routes/claims.routes';
import incidentsRouter from './routes/incidents.routes';
import recallsRoutes from './routes/recalls.routes';
import roomInsightsRoutes from './routes/roomInsights.routes';
import roomPlantAdvisorRoutes from './routes/roomPlantAdvisor.routes';
import homeEventsRoutes from './routes/homeEvents.routes';
import propertyTaxRoutes from './routes/propertyTax.routes';
import insuranceCostTrendRoutes from './routes/insuranceCostTrend.routes';
import ownershipCostsRoutes from './routes/ownershipCosts.routes';
import ownershipCostOperationsRoutes from './routes/ownershipCostOperations.routes';
import sellHoldRentRoutes from './routes/sellHoldRent.routes';
import toolOverrideRoutes from './routes/toolOverride.routes';
import breakEvenRoutes from './routes/breakEven.routes';
import propertyOnboardingRoutes from './routes/propertyOnboarding.routes';
import coverageAnalysisRoutes from './routes/coverageAnalysis.routes';
import insuranceMarketContextRoutes from './routes/insuranceMarketContext.routes';
import riskPremiumOptimizerRoutes from './routes/riskPremiumOptimizer.routes';
import doNothingSimulatorRoutes from './routes/doNothingSimulator.routes';
import propertyScoreSnapshotRoutes from './routes/propertyScoreSnapshot.routes';
import homeCapitalTimelineRoutes from './routes/homeCapitalTimeline.routes';
import homeReserveFundRoutes from './routes/homeReserveFund.routes';
import dailyHomePulseRoutes from './routes/dailyHomePulse.routes';
import homeScoreReportRoutes from './routes/homeScoreReport.routes';
import homeScoreShareRoutes from './routes/homeScoreShare.routes';
import propertyBriefRoutes from './propertyBrief/propertyBrief.routes';
import neighbourhoodTrustRoutes from './routes/neighbourhoodTrust.routes';
import homeSavingsRoutes from './routes/homeSavings.routes';
import homeStatusBoardRoutes from './routes/homeStatusBoard.routes';
import inventoryVerificationRoutes from './routes/inventoryVerification.routes';
import maintenancePredictionRoutes from './routes/maintenancePrediction.routes';
import weatherRoutes from './routes/weather.routes';
import environmentReportRoutes from './routes/environmentReport.routes';
import servicePriceRadarRoutes from './routes/servicePriceRadar.routes';
import negotiationShieldRoutes from './routes/negotiationShield.routes';
import priceFinalizationRoutes from './routes/priceFinalization.routes';
import quoteComparisonRoutes from './routes/quoteComparison.routes';
import homeEventRadarRoutes from './routes/homeEventRadar.routes';
import homeEventRadarAdminRoutes from './routes/homeEventRadarAdmin.routes';
import homeRiskReplayRoutes from './routes/homeRiskReplay.routes';
import guidanceRoutes from './routes/guidance.routes';
import vaultRoutes from './routes/vault.routes';
import narrativeRoutes from './routes/narrative.routes';
import knowledgeHubRoutes from './routes/knowledgeHub.routes';
import knowledgeHubAdminRoutes from './routes/knowledgeHubAdmin.routes';
import homeDigitalWillRoutes from './routes/homeDigitalWill.routes';
import hiddenAssetsRoutes from './routes/hiddenAssets.routes';
import hiddenAssetSensitiveFactsRoutes from './routes/hiddenAssetSensitiveFacts.routes';
import savingsBenefitsUnifiedRoutes from './routes/savingsBenefitsUnified.routes';
import homeDigitalTwinRoutes from './routes/homeDigitalTwin.routes';
import neighborhoodIntelligenceRoutes from './neighborhoodIntelligence/neighborhoodIntelligence.routes';
import propertyIntelligenceRoutes from './propertyIntelligence/propertyIntelligence.routes';
import propertyChangeRoutes from './propertyChanges/propertyChange.routes';
import adminAnalyticsRoutes from './routes/adminAnalytics.routes';
import navigationAnalyticsRoutes from './routes/navigationAnalytics.routes';
import adminWorkerJobsRoutes from './routes/adminWorkerJobs.routes';
import adminSharedDataRoutes from './routes/adminSharedData.routes';
import adminPersonalizationRoutes from './routes/adminPersonalization.routes';
import adminHomeActionProactiveDeliveryRoutes from './routes/adminHomeActionProactiveDelivery.routes';
import adminCalibrationReleaseRoutes from './routes/adminCalibrationRelease.routes';
import adminCapabilityRoutes from './routes/adminCapability.routes';
import adminUserSupportRoutes from './routes/adminUserSupport.routes';
import adminAuditExplorerRoutes from './routes/adminAuditExplorer.routes';
import adminReviewModerationRoutes from './routes/adminReviewModeration.routes';
import adminProviderOpsRoutes from './routes/adminProviderOps.routes';
import adminBookingOpsRoutes from './routes/adminBookingOps.routes';
import adminHomeOperationsRoutes from './routes/adminHomeOperations.routes';
import adminIntelligenceRecomputeRoutes from './routes/adminIntelligenceRecompute.routes';
import adminSourceHealthRoutes from './routes/adminSourceHealth.routes';
import adminFeedbackQualityRoutes from './routes/adminFeedbackQuality.routes';
import adminCaseRoutes from './routes/adminCase.routes';
import adminWorkQueuesRoutes from './routes/adminWorkQueues.routes';
import adminPaymentOpsRoutes from './routes/adminPaymentOps.routes';
import adminPrivacyRequestsRoutes from './routes/adminPrivacyRequests.routes';
import adminContentGovernanceRoutes from './routes/adminContentGovernance.routes';
import savingsBenefitsAdminRoutes from './routes/savingsBenefitsAdmin.routes';
import adminAccessCertificationRoutes from './routes/adminAccessCertification.routes';
import adminSearchRoutes from './routes/adminSearch.routes';
import personalizationRoutes from './routes/personalization.routes';
import homeOperationsRoutes from './routes/homeOperations.routes';
import homeHabitCoachRoutes from './routes/homeHabitCoach.routes';
import homeRenovationAdvisorRoutes from './homeRenovationAdvisor/homeRenovationAdvisor.routes';
import refinanceRadarRoutes from './refinanceRadar/refinanceRadar.routes';
import gazetteRoutes from './modules/gazette/gazette.routes';
import gazetteInternalRoutes from './modules/gazette/gazetteInternal.routes';
import homeBriefingRoutes from './homeBriefing/homeBriefing.routes';
import materialSpecRoutes from './routes/materialSpec.routes';
import householdRoutes from './routes/household.routes';
import financingRoutes from './routes/financing.routes';
import diyRoutes from './routes/diy.routes';
import permitTrackerRoutes from './routes/permitTracker.routes';
import hoaComplianceRoutes from './routes/hoaCompliance.routes';
import providerCredentialRoutes from './routes/providerCredential.routes';
import inspectionHubRoutes from './routes/inspectionHub.routes';
import projectTrackerRoutes from './routes/projectTracker.routes';
import renovationCaseRoutes from './routes/renovationCase.routes';
import sharedDataRoutes from './routes/sharedData.routes';
import releaseGateRoutes from './routes/releaseGate.routes';
import toolDiscoveryRoutes from './routes/toolDiscovery.routes';
import capabilitySuggestionsRoutes from './routes/capabilitySuggestions.routes';
import mfaRoutes from './routes/mfa.routes';
import { logger, auditLog } from './lib/logger';
import { register } from './lib/metrics';
import { metricsMiddleware } from './middleware/metrics.middleware';
import { requestIdMiddleware } from './middleware/requestId.middleware';
import { APP_CONFIG_KEYS, isEmailVerificationDisabled } from './config/appConfig';
import { validateAskOperationDefinitions } from './services/ask/askOperationRegistry';
import { validateAskAudiencePolicies } from './services/ask/askAudiencePolicy';
import { validateAskDiscoveryTopics } from './services/ask/askDiscoveryTopics';
import { validateAskCompletionOutcomes } from './services/ask/askCapabilityLifecycle';
import { validateAskCapabilityBindings, validateAskExplorerRegistry } from './services/ask/askExplorerRegistry';
import { validateAskDomainCommandRegistry } from './services/ask/askDomainCommandRegistry';
import { validateAskRecordSectionRegistry } from './services/ask/governance/askRecordSectionRegistry';
import { validateAskWorkProviders } from './services/ask/askWork.service';
import { validateAskSavedTypes } from './services/ask/askSaved.service';
import { validateAskSearchProviders } from './services/ask/askSearch.service';
import { validateAskNotificationContinuationRegistry } from './services/ask/governance/askNotificationContinuationRegistry';
import { validateAskMutationImpactRegistry } from './services/ask/governance/askMutationImpactRegistry';
import { validateAskRouteRetirementRegistry } from './services/ask/governance/askRouteRetirementRegistry';
import { validateAskLlmPurposeContracts } from './services/ask/askRemoteFallbackTypedClaims';
import { validateCapabilityHandlerRegistry } from './services/ask/capabilityHandlerRegistry';
import { validateConfirmCapabilityHandlerRegistry } from './services/ask/confirmCapabilityHandlerRegistry';
import './services/ask/askOrchestrator.service';
import { initializeAskRuntime } from './services/ask/askRuntimeBootstrap';
import { validateSkillDefinitions } from './services/skills/skillRegistry';
import { validateSkillContextProviderDefinitions } from './services/skills/context/skillContextProviderRegistry';
import { validateSkillAdapterDefinitions } from './services/skills/adapters/skillAdapterRegistry';
import { detectSkillSemanticConflicts } from './services/skills/skillRouter';
import { validateSkillEvaluationPackages } from './services/skills/skillEvaluationRegistry';
import { validateSkillHandoffDefinitions } from './services/skills/skillHandoff';
import { validateSkillLineageRegistry } from './services/skills/skillLineageRegistry';
import { validateSkillDependencyRegistry } from './services/skills/skillDependencyRegistry';
import { validateDecisionPreferenceRegistry } from './services/decisionPlatform/decisionPreferenceRegistry';
import { validateDecisionContextContracts } from './services/decisionPlatform/decisionContextContracts';
import { validateDecisionDefinitionRegistry } from './services/decisionPlatform/decisionDefinitionRegistry';
import { validateDecisionFamilyAdapterRegistry } from './services/decisionPlatform/decisionFamilyAdapterRegistry';
import { validateDecisionThreadTransitionContract } from './services/decisionPlatform/decisionThreadTransitions';
import { validateHomeIntelligenceGraphEdges } from './services/decisionPlatform/homeIntelligenceGraph';
import { validateIntelligenceRegistries } from './services/intelligence';
import { warnAboutDiyTemplateRevisionState } from './services/diyTemplateRevisionStartupCheck';
import { prewarmFhfaDataset } from './services/appreciationIndex.service';
import { assertDiyCompletionEventTypeAvailable } from './services/diyCompletionStartupCheck';
import { validateEnvelopeRegistry } from './services/intelligenceEnvelope';
import {
  assertAgentDeploymentReadiness,
  validateAgentLlmPurposeContracts,
  validateAgentDefinitionRegistry,
  validateRepairReplaceProfiles,
  validateSpecialistAdmissionRegistry,
} from './services/agents';
import { AGENT_TRIGGER_HANDLER_REGISTRY } from './services/agents/agentRegistryValidation';
import { validateAgentTriggerHandlers } from './services/agents/agentTriggerRegistry';
dotenv.config();

// Load every Ask capability/confirm handler through the explicit manifest and fail here, before the server accepts traffic, if any is missing or duplicated.
initializeAskRuntime();

const askRegistryIssues = [
  ...validateAskOperationDefinitions(),
  ...validateAskAudiencePolicies(),
  ...validateAskCompletionOutcomes(),
  ...validateAskCapabilityBindings(),
  ...validateAskExplorerRegistry(),
  ...validateAskDiscoveryTopics(),
  ...validateAskDomainCommandRegistry(),
  ...validateAskRouteRetirementRegistry(),
  ...validateAskRecordSectionRegistry(),
  ...validateAskWorkProviders(),
  ...validateAskSavedTypes(),
  ...validateAskSearchProviders(),
  ...validateAskNotificationContinuationRegistry(),
  ...validateAskMutationImpactRegistry(),
  ...validateAskLlmPurposeContracts(),
  ...validateCapabilityHandlerRegistry(),
  ...validateConfirmCapabilityHandlerRegistry(),
  ...validateSkillDefinitions(),
  ...validateSkillContextProviderDefinitions(),
  ...validateSkillAdapterDefinitions(),
  ...detectSkillSemanticConflicts(),
  ...validateSkillEvaluationPackages(),
  ...validateSkillHandoffDefinitions(),
  ...validateSkillLineageRegistry(),
  ...validateSkillDependencyRegistry(),
];
if (askRegistryIssues.length) {
  throw new Error(`FATAL: Ask registry validation failed: ${askRegistryIssues.join('; ')}`);
}

// Decision Platform (Ask Intelligence FRD Phase 7A) — same fail-fast
// registry validation pattern as the Ask registries above.
const decisionPlatformRegistryIssues = [
  ...validateDecisionPreferenceRegistry(),
  ...validateDecisionContextContracts(),
  ...validateDecisionDefinitionRegistry(),
  ...validateDecisionFamilyAdapterRegistry(),
  ...validateDecisionThreadTransitionContract(),
  ...validateHomeIntelligenceGraphEdges(),
];
if (decisionPlatformRegistryIssues.length) {
  throw new Error(`FATAL: Decision Platform registry validation failed: ${decisionPlatformRegistryIssues.join('; ')}`);
}

// Home Intelligence Functional Completeness FRD Phase 0 — same fail-fast
// registry validation pattern as the Ask and Decision Platform registries above.
const intelligenceRegistryIssues = [
  ...validateIntelligenceRegistries(),
  ...validateEnvelopeRegistry(),
];
if (intelligenceRegistryIssues.length) {
  throw new Error(`FATAL: Home Intelligence registry validation failed: ${intelligenceRegistryIssues.join('; ')}`);
}

// Agent definitions are immutable code-owned contracts. Runtime/evaluation
// dependencies may remain explicitly PENDING only while a definition is DEV.
const agentRegistryIssues = [
  ...validateAgentDefinitionRegistry(),
  ...validateRepairReplaceProfiles(),
  // Phase 4B: no RepairReplaceProfile or non-DEV AgentDefinition may exist
  // without a recorded, passing admission decision.
  ...validateSpecialistAdmissionRegistry(),
  ...validateAgentTriggerHandlers(AGENT_TRIGGER_HANDLER_REGISTRY),
  ...validateAgentLlmPurposeContracts(),
];
if (agentRegistryIssues.length) {
  throw new Error(`FATAL: Agent registry validation failed: ${agentRegistryIssues.join('; ')}`);
}

const app = express();

// Trust proxy for Cloudflare Tunnel
app.set('trust proxy', 1);
const rawPort = process.env.PORT || '8080';
const PORT = /^\d+$/.test(rawPort) ? parseInt(rawPort, 10) : 8080;


// =============================================================================
// MIDDLEWARE
// =============================================================================

// Attach a unique request ID to each request for tracing logs
app.use(requestIdMiddleware);

// Helmet with full defaults (CSP enabled) for all API routes.
// Swagger UI requires unsafe-inline scripts, so CSP is disabled only on /api/docs.
app.use(helmet());
app.use('/api/docs', helmet({ contentSecurityPolicy: false }));
// CORS: origins are driven by the ALLOWED_ORIGINS env var (comma-separated).
// In production the variable is required; in development it falls back to
// localhost so the dev server works without any configuration.
const rawOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const isProduction = process.env.NODE_ENV === 'production';
if (isProduction && rawOrigins.length === 0) {
  throw new Error('FATAL: ALLOWED_ORIGINS must be set in production (comma-separated list of allowed frontend origins)');
}
const allowedOrigins = rawOrigins.length > 0 ? rawOrigins : ['http://localhost:3000'];

app.use(cors({
  origin: (origin, callback) => {
    // Allow same-origin requests (origin is undefined for server-to-server calls)
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      auditLog('CORS_BLOCKED', null, { origin });
      callback(new Error('Not allowed by CORS policy'));
    }
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// cookie-parser must run before csrfProtection so req.cookies is populated.
app.use(cookieParser());

// CSP violation reports — mounted BEFORE csrfProtection because browsers send
// these as automated POSTs without an Authorization or x-csrf-token header.
// A dedicated body-parser accepts the browser's application/csp-report MIME type.
app.use(
  '/api',
  express.json({
    type: ['application/csp-report', 'application/reports+json'],
    limit: '4kb',
  }),
  cspReportRoutes
);

// CSRF protection — guards mutating requests that arrive via cookie-based auth.
// Requests using Authorization: Bearer <token> are skipped (see csrf.middleware.ts).
app.use('/api', csrfProtection);

// Record HTTP request count and duration for all routes.
// This must run before the global limiter so rejected requests are observable.
app.use(metricsMiddleware);

// Apply global API rate limiting at the app boundary so all /api/* routes
// are covered, including any that do not self-apply a per-route limiter.
app.use('/api', apiRateLimiter);

if (process.env.NODE_ENV === 'development') {
  app.use((req: Request, res: Response, next: NextFunction) => {
    logger.info(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
  });
}

// =============================================================================
// SWAGGER/OPENAPI DOCUMENTATION
// =============================================================================

const SWAGGER_USER = process.env.SWAGGER_USER || 'admin';
const SWAGGER_PASSWORD = process.env.SWAGGER_PASSWORD;

// In production the password is mandatory — fail fast at startup rather than
// silently exposing the full API spec to the public internet.
if (process.env.NODE_ENV === 'production' && !SWAGGER_PASSWORD) {
  throw new Error('SWAGGER_PASSWORD environment variable must be set in production');
}

// Gate BOTH the Swagger UI (/api/docs) AND the raw JSON spec
// (/api/docs/swagger.json) behind Basic Auth.
// Express prefix-matching means app.use('/api/docs', ...) intercepts every
// request whose path starts with /api/docs — including /api/docs/swagger.json.
if (SWAGGER_PASSWORD) {
  app.use('/api/docs', basicAuth({
    users: { [SWAGGER_USER]: SWAGGER_PASSWORD },
    challenge: true,
    realm: 'Contract to Cozy API Documentation',
  }));
}

// OpenAPI JSON spec endpoint — registered AFTER the auth gate above
app.get('/api/docs/swagger.json', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(swaggerSpec);
});

// Swagger UI — single mount, no duplication
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(null, {
  swaggerOptions: {
    url: '/api/docs/swagger.json',
    persistAuthorization: true,
  },
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Contract to Cozy API Documentation',
}));

// =============================================================================
// HEALTH CHECK ROUTES
// =============================================================================

/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Health check endpoint
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service is healthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: healthy
 *                 service:
 *                   type: string
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 *                 environment:
 *                   type: string
 *                 build:
 *                   type: object
 *                   description: Bounded deployment identity and Ask homeowner-interface contract version.
 */
app.get('/api/health', (req: Request, res: Response) => {
  res.status(200).json({
    status: 'healthy',
    service: 'backend',
    timestamp: new Date().toISOString(),
    build: resolveServiceBuildIdentity(),
  });
});

/**
 * @swagger
 * /api/ready:
 *   get:
 *     summary: Readiness check endpoint
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service is ready
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                 service:
 *                   type: string
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 *                 build:
 *                   type: object
 *                   description: Bounded deployment identity and Ask homeowner-interface contract version.
 */
app.get('/api/ready', (req: Request, res: Response) => {
  res.status(200).json({
    status: 'ready',
    service: 'backend',
    timestamp: new Date().toISOString(),
    build: resolveServiceBuildIdentity(),
  });
});

// Internal-only guard for the deep health endpoint.
// Allows requests from loopback (127.0.0.0/8), RFC-1918 private ranges,
// and the IPv6 loopback. Kubernetes liveness/readiness probes run from
// within the pod or cluster network — both are covered by this allowlist.
const INTERNAL_CIDR_RE =
  /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|^$)/;

function requireInternalNetwork(req: Request, res: Response, next: NextFunction): void {
  const ip = (req.ip ?? '').replace(/^::ffff:/, ''); // normalise IPv4-mapped IPv6
  if (!INTERNAL_CIDR_RE.test(ip)) {
    res.status(403).json({ success: false, error: { message: 'Forbidden', code: 'FORBIDDEN' } });
    return;
  }
  next();
}

app.get('/api/health/deep', requireInternalNetwork, async (req: Request, res: Response) => {
  const deepHealth = await runDeepHealthChecks({
    checkDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    redisConfigured: Boolean(process.env.REDIS_HOST),
    pingRedis: () => redis.ping(),
    redisTimeoutMs: Number(process.env.HEALTH_REDIS_TIMEOUT_MS || 1500),
  });

  res.status(deepHealth.httpStatus).json({
    status: deepHealth.status,
    service: 'backend',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development',
    checks: deepHealth.checks,
  });
});

// =============================================================================
// PROMETHEUS METRICS
// =============================================================================

// Exposed on the same port as the API so the existing PodMonitor scraping
// port 8080 at /metrics works without any changes.
// The route is intentionally NOT behind apiRateLimiter — Prometheus scrapes
// every 15 s and should never be throttled.
// Auth: requires Bearer token matching METRICS_BEARER_TOKEN env var.
const METRICS_TOKEN = process.env.METRICS_BEARER_TOKEN;
if (process.env.NODE_ENV === 'production' && !METRICS_TOKEN) {
  throw new Error('METRICS_BEARER_TOKEN environment variable must be set in production');
}

app.get('/metrics', async (req: Request, res: Response) => {
  // Always require the token — return 503 if not configured so the endpoint
  // is never silently open in dev/staging environments.
  if (!METRICS_TOKEN) {
    res.status(503).json({ error: 'Metrics endpoint not configured' });
    return;
  }
  const authHeader = req.headers.authorization;
  if (authHeader !== `Bearer ${METRICS_TOKEN}`) {
    res.status(401).set('WWW-Authenticate', 'Bearer realm="metrics"').end();
    return;
  }
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// =============================================================================
// ROOT ENDPOINT
// =============================================================================

/**
 * @swagger
 * /:
 *   get:
 *     summary: API root endpoint
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: API information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 service:
 *                   type: string
 *                 version:
 *                   type: string
 *                 status:
 *                   type: string
 *                 documentation:
 *                   type: string
 *                 endpoints:
 *                   type: object
 */
app.get('/', (req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// =============================================================================
// API ROUTES
// =============================================================================

// CSRF token endpoint — returns a fresh token and sets the csrf cookie.
// Frontend calls GET /api/csrf-token once on load; passes the returned token
// as x-csrf-token on all subsequent mutating (non-Bearer) requests.
app.get('/api/csrf-token', getCsrfToken);

app.use('/api/auth/mobile', mobileAuthRoutes);
if (process.env.MOBILE_RETRY_ACTIVE_VERSION) {
  setInterval(() => {
    purgeExpiredRetries().catch(() => logger.warn('Mobile retry cleanup failed'));
  }, 60_000).unref();
}
app.use('/api/auth', authRoutes);
// Keep the router-wide MFA limiter scoped to MFA endpoints. Mounting this
// router at /api would apply its 20-per-15-minute auth limiter to every API
// request before Express continued to the remaining feature routers.
app.use('/api/auth/mfa', mfaRoutes);
app.use('/api/providers', providerRoutes);
app.use('/api/bookings', bookingRoutes);
// Keep vault public and mount before any generic '/api' routers that apply auth middleware.
app.use('/api/vault', vaultRoutes);
// Mount dedicated environment endpoints before generic '/api' feature routers.
// Some of those routers install router-wide authorization middleware, so a
// dedicated route must get the first opportunity to handle this URL.
app.use('/api/weather', weatherRoutes);
app.use('/api/environment', environmentReportRoutes);
// Keep Knowledge Hub public and mount before generic '/api' routers with internal auth middleware.
app.use('/api', knowledgeHubRoutes);
app.use('/api', homeReportExportRoutes);
app.use('/api/properties', propertyRoutes);
app.use('/api/mobile', mobileRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/users', userRoutes);
app.use('/api/checklist', checklistRoutes);
app.use('/api/service-categories', serviceCategoryRoutes);
app.use('/api/maintenance-templates', maintenanceRoutes);
app.use('/api/home-management', homeownerManagementRoutes);
app.use('/api/risk', riskRoutes);

// Community routes (NEW)
app.use(communityRoutes(prisma));

// Other feature routes
app.use('/api', askRoutes);
app.use('/api/emergency', emergencyRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api', homeRecordsRoutes);
app.use('/api', propertySaleCaseRoutes);
app.use('/api/oracle', oracleRoutes);
app.use('/api/budget', budgetRoutes);
app.use('/api/climate', climateRoutes);
app.use('/api/modifications', modificationRoutes);
app.use('/api/appreciation', appreciationRoutes);
app.use('/api/energy', energyRoutes);
app.use('/api/visual-inspector', visualInspectorRoutes);
app.use('/api/tax-appeal', taxAppealRoutes);
app.use('/api/moving-concierge', movingConciergeRoutes);
app.use('/api/seller-prep', sellerPrepRoutes);
app.use('/api', feedbackRoutes);
app.use('/api/local-updates', localUpdatesRoutes);
app.use('/api', homeActionsRoutes);
app.use('/api', agentSpecialistRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api', seasonalChecklistRoutes);
app.use('/api/home-buyer-tasks', homeBuyerTaskRoutes);
app.use('/api/new-home-setup', newHomeSetupRoutes);
app.use('/api/maintenance-tasks', propertyMaintenanceTaskRoutes);
app.use('/api', inventoryRoutes);
app.use('/api', insuranceQuoteRouter);
app.use('/api', claimsRoutes);
app.use('/api', incidentsRouter);
app.use('/api', recallsRoutes);
app.use('/api', roomInsightsRoutes);
app.use('/api', roomPlantAdvisorRoutes);
app.use('/api', homeEventsRoutes);
app.use('/api', propertyTaxRoutes);
app.use('/api', insuranceCostTrendRoutes);
app.use('/api', sellHoldRentRoutes);
app.use('/api', toolOverrideRoutes);
app.use('/api', sharedDataRoutes);
app.use('/api', breakEvenRoutes);
app.use('/api', propertyOnboardingRoutes);
app.use('/api', coverageAnalysisRoutes);
app.use('/api', insuranceMarketContextRoutes);
app.use('/api', riskPremiumOptimizerRoutes);
app.use('/api', doNothingSimulatorRoutes);
app.use('/api', propertyScoreSnapshotRoutes);
app.use('/api', dailyHomePulseRoutes);
app.use('/api', homeScoreReportRoutes);
app.use('/api', homeScoreShareRoutes);
app.use('/api', propertyBriefRoutes);
app.use('/api', neighbourhoodTrustRoutes);
app.use('/api', homeSavingsRoutes);
app.use('/api', ownershipCostsRoutes);
app.use('/api', ownershipCostOperationsRoutes);
app.use('/api', homeCapitalTimelineRoutes);
app.use('/api', homeReserveFundRoutes);
app.use('/api', negotiationShieldRoutes);
app.use('/api', homeEventRadarRoutes);
app.use('/api', homeEventRadarAdminRoutes);
app.use('/api', homeRiskReplayRoutes);
app.use('/api', guidanceRoutes);
app.use('/api', servicePriceRadarRoutes);
app.use('/api', priceFinalizationRoutes);
app.use('/api', quoteComparisonRoutes);
app.use('/api', homeStatusBoardRoutes);
app.use('/api', inventoryVerificationRoutes);
app.use('/api', maintenancePredictionRoutes);
app.use('/api', narrativeRoutes);
app.use('/api', knowledgeHubAdminRoutes);
app.use('/api', homeDigitalWillRoutes);
app.use('/api', hiddenAssetsRoutes);
app.use('/api', hiddenAssetSensitiveFactsRoutes);
app.use('/api', savingsBenefitsUnifiedRoutes);
app.use('/api', homeDigitalTwinRoutes);
app.use('/api', neighborhoodIntelligenceRoutes);
app.use('/api', propertyIntelligenceRoutes);
app.use('/api', propertyChangeRoutes);
app.use('/api', adminAnalyticsRoutes);
app.use('/api', navigationAnalyticsRoutes);
app.use('/api', adminWorkerJobsRoutes);
app.use('/api', adminSharedDataRoutes);
app.use('/api', adminPersonalizationRoutes);
app.use('/api', adminHomeActionProactiveDeliveryRoutes);
app.use('/api', adminCalibrationReleaseRoutes);
app.use('/api', adminCapabilityRoutes);
app.use('/api', adminUserSupportRoutes);
app.use('/api', adminAuditExplorerRoutes);
app.use('/api', adminReviewModerationRoutes);
app.use('/api', adminProviderOpsRoutes);
app.use('/api', adminBookingOpsRoutes);
app.use('/api', adminHomeOperationsRoutes);
app.use('/api', adminIntelligenceRecomputeRoutes);
app.use('/api', adminSourceHealthRoutes);
app.use('/api', adminEnvelopeCoverageRoutes);
app.use('/api', adminFeedbackQualityRoutes);
app.use('/api', adminCaseRoutes);
app.use('/api', adminWorkQueuesRoutes);
app.use('/api', adminPaymentOpsRoutes);
app.use('/api', adminPrivacyRequestsRoutes);
app.use('/api', adminContentGovernanceRoutes);
app.use('/api', savingsBenefitsAdminRoutes);
app.use('/api', adminAccessCertificationRoutes);
app.use('/api', adminSearchRoutes);
app.use('/api', personalizationRoutes);
app.use('/api', homeOperationsRoutes);
app.use('/api', homeHabitCoachRoutes);
app.use('/api', homeRenovationAdvisorRoutes);
app.use('/api', refinanceRadarRoutes);
app.use('/api', materialSpecRoutes);
app.use('/api', householdRoutes);
app.use('/api', financingRoutes);
app.use('/api', diyRoutes);
app.use('/api', permitTrackerRoutes);
app.use('/api', hoaComplianceRoutes);
app.use('/api', providerCredentialRoutes);
app.use('/api', inspectionHubRoutes);
app.use('/api', projectTrackerRoutes);
app.use('/api', renovationCaseRoutes);
app.use('/api', gazetteRoutes);
app.use('/api', gazetteInternalRoutes);
app.use('/api', homeBriefingRoutes);
app.use('/api', toolDiscoveryRoutes);
app.use('/api', capabilitySuggestionsRoutes);
app.use('/api/admin/release-gates', authenticate, requireMfa, requireRole(UserRole.ADMIN), requireCapability('RELEASE_GATE_VIEW'), releaseGateRoutes);

// 404 handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: 'Not Found',
    message: `Route ${req.method} ${req.path} not found`,
  });
});

// =============================================================================
// ERROR HANDLER (MUST BE LAST)
// =============================================================================

// Sentry error handler must come BEFORE the custom errorHandler so it can
// capture unhandled exceptions before they are swallowed and formatted.
Sentry.setupExpressErrorHandler(app);

app.use(errorHandler);

// =============================================================================
// START SERVER
// =============================================================================

async function startServer(): Promise<void> {
  const readinessIssues = await assertAgentDeploymentReadiness();
  if (readinessIssues.length) {
    throw new Error(`FATAL: Agent deployment readiness failed: ${readinessIssues.join('; ')}`);
  }

  // Fatal, not a warning: DIY completion writes an outbox event type that must exist in the database enum (docs/architecture/ASK_COZY_DIY_COMPLETION_OUTBOX_PLAN.md section 4).
  await assertDiyCompletionEventTypeAvailable();

  app.listen(PORT, () => {
  logger.info(`🚀 Server running on port ${PORT}`);
  logger.info(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
  logger.info(`🔗 API URL: http://localhost:${PORT}`);
  logger.info(`✅ Health check: http://localhost:${PORT}/api/health`);
  logger.info(`📚 API Docs: http://localhost:${PORT}/api/docs`);
  // Warn (never block) if the DIY template revision backfill has not been run; see docs/operations/DIY_TEMPLATE_REVISIONS_ROLLOUT.md.
  void warnAboutDiyTemplateRevisionState();
  // The national home-price data is large; load it now so Break-Even never waits for it.
  prewarmFhfaDataset((error) => logger.warn({ err: error }, 'FHFA home-price pre-warm failed; Break-Even will use its bounded first-load fallback'));
  if (isEmailVerificationDisabled()) {
    logger.warn(
      { configKey: APP_CONFIG_KEYS.disableEmailVerification },
      'PILOT MODE: email verification is disabled; new and successfully authenticated pending accounts are auto-verified'
    );
  }
  logger.info(`\n📋 Available routes:`);
  logger.info(`   - POST /api/auth/register`);
  logger.info(`   - POST /api/auth/login`);
  logger.info(`   - GET  /api/auth/me`);
  logger.info(`   - POST /api/auth/logout`);
  logger.info(`   - GET  /api/providers/search`);
  logger.info(`   - GET  /api/bookings`);
  logger.info(`   - GET  /api/properties`);
  logger.info(`   - GET  /api/users/profile`);
  logger.info(`   - PUT  /api/users/profile`);
  logger.info(`   - GET  /api/checklist`);
  logger.info(`   - PUT  /api/checklist/items/:itemId`);
  logger.info(`   - GET  /api/service-categories`);
  logger.info(`   - GET  /api/service-categories/all`);
  logger.info(`   - GET  /api/risk/property/:propertyId/report`);
  logger.info(`   - POST /api/risk/calculate/:propertyId`);
  logger.info(`   - GET  /api/community/alerts`);
  logger.info(`   - GET  /api/community/trash`);
  logger.info(`   - GET  /api/v1/community/events`);
  logger.info(`   - GET  /api/inventory`);
  logger.info(`   - GET  /api/room-insights`);
  logger.info(`   - GET  /api/knowledge/articles`);
  logger.info(`   - PATCH  /api/room-insights/rooms/:roomId/profile`);
  logger.info(`   - GET  /api/room-insights/rooms/:roomId/checklist-items`);
  logger.info(`   - POST /api/room-insights/rooms/:roomId/checklist-items`);
  logger.info(`   - PATCH /api/room-insights/rooms/:roomId/checklist-items/:itemId`);
  logger.info(`   - DELETE /api/room-insights/rooms/:roomId/checklist-items/:itemId`);
  logger.info(`   - GET  /api/room-insights/rooms/:roomId/timeline`);
  logger.info(`   - GET  /api/home-events`);
  });
}

void startServer().catch((error) => {
  logger.fatal({ err: error }, 'Backend startup failed before accepting traffic');
  process.exitCode = 1;
});

export default app;
