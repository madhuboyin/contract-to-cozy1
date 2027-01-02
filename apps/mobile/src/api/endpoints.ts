import type { Comparison, ConsideredHome, HomeBody, HomeCost, MoveReview, Scenario, ScenarioBody } from '../ask/buyerHomes';
import type { Http } from './http';
import type { UploadForm } from './multipart';
import type { AddressSuggestion, FoundAddress, EmailNotificationSettings, LoginResult, NewPropertyInput, Property, SessionUser } from './types';
import type {
  AskExecutionResponse, AskIntakeView, AskNotificationOpenResult, AskRecentSessionPage, ConciergeHomeView, MobileOperationStatus,
} from '../ask/contracts';
import type { AskRequest, LaunchContext } from '../ask/decode';
import type { TimelineItem } from '../ask/timeline';

/** The Ask execution actions that run through the Phase 0A recovery ledger (`recoverAsk('execution')`). */
export interface AskTargetSelection {
  /** UNAVAILABLE: it could not be read, which is not the same as nothing to choose. */
  state: 'OPTIONS' | 'NONE_ELIGIBLE' | 'UNAVAILABLE';
  title: string; explanation: string | null; truncated: boolean;
  options: Array<{ targetId: string; label: string; summary: string | null; availability: 'AVAILABLE' | 'UNAVAILABLE'; reasonCodes: string[]; launch: { operationId: string; message: string; entityType: string; entityId: string } }>;
}
export type ExecutionAction = 'confirm' | 'confirm/edit' | 'clarifications' | 'captures' | 'property' | 'cancel';
export interface RecoveryEnvelope { version: 1; operationId: string; expectedRevision?: string }

/** One step on a kept file (`recoverAsk('intake')`). The path follows `/intake/:recordId/`. */
export type IntakeStep =
  | { path: 'analyze' | 'details' | 'promote' | 'label/confirm' | 'label/dismiss' | 'discard'; method: 'POST' }
  | { path: `candidates/${string}/review`; method: 'POST' }
  | { path: 'label'; method: 'PATCH' };

/** POST /api/properties/:propertyId/home-actions/:actionId/commands (HomeActionCommandSchema), as far as Ask uses it. */
export interface HomeActionCommandInput {
  command: 'ACKNOWLEDGE' | 'DEFER' | 'SNOOZE';
  nextTriggerAt: string | null;
  consequenceAcknowledged: boolean;
}

/** GET /api/ask/properties/:propertyId/intake/config (askIntake.controller): what the file intake accepts and says about itself. */
export interface IntakeConfig {
  contractVersion: string;
  acceptedTypes: string[];
  maxBytes: number;
  sensitivities: string[];
  /** Who this person can let open a file added to this home. An older server does not say: everyone in the household. */
  visibilities?: string[];
  kinds: Array<{ kind: NonNullable<AskIntakeView['kind']>; label: string; description: string; acceptsImages: boolean; readsWith: 'MODEL' | 'LOCAL_OCR' }>;
  reportTypes: string[];
  disclosures: AskIntakeView['disclosures'];
  safetyChecks: { engine: 'CLAMD' | 'NONE'; statement: string };
}

/** GET /api/properties/:propertyId/inventory/rooms/:roomId/insights, as far as Ask shows it (the first 20 items). */
export interface RoomContents {
  stats: { itemCount: number };
  /** `facts`: its floor and saved details. An older server sends none. */
  room?: { facts?: Array<{ label: string; value: string }> };
  items: Array<{ id: string; name: string; category: string; condition: string | null }>;
  itemsTruncated: boolean;
}

/** GET /api/properties/:propertyId/inventory/room-task-status (roomTaskStatus.service). A room with nothing linked to it is absent. */
export interface OpenTaskStatus {
  overdue: number;
  dueSoon: number;
  noDate: number;
  later: number;
  tasks: Array<{ id: string; title: string; state: 'OVERDUE' | 'DUE_SOON' | 'NO_DATE'; timing: string }>;
}
export interface RoomTaskStatus extends OpenTaskStatus { roomId: string }

