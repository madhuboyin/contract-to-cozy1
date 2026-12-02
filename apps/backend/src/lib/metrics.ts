import { Registry, collectDefaultMetrics, Counter, Gauge, Histogram } from 'prom-client';

export const register = new Registry();

// Collect Node.js default metrics (event loop lag, heap, GC, etc.)
collectDefaultMetrics({ register });

// ─── HTTP metrics ────────────────────────────────────────────────────────────

export const httpRequestsTotal = new Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code'] as const,
  registers: [register],
});

export const httpRequestDurationSeconds = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

export const apiRateLimitRejectionsTotal = new Counter({
  name: 'api_rate_limit_rejections_total',
  help: 'General API requests rejected by identity scope',
  labelNames: ['identity_scope'] as const,
  registers: [register],
});

// ─── Property enrichment queue metrics ─────────────────────────────────────
// Outcome is a bounded lifecycle value. Property IDs, addresses, and job IDs
// belong in structured logs and must never become Prometheus labels.

export const propertyEnrichmentEnqueuesTotal = new Counter({
  name: 'property_enrichment_enqueues_total',
  help: 'Post-commit Property enrichment enqueue attempts by bounded outcome',
  labelNames: ['outcome'] as const,
  registers: [register],
});

// ─── Ask / AI Home Concierge metrics ───────────────────────────────────────
// Labels are bounded registry values. Never attach raw prompts, user IDs,
// property IDs, session IDs, execution IDs, or captured values.

export const askExecutionsTotal = new Counter({
  name: 'ask_executions_total',
  help: 'Ask executions by registered operation, terminal status, and generation mode',
  labelNames: ['operation', 'status', 'generation_mode'] as const,
  registers: [register],
});

/** BICC-OPS-002: one bounded quality-dashboard stratum per terminal Ask answer. */
export const askOperationalOutcomesTotal = new Counter({
  name: 'ask_operational_outcomes_total',
  help: 'Terminal Ask outcomes by bounded execution or grounding stratum and status',
  labelNames: ['outcome', 'status'] as const,
  registers: [register],
});

export const askExecutionDurationSeconds = new Histogram({
  name: 'ask_execution_duration_seconds',
  help: 'Ask execution duration by registered operation and generation mode',
  labelNames: ['operation', 'generation_mode'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30],
  registers: [register],
});

// UX-01 (consolidated plan Phase 0): where one Ask turn's time goes, so latency work is guided by measurement. `stage` is a fixed set,
// `operation` comes from the registry; no homeowner text or extracted value is ever a label. DURABLE_BASE_RESULT is the time from
// execution start until the validated base result is persisted, as distinct from the whole API turn (TURN_TOTAL).
// Findings Implementation Plan Phase 3 added REQUEST_SETUP, PROPERTY_SUMMARY_READ, REQUEST_TOTAL and FAILED_REQUEST_TOTAL. Each stage's exact start and end,
// and whether it is additive, nested, concurrent or cumulative, is defined in services/ask/askTurnStageContract.ts and locked by a test.
export const ASK_TURN_STAGES = ['REQUEST_SETUP', 'ROUTE_AND_EXECUTE', 'ACTIONS_FINALIZE', 'SUGGESTION_FINALIZE', 'TRUST_VALIDATION', 'PERSIST_BASE', 'DURABLE_BASE_RESULT', 'POST_PERSIST_EVENTS', 'PROPERTY_SUMMARY', 'PROPERTY_SUMMARY_READ', 'INLINE_EXTRACTION', 'TURN_TOTAL', 'REQUEST_TOTAL', 'FAILED_REQUEST_TOTAL'] as const;
export type AskTurnStage = typeof ASK_TURN_STAGES[number];
/** BICC-TRN-007: whole-request latency by class (deterministic read, model-planned read, composed read, attachment analysis, consequential confirmation). */
export const askTurnLatencyByClassSeconds = new Histogram({
  name: 'ask_turn_latency_by_class_seconds',
  help: 'Ask request duration by latency class',
  labelNames: ['latency_class'] as const,
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30, 60],
  registers: [register],
});

/** BICC-TRN-005/006: requests refused for capacity, by workload class and which limit was reached. */
export const askWorkloadRefusalsTotal = new Counter({
  name: 'ask_workload_refusals_total',
  help: 'Ask requests refused because a per-identity or per-scope concurrency limit was reached',
  labelNames: ['workload_class', 'reason'] as const,
  registers: [register],
});

export const askTurnStageDurationSeconds = new Histogram({
  name: 'ask_turn_stage_duration_seconds',
  help: 'Ask turn duration by bounded stage and registered operation',
  labelNames: ['stage', 'operation'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  registers: [register],
});

export const askSkillExecutionsTotal = new Counter({
  name: 'ask_skill_executions_total',
  help: 'Skill-backed Ask operation invocations by immutable Skill version, operation, and result status',
  labelNames: ['skill', 'skill_version', 'operation', 'status'] as const,
  registers: [register],
});

export const askSkillExecutionDurationSeconds = new Histogram({
  name: 'ask_skill_execution_duration_seconds',
  help: 'Skill-backed Ask operation duration by immutable Skill version and operation',
  labelNames: ['skill', 'skill_version', 'operation'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30],
  registers: [register],
});

export const skillConsumerInvocationsTotal = new Counter({
  name: 'skill_consumer_invocations_total',
  help: 'Governed Skill operation invocations by registered consumer and bounded result status',
  labelNames: ['consumer', 'skill', 'skill_version', 'operation', 'status'] as const,
  registers: [register],
});

export const skillConsumerInvocationDurationSeconds = new Histogram({
  name: 'skill_consumer_invocation_duration_seconds',
  help: 'Governed Skill operation duration by registered consumer and immutable Skill identity',
  labelNames: ['consumer', 'skill', 'skill_version', 'operation'] as const,
  buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30],
  registers: [register],
});

export const askSkillRoutingDecisionsTotal = new Counter({
  name: 'ask_skill_routing_decisions_total',
  help: 'Hierarchical Skill routing decisions by bounded outcome and routing path',
  labelNames: ['outcome', 'path'] as const,
  registers: [register],
});

export const askSkillRoutingDurationSeconds = new Histogram({
  name: 'ask_skill_routing_duration_seconds',
  help: 'Deterministic hierarchical Skill routing duration by bounded outcome and path',
  labelNames: ['outcome', 'path'] as const,
  buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [register],
});

export const askSkillHandoffsTotal = new Counter({
  name: 'ask_skill_handoffs_total',
  help: 'Governed Skill handoffs by bounded registered source, target, and outcome (SUGGESTED, OPENED, COMPLETED, MISROUTED)',
  labelNames: ['source_skill', 'target_skill', 'outcome'] as const,
  registers: [register],
});

export const askSuggestedActionsPipelineDurationSeconds = new Histogram({
  name: 'ask_suggested_actions_pipeline_duration_seconds',
  help: 'Shared Suggested Next Action finalizer duration (candidates through persisted ledger) by bounded mode',
  labelNames: ['mode'] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  registers: [register],
});

export const askSuggestedActionsCandidatesTotal = new Counter({
  name: 'ask_suggested_actions_candidates_total',
  help: 'Suggested Next Action candidates by pipeline stage (nominated, invalid, eligible, rejected, selected, dropped) and bounded mode',
  labelNames: ['stage', 'mode'] as const,
  registers: [register],
});

export const askSuggestedActionsProducerFailuresTotal = new Counter({
  name: 'ask_suggested_actions_producer_failures_total',
  help: 'Suggested Next Action producers dropped at runtime by registered producer id and bounded reason (ERROR, BUDGET)',
  labelNames: ['producer', 'reason'] as const,
  registers: [register],
});

export const askSuggestedActionsExactFourTotal = new Counter({
  name: 'ask_suggested_actions_exact_four_total',
  help: 'Exact-four Suggested Next Action outcomes, exactly one increment per execution, by bounded result (FULL, DEGRADED, EXEMPT)',
  labelNames: ['result'] as const,
  registers: [register],
});

export const askSuggestedActionsExactFourReasonsTotal = new Counter({
  name: 'ask_suggested_actions_exact_four_reasons_total',
  help: 'Exact-four reason codes by bounded result; one execution can add several, so never sum this as an answer count; never homeowner text or ids',
  labelNames: ['result', 'reason'] as const,
  registers: [register],
});

export const askSuggestedActionsHubReofferSuppressedTotal = new Counter({
  name: 'ask_suggested_actions_hub_reoffer_suppressed_total',
  help: 'Recurring-hub candidates held back by the 24-hour re-offer window, by hub (a bounded, reviewed operation:outcome allowlist); never homeowner text or ids',
  labelNames: ['hub'] as const,
  registers: [register],
});