export interface HowTo { steps: Array<{ label: string; body: string }>; boundary: string }
/** Something Ask can do about this item, sent as it is. */
export interface ItemCardAsk { label: string; message: string; operationId: string; entityType?: 'INVENTORY_ITEM' | 'MAINTENANCE_TASK'; entityId?: string }
export interface ItemCardDocument { kind: 'record' | 'legacy'; id: string; title: string }
export interface ItemCardTask { id: string; title: string; state: 'OVERDUE' | 'DUE_SOON' | 'NO_DATE' | 'LATER'; timing: string; asks: ItemCardAsk[]; /** Written general steps, when its title is plainly a routine job. An older server does not send it. */ howTo?: HowTo | null }
/** `documents` null: they could not be read. */
export interface ItemCardEvent { id: string; title: string; date: string; repair: boolean; note: string | null; cost: string | null; documents: ItemCardDocument[] | null }

/** GET /api/home-buyer-tasks/properties/:propertyId/closing-home (BuyerClosingHomeResponseSchema), as far as the app reads it. */
export interface PurchaseHome {
  overview: { journey: { status: string; stage: string; targetCloseDate: string | null; progress: { completed: number; total: number; percent: number } }; nextAction: { title: string } | null } | null;
  recentOwner: { journey: { stage: string; ownershipStartedAt?: string; daysSinceOwnershipStart?: number; openFromBeforeClosing?: number; progress: { resolved: number; total: number; percent: number } }; evidence?: { openMaterialFindingCount: number } } | null;
}

/** GET /api/home-buyer-tasks/properties/:propertyId/tasks/:taskId, as far as the app reads it. Free text and amounts are null for anyone but the owner. */
export interface PurchaseTask {
  id: string; title: string; status: string; phase: string | null; applicability: string; editable?: boolean; blocking: boolean; dueAt: string | null;
  description: string | null; statusReason: string | null; whyMatters?: string | null; completionCriteria?: string | null; notes: string | null; estimatedCostCents: number | null;
  assignedToUserId: string | null; assignedTo?: { firstName: string | null; lastName: string | null } | null;
}
export interface HouseholdPerson { userId: string; displayName?: string | null; user: { firstName: string | null; lastName: string | null; email: string } }
/** GET /api/properties/:propertyId/inspection-hub/reports/:reportId/findings, as far as the app reads it. */
export interface InspectionFindingRecord {
  id: string; homeSystem: string; subsystem?: string | null; location?: string | null; severity: string; conditionRating?: string | null; status: string; workDisposition: string;
  /** False only when the server gave everything; the text is never shown otherwise. */ private?: boolean;
  inspectorDescription?: string | null; inspectorRecommendation?: string | null; aiInterpretation?: string | null; estimatedCostCentsLow?: number | null; estimatedCostCentsHigh?: number | null;
}

/** GET /api/properties/:propertyId/home-week (homeWeek.service). `unread` names what could not be checked. */
export interface HomeWeekLine { kind: 'DUE' | 'WARRANTY' | 'UPDATES' | 'DONE'; title: string; detail: string | null; ask: { message: string; operationId: string } }
export interface HomeWeek { lines: HomeWeekLine[]; unread: string[] }

/** Newest first. `more` is how many are older than the ones sent; `next` asks for them. An older server does not send `next`. */
export interface ItemCardHistory { items: ItemCardEvent[]; more: number; next?: string | null }

/** POST /api/ask/properties/:propertyId/repair-or-replace/:itemId/what-if. Computed, never saved. */
export interface WhatIfOutcome { verdict: string; annualRepairRiskCents: number | null; breakEvenMonths: number | null }
export interface WhatIfPreview { from: WhatIfOutcome; /** False when nothing is recorded and `from` is the model's own. */ recorded: boolean; /** Null while nothing differs from it. */ result: WhatIfOutcome | null }

/** POST /api/ask/properties/:propertyId/intake-labels/read. Read and let go, never saved. */
export interface LabelReading { brand: string | null; model: string | null; serialNo: string | null }

/** GET /api/properties/:propertyId/inventory/items/:itemId/card (itemCard.service). A part that is null could not be read. */
export interface ItemCard {
  id: string;
  name: string;
  about: string[];
  facts: Array<{ label: string; value: string }>;
  missing: string[];
  life: { text: string; past: boolean; share: number | null } | null;
  recalls: Array<{ id: string; title: string; hazard: string | null; confirmed: boolean }> | null;
  warranties: Array<{ id: string; name: string; status: 'ACTIVE' | 'EXPIRING' | 'STARTS_LATER' | 'NEEDS_REVIEW' | 'EXPIRED'; timing: string }> | null;
  coverNotNeeded: boolean;
  /** `all`: every open task, soonest first, however far off. */
  tasks: (OpenTaskStatus & { all: ItemCardTask[] }) | null;
  history: ItemCardHistory | null;
  documents: ItemCardDocument[] | null;
  /** The last saved repair-or-replace answer. Null is "none to show", for whatever reason. */
  advice: { verdict: string; summary: string | null; asOf: string } | null;
  asks: { recall: ItemCardAsk | null; warranty: ItemCardAsk | null; repairOrReplace: ItemCardAsk | null; /** An older server does not send it. */ save?: ItemCardAsk | null; edit: ItemCardAsk | null; documents: ItemCardAsk | null };
}