export const askSuggestedActionsLifecycleMissingRowTotal = new Counter({
  name: 'ask_suggested_actions_lifecycle_missing_row_total',
  help: 'Lifecycle selection or completion updates that matched no row (a failed offer write or a wrong lifecycle identity) by bounded event (SELECTED, COMPLETED)',
  labelNames: ['event'] as const,
  registers: [register],
});

export const askSkillContextProviderTotal = new Counter({
  name: 'ask_skill_context_provider_total',
  help: 'Skill context provider invocations by immutable provider version and bounded result status',
  labelNames: ['provider', 'provider_version', 'status'] as const,
  registers: [register],
});

export const askSkillContextProviderDurationSeconds = new Histogram({
  name: 'ask_skill_context_provider_duration_seconds',
  help: 'Skill context provider duration by immutable provider version',
  labelNames: ['provider', 'provider_version'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

export const askSkillContextCompositionDurationSeconds = new Histogram({
  name: 'ask_skill_context_composition_duration_seconds',
  help: 'Bounded Skill context composition duration, including declared provider waits',
  labelNames: ['skill', 'operation', 'status'] as const,
  buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

export const askSkillContextPayloadBytes = new Histogram({
  name: 'ask_skill_context_payload_bytes',
  help: 'Serialized bytes retained by bounded Skill context composition',
  labelNames: ['skill', 'operation', 'status'] as const,
  buckets: [0, 256, 1024, 4096, 16_384, 65_536, 131_072, 256_000],
  registers: [register],
});

export const askSkillContextProviderFanout = new Histogram({
  name: 'ask_skill_context_provider_fanout',
  help: 'Distinct declared context providers invoked per Skill operation',
  labelNames: ['skill', 'operation', 'status'] as const,
  buckets: [0, 1, 2, 3, 5, 10],
  registers: [register],
});

export const askSkillAdapterExecutionsTotal = new Counter({
  name: 'ask_skill_adapter_executions_total',
  help: 'Registered Skill adapter executions by immutable adapter version, operation, and result status',
  labelNames: ['adapter', 'adapter_version', 'operation', 'status'] as const,
  registers: [register],
});

export const askSkillAdapterExecutionDurationSeconds = new Histogram({
  name: 'ask_skill_adapter_execution_duration_seconds',
  help: 'Registered Skill adapter execution duration by immutable adapter version and operation',
  labelNames: ['adapter', 'adapter_version', 'operation'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30],
  registers: [register],
});

export const askSkillAdapterResolutionDurationSeconds = new Histogram({
  name: 'ask_skill_adapter_resolution_duration_seconds',
  help: 'Registered in-process Skill adapter lookup and policy resolution overhead',
  labelNames: ['skill', 'operation', 'status'] as const,
  buckets: [0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05],
  registers: [register],
});

export const askSkillCanonicalOperationDurationSeconds = new Histogram({
  name: 'ask_skill_canonical_operation_duration_seconds',
  help: 'Canonical domain operation duration reached through a registered Skill adapter',
  labelNames: ['skill', 'operation', 'status'] as const,
  buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30],
  registers: [register],
});

export const askSkillPresentationDurationSeconds = new Histogram({
  name: 'ask_skill_presentation_duration_seconds',
  help: 'Skill result-block policy and presentation validation duration',
  labelNames: ['skill', 'operation', 'status'] as const,
  buckets: [0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1],
  registers: [register],
});

export const askModelDurationSeconds = new Histogram({
  name: 'ask_model_duration_seconds',
  help: 'Optional Ask model duration by bounded stage and outcome',
  labelNames: ['stage', 'outcome'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30],
  registers: [register],
});

export const askRemoteGenerationTotal = new Counter({
  name: 'ask_remote_generation_total',
  help: 'Remote Ask generation attempts by bounded outcome',
  labelNames: ['outcome'] as const,
  registers: [register],
});

export const askRemoteGenerationCharactersTotal = new Counter({
  name: 'ask_remote_generation_characters_total',
  help: 'Remote Ask generation character volume as a provider-neutral cost proxy',
  labelNames: ['direction'] as const,
  registers: [register],
});

export const askRoutingDecisionsTotal = new Counter({
  name: 'ask_routing_decisions_total',
  help: 'Ask routing decisions by bounded cascade stage and outcome',
  labelNames: ['stage', 'outcome'] as const,
  registers: [register],
});

/** BICC-UND-003: retrieval latency by the bounded implementation path, independent of retrieval technology. */
export const askRetrievalDurationSeconds = new Histogram({
  name: 'ask_retrieval_duration_seconds',
  help: 'Local Ask candidate retrieval latency by bounded retrieval path',
  labelNames: ['path'] as const,
  buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25],
  registers: [register],
});

/** FR-UND-12 / FR-REC-2: every non-answer outcome under its own code (never folded into another), so reports can separate them. */
export const askRecoveryOutcomeTotal = new Counter({
  name: 'ask_recovery_outcome_total', help: 'Ask non-answer outcomes by recovery code (OUT_OF_DOMAIN, MODEL_NONE_FITS, MISSING_RECORD_DATA, ...).', labelNames: ['code'] as const, registers: [register],
});

/**
 * Cross-domain semantic FRD §15 / §19 #21 / FR-EVAL-3 #32: understanding-coverage defects by bounded area, so a per-domain
 * IN_DOMAIN_NOT_UNDERSTOOD rate can be reported (divide by that area's turns). Labels are fixed vocabularies only: never message
 * text, spans or record ids (FR-SEC-5).
 */
export const askUnderstandingCoverageGapTotal = new Counter({
  name: 'ask_understanding_coverage_gap_total',
  help: 'Ask turns that ended in an understanding-coverage gap, by kind (IN_DOMAIN_NOT_UNDERSTOOD) and verified subject area',
  labelNames: ['kind', 'area'] as const,
  registers: [register],
});

export const askUnansweredRecoveryTotal = new Counter({
  name: 'ask_unanswered_recovery_total',
  help: 'Messages the generic fallback could not answer: a "Did you mean" was offered, or no candidate cleared the floor',
  labelNames: ['outcome'] as const,
  registers: [register],
});

// Composition FRD §13: the before/after evaluation and the Phase 7 decision read these. Bounded labels only (no message text, no entity ids).
export const askCompositionTotal = new Counter({
  name: 'ask_composition_total',
  help: 'Composition decisions and lifecycle outcomes: composed, declined (by reason), failed, recovered, refreshed',
  labelNames: ['outcome'] as const,
  registers: [register],
});
export const askCompositionResultTotal = new Counter({
  name: 'ask_composition_result_total',
  help: 'Stored composite results by status and coverage',
  labelNames: ['status', 'coverage'] as const,
  registers: [register],
});
export const askCompositionValidatorFailuresTotal = new Counter({
  name: 'ask_composition_validator_failures_total',
  help: 'Composites that failed the composite validator and were stored without a combined summary',
  registers: [register],
});
export const askCompositionContradictionsTotal = new Counter({
  name: 'ask_composition_contradictions_total',
  help: 'Composites whose components disagreed on one quantity',
  registers: [register],
});

export const askWarrantyReconciliationCasesTotal = new Counter({
  name: 'ask_warranty_reconciliation_cases_total',
  help: 'Transitional warranty-link cases recorded for reconciliation',
  labelNames: ['reason'] as const,
  registers: [register],
});
export const askCompositionUnansweredTotal = new Counter({
  name: 'ask_composition_unanswered_total',
  help: 'Components a composite could not answer, by bounded reason code',
  labelNames: ['reason'] as const,
  registers: [register],
});
export const askCompositionTimeoutsTotal = new Counter({
  name: 'ask_composition_timeouts_total',
  help: 'Components that ended retryable-failed after the one automatic retry (or with no retry allowed)',
  registers: [register],
});
export const askCompositionDurationSeconds = new Histogram({
  name: 'ask_composition_duration_seconds',
  help: 'Wall time of a composed turn from parent start to stored composite',
  buckets: [0.5, 1, 2, 5, 10, 20, 40],
  registers: [register],
});

export const askAnswerTrustTotal = new Counter({
  name: 'ask_answer_trust_total',
  help: 'Final Ask answer trust outcomes by bounded operation, source state, and repair disposition',
  labelNames: ['operation', 'outcome', 'source', 'repaired'] as const,
  registers: [register],
});

// An Ask answer kept a typed action on a list-type block that is not in its operation's action allowlist (that carve-out predates the allowlist, and
// the validator does not remove such an action). The counter is how an owner can see whether anything depends on it before the carve-out is closed.
export const askAnswerTrustUnlistedActionTotal = new Counter({
  name: 'ask_answer_trust_unlisted_action_total',
  help: 'Ask answers that retained a typed action on a list-type block that is not in the operation action allowlist, by bounded operation',
  labelNames: ['operation'] as const,
  registers: [register],
});

export const askSemanticAnswerValidationTotal = new Counter({
  name: 'ask_semantic_answer_validation_total',
  help: 'Bounded semantic answer relevance outcomes by registered operation',
  labelNames: ['operation', 'outcome'] as const,
  registers: [register],
});

export const askSemanticAnswerValidationDurationSeconds = new Histogram({
  name: 'ask_semantic_answer_validation_duration_seconds',
  help: 'Local semantic answer relevance validation latency',
  labelNames: ['operation', 'outcome'] as const,
  buckets: [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1],
  registers: [register],
});

export const askCorrectionsTotal = new Counter({
  name: 'ask_corrections_total',
  help: 'Ask conversational correction requests by bounded kind and outcome',
  labelNames: ['kind', 'outcome'] as const,
  registers: [register],
});

export const askFeedbackTotal = new Counter({
  name: 'ask_feedback_total',
  help: 'Ask execution feedback by rating',
  labelNames: ['rating'] as const,
  registers: [register],
});

export const askRetentionDeletionsTotal = new Counter({
  name: 'ask_retention_deletions_total',
  help: 'Ask sessions deleted by retention or homeowner request',
  labelNames: ['reason'] as const,
  registers: [register],
});

export const agentRuntimeDeletionsTotal = new Counter({
  name: 'agent_runtime_deletions_total',
  help: 'Agent runtime rows deleted by retention purge or homeowner erasure, by table and reason',
  labelNames: ['table', 'reason'] as const,
  registers: [register],
});

export const agentRuntimeOperationsTotal = new Counter({
  name: 'agent_runtime_operations_total',
  help: 'Agent runtime typed-operation invocations by agent, operation, and outcome',
  labelNames: ['agent', 'operation', 'outcome'] as const,
  registers: [register],
});

export const agentRuntimeRunOutcomesTotal = new Counter({
  name: 'agent_runtime_run_outcomes_total',
  help: 'Terminal agent run outcomes by agent and phase/outcome',
  labelNames: ['agent', 'outcome'] as const,
  registers: [register],
});

export const agentRuntimeToolInvocationsTotal = new Counter({
  name: 'agent_runtime_tool_invocations_total',
  help: 'Specialist tool invocations by agent, tool, and outcome',
  labelNames: ['agent', 'tool', 'outcome'] as const,
  registers: [register],
});

// Phase 3: failure attribution for one Ask turn. `after_stage` is the last stage that completed before the failure (a bounded ASK_TURN_STAGES value),
// `timeout` is whether the failure was the operational execution timeout. No operation, user, property or message is a label.
export const askTurnFailuresTotal = new Counter({
  name: 'ask_turn_failures_total',
  help: 'Failed Ask turns by the last completed stage and whether the operational timeout fired',
  labelNames: ['after_stage', 'timeout'] as const,
  registers: [register],
});

// Phase 3: what the inline extraction tail did on a turn that reached it. Distinguishes a pre-filter miss from a completed attempt, a 1.5s
// budget expiry (the background worker finishes it) and a failed attempt, none of which the stage histogram can tell apart.
export const ASK_INLINE_EXTRACTION_OUTCOMES = ['PREFILTER_MISS', 'INTENT_NOT_PERSISTED', 'COMPLETED', 'BUDGET_TIMEOUT', 'ATTEMPT_FAILED'] as const;
export type AskInlineExtractionOutcome = typeof ASK_INLINE_EXTRACTION_OUTCOMES[number];
export const askInlineExtractionTotal = new Counter({
  name: 'ask_inline_extraction_total',
  help: 'Inline conversational extraction outcomes by bounded outcome',
  labelNames: ['outcome'] as const,
  registers: [register],
});

export const askInlineCapturesTotal = new Counter({
  name: 'ask_inline_captures_total',
  help: 'Ask inline capture lifecycle outcomes by registered operation',
  labelNames: ['operation', 'outcome'] as const,
  registers: [register],
});

// ─── Security metrics ────────────────────────────────────────────────────────

export const securityTokenReuseTotal = new Counter({
  name: 'security_token_reuse_total',
  help: 'Number of detected refresh-token replay/reuse events',
  labelNames: ['surface'] as const,
  registers: [register],
});

export const securityAuthDenialsTotal = new Counter({
  name: 'security_auth_denials_total',
  help: 'Authentication/authorization denials returned by security middleware',
  labelNames: ['surface', 'status_code', 'code'] as const,
  registers: [register],
});

export const securityPropertyScopeDenialsTotal = new Counter({
  name: 'security_property_scope_denials_total',
  help: 'Property-scope authorization denials',
  labelNames: ['source', 'status_code'] as const,
  registers: [register],
});

export const securityMfaFailuresTotal = new Counter({
  name: 'security_mfa_failures_total',
  help: 'MFA verification failure events (including lockouts)',
  labelNames: ['stage', 'reason'] as const,
  registers: [register],
});

// ─── Property Context metrics ───────────────────────────────────────────────
// Labels are bounded catalog identifiers only. Never attach property IDs,
// addresses, users, or fact values to these metrics.

export const propertyContextReadsTotal = new Counter({
  name: 'property_context_reads_total',
  help: 'Property Context scope reads by outcome',
  labelNames: ['scope', 'outcome'] as const,
  registers: [register],
});

export const propertyContextReadDurationSeconds = new Histogram({
  name: 'property_context_read_duration_seconds',
  help: 'Property Context read latency by requested scope',
  labelNames: ['scope'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

export const propertyContextFactStatesTotal = new Counter({
  name: 'property_context_fact_states_total',
  help: 'Facts returned by catalog key and typed state',
  labelNames: ['scope', 'fact_key', 'state'] as const,
  registers: [register],
});

export const propertyContextCapturesTotal = new Counter({
  name: 'property_context_captures_total',
  help: 'Canonical contextual fact captures by catalog key and outcome',
  labelNames: ['scope', 'fact_key', 'outcome'] as const,
  registers: [register],
});

export const propertyContextFeatureEvaluationsTotal = new Counter({
  name: 'property_context_feature_evaluations_total',
  help: 'Feature requirement evaluations by registered operation and readiness outcome',
  labelNames: ['feature_key', 'operation_key', 'outcome'] as const,
  registers: [register],
});

export const propertyContextFeatureEvaluationDurationSeconds = new Histogram({
  name: 'property_context_feature_evaluation_duration_seconds',
  help: 'Feature requirement evaluation latency by registered operation',
  labelNames: ['feature_key', 'operation_key'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [register],
});

export const propertyContextFeatureCapturesTotal = new Counter({
  name: 'property_context_feature_captures_total',
  help: 'Feature-scoped capture attempts by registered operation, capture schema, and outcome',
  labelNames: ['feature_key', 'operation_key', 'capture_key', 'outcome'] as const,
  registers: [register],
});

export const propertyContextFeatureCaptureDurationSeconds = new Histogram({
  name: 'property_context_feature_capture_duration_seconds',
  help: 'Feature-scoped capture latency by registered operation and capture schema',
  labelNames: ['feature_key', 'operation_key', 'capture_key'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});

// ─── Ownership Cost Intelligence operations metrics ────────────────────────
// Labels are bounded contract values. Never attach property, user, snapshot,
// source-entity, or fingerprint identifiers to Prometheus labels.

export const ownershipCostCalculationsTotal = new Counter({
  name: 'ownership_cost_calculations_total',
  help: 'Canonical ownership-cost calculation reads by lens and outcome',
  labelNames: ['lens', 'outcome'] as const,
  registers: [register],
});

export const ownershipCostCalculationDurationSeconds = new Histogram({
  name: 'ownership_cost_calculation_duration_seconds',
  help: 'Canonical ownership-cost calculation latency by lens and refresh mode',
  labelNames: ['lens', 'refresh'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register],
});

export const ownershipCostReplayTotal = new Counter({
  name: 'ownership_cost_replay_total',
  help: 'Read-only ownership-cost replay attempts by bounded outcome',
  labelNames: ['outcome'] as const,
  registers: [register],
});

export const ownershipCostAnomalies = new Gauge({
  name: 'ownership_cost_anomalies',
  help: 'Current ownership-cost operational anomalies by type and severity',
  labelNames: ['type', 'severity'] as const,
  registers: [register],
});

// ─── Home Event Radar homeowner-read metrics ────────────────────────────────
// Endpoint/outcome labels are bounded. Property, user, match, and provider
// identifiers must never be attached to Prometheus labels.

export const radarFeedRequestsTotal = new Counter({
  name: 'radar_feed_requests_total',
  help: 'Canonical Home Event Radar read requests by endpoint and outcome',
  labelNames: ['endpoint', 'outcome'] as const,
  registers: [register],
});

export const radarFeedDurationSeconds = new Histogram({
  name: 'radar_feed_duration_seconds',
  help: 'Canonical Home Event Radar read latency by endpoint and outcome',
  labelNames: ['endpoint', 'outcome'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register],
});