/** GET /api/properties/:propertyId/records/:recordId (homeRecords.service.get), as far as Ask shows it. */
export interface HomeRecordDetail {
  id: string;
  title: string;
  description: string | null;
  recordType: string;
  sensitivity: string;
  /** HOUSEHOLD or OWNER_ONLY. */
  visibility?: string;
  allowedActions?: { verify?: boolean };
  versions?: Array<{ extractedFacts?: unknown[] }>;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  expiryStatus?: string | null;
  needsReview: boolean;
  createdAt: string;
  updatedAt: string;
  currentVersion: { id: string; originalFileName: string; mimeType: string; fileSizeBytes: number; downloadUrl: string | null; availability: string } | null;
  _count?: { versions: number; links: number };
}

/** GET /api/documents/property/:propertyId/:documentId (document.routes): a transitional legacy document. */
export interface LegacyDocument {
  id: string;
  name: string;
  type: string | null;
  description: string | null;
  mimeType: string | null;
  fileSize: number | null;
  verificationStatus: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string | null;
  fileSignedUrl: string | null;
}

const enc = encodeURIComponent;

export function createEndpoints(http: Http) {
  const get = async <T>(path: string, signal?: AbortSignal) => (await http.request<T>(path, { signal })).data;

  return {
    auth: {
      login: async (email: string, password: string) =>
        (await http.request<LoginResult>('/api/auth/mobile/login', { method: 'POST', auth: 'none', body: { email, password } })).data,
      mfa: async (mfaToken: string, code: string) =>
        (await http.request<LoginResult>('/api/auth/mobile/mfa/challenge', { method: 'POST', auth: 'none', body: { mfaToken, code } })).data,
      mfaRecovery: async (mfaToken: string, recoveryCode: string) =>
        (await http.request<LoginResult>('/api/auth/mobile/mfa/challenge/recovery', { method: 'POST', auth: 'none', body: { mfaToken, recoveryCode } })).data,
      /** Refresh-proof routes: the refresh credential is the only Bearer and the body is empty. */
      refreshProof: async (path: '/api/auth/mobile/refresh' | '/api/auth/mobile/logout', refreshToken: string) =>
        (await http.request<unknown>(path, { method: 'POST', auth: { bearer: refreshToken } })).data,
      register: async (input: { email: string; password: string; firstName: string; lastName: string; acceptedTerms: true }) =>
        (await http.request<{ message: string }>('/api/auth/register', { method: 'POST', auth: 'none', body: { ...input, role: 'HOMEOWNER' } })).data,
      forgotPassword: async (email: string) => {
        await http.request('/api/auth/forgot-password', { method: 'POST', auth: 'none', body: { email } });
      },
      resendVerification: async (email: string) => {
        await http.request('/api/auth/resend-verification-by-email', { method: 'POST', auth: 'none', body: { email } });
      },
      me: async () => get<SessionUser>('/api/auth/me'),
    },
    account: {
      deactivate: async () => { await http.request('/api/users/account/deactivate', { method: 'POST' }); },
      delete: async () => { await http.request('/api/users/account', { method: 'DELETE' }); },
      emailSettings: () => get<EmailNotificationSettings>('/api/ask/notification-settings'),
      setEmailCategory: async (category: string, mode: 'ON' | 'MUTED') =>
        (await http.request(`/api/ask/notification-settings/categories/${enc(category)}`, { method: 'PUT', body: { mode } })).data,
      setEmailConsent: async (category: string, granted: boolean) =>
        (await http.request(`/api/ask/notification-settings/consents/${enc(category)}`, { method: 'PUT', body: { granted } })).data,
    },
    properties: {
      list: async () => (await get<{ properties: Property[] }>('/api/properties')).properties,
      create: async (input: NewPropertyInput) =>
        (await http.request<Property>('/api/properties', { method: 'POST', body: input })).data,
      enrichmentStatus: (propertyId: string, signal?: AbortSignal) =>
        get<{ status: string | null; acceptedFactKeys: string[] }>(`/api/properties/${enc(propertyId)}/enrichment-status`, signal),
    },
    /** Matching addresses while typing one. Either call fails when the server has no address service. */
    addresses: {
      suggest: (input: string, sessionToken: string) =>
        get<AddressSuggestion[]>(`/api/properties/address-suggestions?input=${encodeURIComponent(input.slice(0, 200))}&sessionToken=${encodeURIComponent(sessionToken)}`),
      details: (placeId: string, sessionToken: string) =>
        get<FoundAddress>(`/api/properties/address-details?placeId=${encodeURIComponent(placeId)}&sessionToken=${encodeURIComponent(sessionToken)}`),
    },
    /** Phase 0B app push: this device, the account's consent and one home's refinance alerts. Web settings are separate. */
    push: {
      register: async (device: { token: string; platform: 'IOS' | 'ANDROID'; bundleId?: string; appVersion?: string }) => {
        await http.request('/api/push/devices', { method: 'POST', body: device });
      },
      unregister: async (device: { token: string; platform: 'IOS' | 'ANDROID' }) => {
        await http.request('/api/push/devices', { method: 'DELETE', body: device });
      },
      consent: () => get<{ granted: boolean }>('/api/push/consent'),
      setConsent: async (granted: boolean) => { await http.request('/api/push/consent', { method: 'PUT', body: { granted } }); },
      refinance: (propertyId: string) => get<{ enabled: boolean }>(`/api/push/properties/${enc(propertyId)}/refinance-preference`),
      setRefinance: async (propertyId: string, enabled: boolean) =>
        (await http.request<{ enabled: boolean }>(`/api/push/properties/${enc(propertyId)}/refinance-preference`, {
          method: 'PUT', body: { enabled, ...(enabled ? { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}) },
        })).data,
    },
    ask: {
      /** The homes someone might buy (askCandidates.controller): their own list, tied to no home record. */
      consideredHomes: async (signal?: AbortSignal) => (await get<{ candidates: ConsideredHome[] }>('/api/ask/candidates', signal)).candidates,
      /** The ones already moved to the person's homes. */
      movedHomes: async (signal?: AbortSignal) => (await get<{ candidates: ConsideredHome[] }>('/api/ask/candidates?status=PROMOTED', signal)).candidates,
      removeConsideredHome: async (id: string, moved = false) => { await http.request(`/api/ask/candidates/${enc(id)}${moved ? '/promoted-record' : ''}`, { method: 'DELETE' }); },
      /** What can be compared, and what was chosen (null: all of them, the usual things). */
      comparison: async (signal?: AbortSignal) => {
        const [saved, list] = await Promise.all([get<{ comparison: Comparison | null }>('/api/ask/candidates/comparison', signal), get<{ dimensions?: Array<{ key: string; label: string }> }>('/api/ask/candidates', signal)]);
        return { saved: saved.comparison, dimensions: list.dimensions ?? [] };
      },
      saveComparison: async (body: Comparison | null) => { await http.request('/api/ask/candidates/comparison', body ? { method: 'PUT', body } : { method: 'DELETE' }); },
      scenarios: (homeId: string, signal?: AbortSignal) => get<{ scenarios: Scenario[]; asEntered?: HomeCost }>(`/api/ask/candidates/${enc(homeId)}/scenarios`, signal),
      saveScenario: async (homeId: string, id: string | null, body: ScenarioBody) => { await http.request(`/api/ask/candidates/${enc(homeId)}/scenarios${id ? '/' + enc(id) : ''}`, { method: id ? 'PUT' : 'POST', body }); },
      removeScenario: async (homeId: string, id: string) => { await http.request(`/api/ask/candidates/${enc(homeId)}/scenarios/${enc(id)}`, { method: 'DELETE' }); },
      reviewMove: (homeId: string, signal?: AbortSignal) => get<MoveReview>(`/api/ask/candidates/${enc(homeId)}/promotion`, signal),
      moveHome: async (homeId: string, body: { token: string; linkToExistingHome: boolean; targetCloseDate: string | null }) =>
        (await http.request<{ propertyId: string }>(`/api/ask/candidates/${enc(homeId)}/promotion`, { method: 'POST', body })).data,
      addConsideredHome: async (body: HomeBody) => (await http.request<ConsideredHome>('/api/ask/candidates', { method: 'POST', body })).data,
      changeConsideredHome: async (id: string, body: HomeBody) => (await http.request<ConsideredHome>(`/api/ask/candidates/${enc(id)}`, { method: 'PATCH', body })).data,
      /** Marks it read and says what it is about now, after checking current access. */
      openNotification: async (notificationId: string) =>
        (await http.request<AskNotificationOpenResult>(`/api/ask/notifications/${enc(notificationId)}/open`, { method: 'POST' })).data,
      taskItem: async (propertyId: string, taskId: string, signal: AbortSignal) => {
        const task = await get<{ id: string; propertyId: string; inventoryItemId: string | null }>(
          `/api/maintenance-tasks/${enc(taskId)}`, signal);
        if (task.id !== taskId || task.propertyId !== propertyId) throw new Error('Task does not belong to this home');
        return task.inventoryItemId;
      },
      roomInventory: async (propertyId: string, roomId: string, signal: AbortSignal) => {
        const result = await get<{ items: Array<RoomContents['items'][number] & { roomId: string }> }>(
          `/api/properties/${enc(propertyId)}/inventory/items?roomId=${enc(roomId)}`, signal);
        return result.items.filter(item => item.roomId === roomId);
      },
      scanSuggestions: async (propertyId: string, roomId: string, signal: AbortSignal) => {
        const result = await get<{ drafts: Array<{ id: string; name: string; roomId: string; propertyId: string; status: string; draftSource: string }> }>(
          `/api/properties/${enc(propertyId)}/inventory/drafts?roomId=${enc(roomId)}`, signal);
        return result.drafts.filter(d => d.propertyId === propertyId && d.roomId === roomId && d.status === 'DRAFT' && d.draftSource === 'ROOM_PHOTO_AI' && d.name)
          .map(({ id, name }) => ({ id, name }));
      },
      roomContents: (propertyId: string, roomId: string, signal?: AbortSignal) =>
        get<RoomContents>(`/api/properties/${enc(propertyId)}/inventory/rooms/${enc(roomId)}/insights`, signal),
      /** The purchase this home is in, or its first 90 days (web getBuyerClosingHome). Reads only. */
      purchase: (propertyId: string, signal?: AbortSignal) => get<PurchaseHome>(`/api/home-buyer-tasks/properties/${enc(propertyId)}/closing-home`, signal),
      purchaseTask: async (propertyId: string, taskId: string, signal: AbortSignal) => {
        const task = await get<PurchaseTask>(`/api/home-buyer-tasks/properties/${enc(propertyId)}/tasks/${enc(taskId)}`, signal);
        if (task?.id !== taskId) throw new Error('Not the task that was asked for');
        return task;
      },
      householdPeople: async (propertyId: string, signal: AbortSignal) =>
        (await get<{ members: HouseholdPerson[] }>(`/api/properties/${enc(propertyId)}/household/members`, signal)).members,
      /** What an inspector wrote is the owner's alone (owner policy 2026-11-13): the server leaves it out for anyone else and says so. */
      inspectionFinding: async (propertyId: string, reportId: string, findingId: string, signal: AbortSignal): Promise<{ finding: InspectionFindingRecord } | null> => {
        const { findings } = await get<{ findings: InspectionFindingRecord[] }>(`/api/properties/${enc(propertyId)}/inspection-hub/reports/${enc(reportId)}/findings?surface=ask`, signal);
        const finding = findings.find(f => f.id === findingId);
        return finding ? { finding } : null;
      },
      homeWeek: (propertyId: string, signal?: AbortSignal) => get<HomeWeek>(`/api/properties/${enc(propertyId)}/home-week`, signal),
      /** Says a recorded event is right (web reviewHomeTimelineEvent). Sending it twice leaves the same result. */
      confirmEvent: async (propertyId: string, eventId: string) => {
        await http.request(`/api/properties/${enc(propertyId)}/home-events/${enc(eventId)}/confirmation`, { method: 'POST', body: { status: 'HOMEOWNER_CONFIRMED', reason: 'Confirmed by homeowner in Ask Cozy timeline review.' } });
      },
      /** What the timeline's events say now, for an answer given earlier. */
      timelineNow: async (propertyId: string, years: { from: string; to: string } | null, signal?: AbortSignal) =>
        (await get<{ items: TimelineItem[] }>(`/api/ask/properties/${enc(propertyId)}/home-timeline${years ? `?fromYear=${enc(years.from)}&toYear=${enc(years.to)}` : ''}`, signal)).items,
      /** Keeps a file for a timeline event (web uploadAskEvidence). It is attached to nothing until its review is confirmed. */
      uploadEventFile: async (propertyId: string, form: UploadForm) =>
        (await http.request<{ document: { id: string } }>(`/api/documents/property/${enc(propertyId)}/evidence-upload`, { method: 'POST', form })).data.document.id,
      /** Open maintenance tasks for a property, used by the overdue cleanup sheet. */
      propertyMaintenanceTasks: async (propertyId: string, signal?: AbortSignal) => {
        const res = await get<{ tasks?: Array<{ id: string; title: string; description?: string | null; status: string; priority?: string | null; source?: string | null; nextDueDate?: string | null }> } | Array<{ id: string; title: string; description?: string | null; status: string; priority?: string | null; source?: string | null; nextDueDate?: string | null }>>(
          `/api/maintenance-tasks/property/${enc(propertyId)}?includeCompleted=false`,
          signal,
        );
        return Array.isArray(res) ? res : (res.tasks ?? []);
      },
      /** Archive a maintenance task by setting its status to CANCELLED (preserves audit history). */
      archiveMaintenanceTask: async (taskId: string) => {
        await http.request(`/api/maintenance-tasks/${enc(taskId)}/status`, { method: 'PATCH', body: { status: 'CANCELLED' } });
      },
      /** Permanently delete a maintenance task (backend protects ACTION_CENTER tasks). */
      deleteMaintenanceTask: async (taskId: string) => {
        await http.request(`/api/maintenance-tasks/${enc(taskId)}`, { method: 'DELETE' });
      },
      itemCard: (propertyId: string, itemId: string, signal?: AbortSignal) =>
        get<ItemCard>(`/api/properties/${enc(propertyId)}/inventory/items/${enc(itemId)}/card`, signal),
      /** Resolve a Status Board row ID to its underlying inventory item ID so its full ItemCard opens. */
      statusBoardItem: async (propertyId: string, homeItemId: string, signal?: AbortSignal): Promise<string | null> => {
        const board = await get<{ items?: Array<{ id?: string; inventoryItemId?: string | null }> }>(
          `/api/properties/${enc(propertyId)}/status-board?limit=100`,
          signal,
        );
        const match = (board.items ?? []).find(entry => entry.id === homeItemId);
        return match?.inventoryItemId ?? null;
      },
      repairWhatIf: async (propertyId: string, itemId: string, answer: Record<string, unknown>, signal: AbortSignal) =>
        (await http.request<WhatIfPreview>(`/api/ask/properties/${enc(propertyId)}/repair-or-replace/${enc(itemId)}/what-if`, { method: 'POST', body: answer, signal })).data,
      itemHistory: (propertyId: string, itemId: string, after: string) =>
        get<ItemCardHistory>(`/api/properties/${enc(propertyId)}/inventory/items/${enc(itemId)}/card/history?after=${enc(after)}`),
      roomTaskStatus: (propertyId: string, signal?: AbortSignal) =>
        get<{ rooms: RoomTaskStatus[]; /** Open tasks in no room. An older server does not send it. */ wholeHome?: OpenTaskStatus | null }>(`/api/properties/${enc(propertyId)}/inventory/room-task-status`, signal),
      conciergeHome: (propertyId: string, signal?: AbortSignal) =>
        get<ConciergeHomeView>(`/api/ask/concierge-home?propertyId=${enc(propertyId)}`, signal),
      /** What an idea can be about, to choose from. Reads only. */
      targetSelection: (selectorId: string, propertyId: string, signal?: AbortSignal) =>
        get<AskTargetSelection>(`/api/ask/target-selectors/${enc(selectorId)}?propertyId=${enc(propertyId)}`, signal),
      /** null: conversations about no home. */
      recentSessions: (propertyId: string | null, options: { cursor?: string; archived?: boolean } = {}) => {
        const q = new URLSearchParams(propertyId ? { propertyId } : { scope: 'none' });
        if (options.cursor) q.set('cursor', options.cursor);
        if (options.archived) q.set('view', 'archived');
        return get<AskRecentSessionPage>(`/api/ask/sessions/recent?${q.toString()}`);
      },
      /** Conversations of this home whose title or questions match. */
      searchSessions: async (propertyId: string | null, query: string, cursor?: string) =>
        (await http.request<AskRecentSessionPage>('/api/ask/sessions/search', { method: 'POST', body: { ...(propertyId ? { propertyId } : { scope: 'NO_HOME' }), query, ...(cursor ? { cursor } : {}) } })).data,
      session: (sessionId: string) =>
        get<{ executions: AskExecutionResponse[] }>(`/api/ask/sessions/${enc(sessionId)}`),
      updateSession: async (sessionId: string, update: { title: string } | { pinned: boolean } | { archived: boolean }) =>
        (await http.request(`/api/ask/sessions/${enc(sessionId)}`, { method: 'PATCH', body: update })).data,
      deleteSession: async (sessionId: string) => {
        await http.request(`/api/ask/sessions/${enc(sessionId)}`, { method: 'DELETE' });
      },
      execution: (executionId: string) => get<AskExecutionResponse>(`/api/ask/executions/${enc(executionId)}`),
      /** POST /api/ask/executions with the Phase 0A recovery envelope; `operationId` equals `clientRequestId`. */
      createExecution: (body: { clientRequestId: string; sessionId: string; message: string; propertyId: string | null; lifecycleMode?: 'PROSPECTIVE_BUYER'; launchContext?: LaunchContext; suggestedActionSelection?: AskRequest['suggestedActionSelection'] }) =>
        http.request<AskExecutionResponse | MobileOperationStatus>('/api/ask/executions', {
          method: 'POST',
          body: { ...body, mobileRecovery: { version: 1, operationId: body.clientRequestId } },
        }),
      /** Opaque revision the next action on this execution must name (Phase 0A); it changes whenever the execution does. */
      revision: async (executionId: string) =>
        (await get<{ revision: string }>(`/api/ask/mobile/revisions/execution/${enc(executionId)}`)).revision,
      act: (executionId: string, action: ExecutionAction, body: Record<string, unknown>, mobileRecovery: RecoveryEnvelope) =>
        http.request<AskExecutionResponse | MobileOperationStatus>(`/api/ask/executions/${enc(executionId)}/${action}`, {
          method: 'POST', body: { ...body, mobileRecovery },
        }),
      operation: (operationId: string) => get<MobileOperationStatus>(`/api/ask/mobile/operations/${enc(operationId)}`),
      attachments: (sessionId: string) =>
        get<{ attachments: Array<{ id: string; fileName: string; state: string }> }>(`/api/ask/attachments?sessionId=${enc(sessionId)}`),
      deleteAttachment: (id: string) =>
        http.request<{ deleted: boolean }>(`/api/ask/attachments/${enc(id)}`, { method: 'DELETE' }),
      uploadAttachment: (form: UploadForm) =>
        http.request<{ id: string; fileName: string }>('/api/ask/attachments', { method: 'POST', form }),
    },
    /** Home Records (homeRecords.routes): a file kept as a household record. The server refuses an identical file and names the existing record. */
    homeRecords: {
      /** Read through the record route, so record-level visibility applies; the current version carries a short-lived download link. */
      get: async (propertyId: string, recordId: string) =>
        (await get<{ record: HomeRecordDetail }>(`/api/properties/${enc(propertyId)}/records/${enc(recordId)}`)).record,
      /** Presigned links go straight to storage, so the click that asked for one is logged here (fire-and-forget, as on the web). */
      registerDownload: (propertyId: string, recordId: string, versionId: string) =>
        http.request(`/api/properties/${enc(propertyId)}/records/${enc(recordId)}/versions/${enc(versionId)}/register-download`, { method: 'POST', body: {} }),
      /** The household's saved files, newest first. */
      list: async (propertyId: string) =>
        (await get<{ records: HomeRecordDetail[] }>(`/api/properties/${enc(propertyId)}/records?lifecycleStatus=ACTIVE`)).records,
      /** Its name and what it is. Both are absolute, so sending them again is safe. */
      setDetails: (propertyId: string, recordId: string, details: { title?: string; recordType?: string }) =>
        http.request(`/api/properties/${enc(propertyId)}/records/${enc(recordId)}/details`, { method: 'PATCH', body: details }),
      create: (propertyId: string, form: UploadForm) =>
        http.request<{ record: { id: string; title: string } }>(`/api/properties/${enc(propertyId)}/records`, { method: 'POST', form }),
    },
    documents: {
      legacy: async (propertyId: string, documentId: string) =>
        (await get<{ document: LegacyDocument }>(`/api/documents/property/${enc(propertyId)}/${enc(documentId)}`)).document,
      /** A ready home report export (HOME_RECORD_EXPORT_STATUS). */
      reportDownload: async (exportId: string) => (await get<{ url: string }>(`/api/reports/exports/${enc(exportId)}/download`)).url,
      reportExports: async (propertyId: string) =>
        (await get<{ exports: Array<{ id: string; shareToken?: string | null; shareRevokedAt?: string | null; shareExpiresAt?: string | null }> }>(
          `/api/properties/${enc(propertyId)}/reports/exports`)).exports,
      /** A ready materials export (MATERIAL_SPECS_LIST). */
      materialDownload: async (propertyId: string, exportId: string) =>
        (await get<{ signedUrl?: string | null }>(`/api/properties/${enc(propertyId)}/materials/exports/${enc(exportId)}`)).signedUrl ?? null,
      /** A ready permit disclosure report (PERMIT_TRACKER_STATUS). */
      permitDownload: async (propertyId: string, exportId: string) =>
        (await get<{ export: { fileUrl?: string | null } }>(`/api/properties/${enc(propertyId)}/permits/disclosure/${enc(exportId)}`)).export?.fileUrl ?? null,
    },
    /** Refinance rate monitors (the MONITOR block). A status change sets an absolute status, so a resend is safe. */
    monitors: {
      get: (monitorId: string) => get<{ id: string; status: 'ACTIVE' | 'PAUSED' | 'STOPPED' }>(`/api/ask/monitors/${enc(monitorId)}`),
      update: async (monitorId: string, action: 'PAUSE' | 'RESUME' | 'STOP') =>
        (await http.request<{ id: string; status: 'ACTIVE' | 'PAUSED' | 'STOPPED' }>(`/api/ask/monitors/${enc(monitorId)}`, { method: 'PATCH', body: { action } })).data,
    },
    /** Ranked home actions (the PRIORITY_LIST block). Not an Ask route, so it has no recovery envelope. */
    homeActions: {
      command: async (propertyId: string, actionId: string, input: HomeActionCommandInput) =>
        (await http.request<{ actionId: string; command: string; state: string; nextTriggerAt?: string | null }>(
          `/api/properties/${enc(propertyId)}/home-actions/${enc(actionId)}/commands`, { method: 'POST', body: input })).data,
    },
    intake: {
      /** An older server only has the settings that are the same for every home. */
      config: (propertyId: string) => get<IntakeConfig>(`/api/ask/properties/${enc(propertyId)}/intake/config`).catch(() => get<IntakeConfig>('/api/ask/intake/config')),
      view: (propertyId: string, recordId: string) =>
        get<AskIntakeView>(`/api/ask/properties/${enc(propertyId)}/intake/${enc(recordId)}`),
      /** Labels this person scanned that were read but neither added nor removed, oldest first. */
      labelsWaiting: async (propertyId: string) =>
        (await get<{ recordIds: string[] }>(`/api/ask/properties/${enc(propertyId)}/intake-labels/waiting`)).recordIds,
      /** What a label says, for an item that is already in the home. Nothing is kept, so it is safe to ask again. */
      readLabel: async (propertyId: string, form: UploadForm) =>
        (await http.request<LabelReading>(`/api/ask/properties/${enc(propertyId)}/intake-labels/read`, { method: 'POST', form })).data,
      /** The home's rooms, to say which one a label is in before anything is read. */
      rooms: async (propertyId: string) =>
        (await get<{ rooms: Array<{ id: string; name: string }> }>(`/api/properties/${enc(propertyId)}/inventory/rooms`)).rooms,
      /** Opaque revision of the kept file; every step names it, so a stale screen can never act on a changed file. */
      revision: async (recordId: string) =>
        (await get<{ revision: string }>(`/api/ask/mobile/revisions/intake/${enc(recordId)}`)).revision,
      /** Multipart: `sensitivity`, `mobileRecovery` (JSON text) and `file`. */
      upload: (propertyId: string, form: UploadForm) =>
        http.request<AskIntakeView | MobileOperationStatus>(`/api/ask/properties/${enc(propertyId)}/intake/files`, { method: 'POST', form }),
      step: (propertyId: string, recordId: string, step: IntakeStep, body: Record<string, unknown>, mobileRecovery: RecoveryEnvelope) =>
        http.request<AskIntakeView | MobileOperationStatus>(`/api/ask/properties/${enc(propertyId)}/intake/${enc(recordId)}/${step.path}`, {
          method: step.method, body: { ...body, mobileRecovery },
        }),
    },
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
