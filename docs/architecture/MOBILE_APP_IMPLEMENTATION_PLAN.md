# Contract to Cozy — iOS & Android Mobile App Implementation Plan

> **Document Class:** Target-Architecture & Implementation Plan (`docs/architecture/`)
> **Audit Standard:** Verified against [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md)
> **Status:** Revised v2 — Incorporates codebase audit findings on Auth/MFA, Ask-only product direction, 33-block + inline-workspace renderer scope, existing `PushDevice`/APNs infrastructure, upload constraints, and shared contract strategy.
> **Target Audience:** Homeowners only (defaulting to the standing "single-user homes, owner first" direction; see Open Decisions).

---

## Verification & Evidence Labels

Per [`AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md) §1, every factual claim about the current repository is labeled:
- **`[Code-traced]`** — Verified by direct inspection of source files and line numbers cited below; not executed against a live runtime.
- **`[Executed]`** — Observed from a shell command run against the workspace.
- **`[Inferred]`** — Extrapolated from conventions or external platform constraints (e.g., Apple App Store / Google Play / Expo SDK behavior).

---

## 1. Executive Summary & Product Direction

Contract to Cozy will build native **iOS and Android** apps in a new **`apps/mobile/`** workspace using **React Native + Expo (Expo Dev Client)**, backed by the existing Express/Prisma API (`apps/backend/`) and BullMQ worker (`apps/workers/`).

### Standing Product Rules Govern Mobile Scope
Per the Ask-first homeowner product direction:
1. **Ask is the sole homeowner interface.** Mobile does **not** recreate legacy desktop tabs (`Home Pulse`, `Inventory`, `Binder`) and does **not** embed a WebView to desktop calculator pages.
2. **Everything stays inline in Ask.** Calculators (such as `PROPERTY_TAX_APPEAL_COMMAND`, refinance modeling, ownership-cost breakdowns, and upgrade planning) are already operated through Ask; mobile renders them natively via Ask blocks and inline workspaces.
3. **Minimal shell chrome.** The mobile app is a **single native Ask surface** (Front Porch / conversation stream, session history drawer, property switcher, composer) plus a minimal **Account & Settings sheet** (profile, MFA status, notification consent/preferences, sign-out, account deactivation/deletion).

### Honest Readiness Assessment
Unlike an early draft that estimated "~85% mobile-ready," direct code inspection shows two large foundational workstreams are **not** ready for native mobile today:
1. **Native authentication & MFA token delivery** — `POST /api/auth/login`, `POST /api/auth/mfa/challenge`, and `POST /api/auth/mfa/challenge/recovery` set `httpOnly` cookies and return **no tokens** in JSON (`[Code-traced]`).
2. **Ask UI renderer & inline workspaces** — The web Ask UI spans **33 `AskBlock` types**, **6 pending interaction kinds**, and multiple interactive inline workspaces across **48,855 lines** of `.tsx` under `apps/frontend/src` (`[Executed]`). Translating this cleanly to React Native is the largest engineering investment in the project.

---

## 2. Verified Current-State Audit of the Codebase

| Area | Current State in Repo | Evidence & Code Citations | Mobile Impact |
|---|---|---|---|
| **Backend Route Surface** | **129** `.ts` route modules in `apps/backend/src/routes/` (not 52 as in stale docs). | `[Executed]` `ls apps/backend/src/routes/*.ts \| wc -l` → `129` | Full REST surface exists; mobile targets `/api/auth/*`, `/api/users/*`, `/api/push/*`, `/api/properties/*`, and `/api/ask/*`. |
| **Login & MFA Token Delivery** | `AuthController.login` calls `setAuthCookies()` (`httpOnly: true`, `sameSite: 'strict'`) and returns `{ sessionEstablished: true, user }` — **no tokens in JSON**. MFA returns `{ mfaRequired: true, ... }` → `POST /api/auth/mfa/challenge` and `POST /api/auth/mfa/challenge/recovery`, both of which also set cookies and return `{ sessionEstablished: true, user }` with **no tokens**. | `[Code-traced]` `apps/backend/src/controllers/auth.controller.ts:52-77`; `apps/backend/src/controllers/mfa.controller.ts:57-89`; `apps/backend/src/utils/authCookies.util.ts:74-103` | **Phase 0 Blocker.** Native mobile cannot read `httpOnly` cookies reliably across fetch/background flows and requires explicit JSON access + refresh token issuance on login and both MFA challenge endpoints. |
| **Bearer Auth, Refresh & CSRF** | `getAccessTokenFromRequest()` already accepts `Authorization: Bearer <token>`. `AuthController.refreshToken()` already reads `req.body.refreshToken` (via `getRefreshTokenFromRequest()`) and returns `{ success: true, data: result }` (including rotated tokens). CSRF middleware explicitly skips requests carrying `Authorization: Bearer `. | `[Code-traced]` `apps/backend/src/utils/authCookies.util.ts:116-145`; `apps/backend/src/controllers/auth.controller.ts:95-115`; `apps/backend/src/middleware/csrf.middleware.ts:62-67` | Refresh and CSRF exemption are already compatible with Bearer clients; Phase 0 must verify token-rotation behavior and explicitly test Bearer + body-refresh flows without cookies. |
| **Native Push Infrastructure** | `PushDevice` model (`platform: IOS \| ANDROID`, `token`, `disabledAt`, `disabledReason`), `NotificationChannelConsent`, and `PushSubscription` already exist in Prisma. `GET/POST/DELETE /api/push/devices` already exist. `sendPushNotificationJob` already shares the `PUSH` channel, applies `filterDeliveriesByAggregationPolicy`, delivers to `IOS` devices via direct **APNs** (`sendApnsNotification`), and disables dead iOS tokens (`disabledAt`). | `[Code-traced]` `apps/backend/prisma/schema.prisma:8040, 8082, 8101-8125`; `apps/backend/src/routes/push.routes.ts:56-71`; `apps/workers/src/jobs/sendPushNotification.job.ts:106-230` | **Android (FCM) delivery is missing** — `sendPushNotification.job.ts:151-161` currently queries only `platform: 'IOS'`. Consent gating (`NotificationChannelConsent`) must also be verified across all notification categories for native push. |
| **Ask Block & Interaction Surface** | **33** `AskBlock` union variants (`ASSUMPTIONS` through `WORKFLOW_PROGRESS`), **6** `pendingKind` values (`CLARIFICATION`, `PROPERTY_SELECTION`, `ENTITY_SELECTION`, `CONTEXT_CAPTURE`, `CONFIRMATION`, `COMMAND_RECOVERY`), plus inline workspaces (`RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, file intake review/promotion, candidate comparison). `CAPTURE_REQUEST` is **not** a block type. | `[Code-traced]` `apps/frontend/src/features/ask/types.ts:130-220, 531-535`; `[Executed]` `find apps/frontend/src -path "*ask*" -name "*.tsx" -exec cat {} + \| wc -l` → `48,855` | Largest effort in the mobile project. Cannot be solved with "~10 blocks + generic fallback" without breaking write/edit/capture flows. |
| **Answer-Trust Validator Coupling** | `OPERATION_ACTION_IDS` allowlists action IDs per `AskOperationId`; unallowlisted action IDs are stripped by the answer-trust validator. | `[Code-traced]` `apps/backend/src/services/ask/askAnswerTrustPolicy.ts:118, 604` | Any mobile-specific action IDs returned by the backend must be registered in `OPERATION_ACTION_IDS`, or mobile must interpret existing allowlisted action contracts locally without inventing unallowlisted server action IDs. |
| **File & Photo Uploads** | `ask.routes.ts` uses `multer.memoryStorage()` for both intake (`ASK_INTAKE_MAX_BYTES = 10 MB`, `PDF/JPEG/PNG/WEBP`) and chat attachments (`ATTACHMENT_EFFECTIVE_MAX_BYTES = 10 MB`, magic-byte sniffed). `validateAttachment()` rejects HEIC/HEIF unless `canConvertHeic` is enabled. | `[Code-traced]` `apps/backend/src/routes/ask.routes.ts:19-26`; `apps/backend/src/services/ask/askIntake.contract.ts:7-8`; `apps/backend/src/services/ask/attachments/attachmentPolicy.ts:10-65` | Modern phone cameras produce >10 MB photos and iOS defaults to HEIC. Mobile **must** resize/compress images and convert HEIC/HEIF → JPEG on-device before upload. |
| **Account Deletion (Store Requirement)** | `DELETE /api/users/account` and `POST /api/users/account/deactivate` already exist behind `authenticate`. | `[Code-traced]` `apps/backend/src/routes/user.routes.ts:108-109` | Satisfies Apple App Store Guideline 5.1.1(v) and Google Play account-deletion requirements once wired into the mobile Settings sheet. |
| **Database Workflow** | Root has no npm/pnpm workspaces (`apps/backend`, `apps/frontend`, `apps/workers` are separate). Prisma rule: edit `apps/backend/prisma/schema.prisma` directly and apply with `npx prisma db push` — **do not create migration files**. | `[Code-traced]` `CLAUDE.md:55-65` | Any schema changes for mobile (if needed) follow `schema.prisma` + `prisma db push` + `prisma generate` in `apps/backend` and `apps/workers`. |

---

## 3. Target Architecture (`apps/mobile/`)

```
contract-to-cozy/
├── packages/
│   └── ask-contracts/             # NEW (Phase 0): Shared Ask API & 33-block TypeScript contracts
│                                  # consumed by apps/frontend and apps/mobile (prevents drift)
├── apps/
│   ├── backend/                   # Existing Express API (Phase 0: native token return + FCM)
│   ├── workers/                   # Existing BullMQ workers (Phase 0: Android FCM delivery)
│   ├── frontend/                  # Existing Next.js web app
│   └── mobile/                    # NEW (Phase 1+): Expo SDK 52+ (Expo Dev Client)
│       ├── app/                   # Expo Router (file-based navigation)
│       │   ├── (auth)/            # Login, Register, Forgot Password, MFA TOTP / Recovery
│       │   └── (ask)/             # Single Ask-only surface + Settings modal/sheet
│       ├── src/
│       │   ├── api/               # Fetch/Axios client, Bearer + refresh queue, SecureStore
│       │   ├── ask/
│       │   │   ├── blocks/        # Native renderers mapped 1:1 to all 33 AskBlock types
│       │   │   ├── interactions/  # Pending interaction handlers (6 pendingKind flows)
│       │   │   └── workspaces/    # Inline workspaces (RecordEditor, Capture, Journeys, Intake)
│       │   ├── native/            # Camera/HEIC->JPEG, Speech-to-Text, Biometrics, Push
│       │   └── theme/             # Stripe-Craft design tokens (warm paper, forest, hairline)
│       ├── app.config.ts
│       └── eas.json
```

### Key Architectural Decisions
- **Expo Dev Client (not Expo Go):** Required because native speech-to-text (`expo-speech-recognition`), APNs/FCM native device tokens, and biometric Keychain/Keystore access require custom native code (`[Inferred]`).
- **Native Push Transport (Direct APNs + FCM vs. Expo Push):** Because `PushDevice`, `/api/push/devices`, and direct **APNs** delivery + dead-token disabling already exist on the shared `PUSH` channel (`[Code-traced]`), the recommended default is **keeping direct APNs and adding direct FCM** in `sendPushNotification.job.ts` (using `expo-notifications` `getDevicePushTokenAsync()` on the client). This avoids introducing a second push relay (Expo Push) and avoids building a separate Expo Push receipt-polling job to prune dead tokens. *(See Open Decisions if Expo Push is preferred instead.)*
- **Design System:** Carry over the web Ask Cozy **Stripe-Craft** tokens directly (warm paper `#FAF9F6`, surface `#FFFFFF`, deep forest `#0F3D2E`, hairline borders `#E5E7EB`, geometric sans typography, tabular numbers, no developer `Auto | List | Cards | Table` toggles).

---

## 4. Phased Implementation Roadmap

### Phase 0: Backend Native Readiness, Push Completion & Shared Contracts
**Goal:** Unblock native mobile auth, complete Android push delivery, and establish a single source of truth for Ask TypeScript contracts before writing mobile UI.

1. **Native-Client Auth & MFA Token Delivery (`apps/backend/`):**
   - Add an explicit, opt-in native client mode (e.g., `X-Client-Platform: mobile` header or dedicated native auth option — keeping browser responses cookie-only so web XSS token-exposure posture is unchanged) on:
     - `POST /api/auth/login` (`auth.controller.ts`)
     - `POST /api/auth/mfa/challenge` (`mfa.controller.ts`)
     - `POST /api/auth/mfa/challenge/recovery` (`mfa.controller.ts`)
   - When opted in by a native client, return `{ accessToken, refreshToken, expiresIn, user }` in JSON in addition to standard validation/audit logging.
   - Verify `POST /api/auth/refresh` rotates refresh tokens cleanly when called with `{ refreshToken }` in the request body and no cookies (`auth.controller.ts:95-115`).
   - Document and test that `Authorization: Bearer <token>` requests bypass CSRF (`csrf.middleware.ts:62-67`) while cookie-authenticated browser requests remain CSRF-protected.
   - Add unit/integration tests covering native login, MFA TOTP challenge, MFA recovery challenge, refresh rotation, and invalid/expired token rejection.

2. **Push Delivery Completion (`apps/backend/` + `apps/workers/`):**
   - Keep `PushDevice` (`schema.prisma:8101`), `GET/POST/DELETE /api/push/devices` (`push.routes.ts:65-71`), and the shared `PUSH` channel (which already runs `filterDeliveriesByAggregationPolicy` at `sendPushNotification.job.ts:106`).
   - Add **Android FCM** delivery (`apps/workers/src/lib/fcmClient.ts`) alongside `apnsClient.ts` in `sendPushNotification.job.ts`, querying both `IOS` and `ANDROID` active `PushDevice` rows and marking unregistered/invalid FCM tokens with `disabledAt` + `disabledReason: 'fcm_<reason>'`.
   - Audit `NotificationChannelConsent` (`schema.prisma:8040`, `evaluateHomeActionProactiveDelivery.job.ts:27`) to confirm native mobile devices respect per-category `PUSH` consent and quiet hours identically to web push.
   - If any schema adjustment is required, edit `apps/backend/prisma/schema.prisma`, apply with `npx prisma db push`, and run `npx prisma generate` in both `apps/backend` and `apps/workers` (no migration files).

3. **Shared Ask Contracts Package (`packages/ask-contracts/`):**
   - Extract the platform-agnostic Ask contract types (`AskBlock`, `AskAction`, `AskExecutionResponse`, `AskPendingWorkItem`, `AskClarification`, `AskIntakeView`, `AskWorkPage`, `AskSavedPage`, etc.) from `apps/frontend/src/features/ask/types.ts` into `packages/ask-contracts/` (or generate from a shared backend contract source) so `apps/frontend` and `apps/mobile` import the exact same definitions and cannot drift on FRD updates.
   - Document the `OPERATION_ACTION_IDS` rule (`askAnswerTrustPolicy.ts:118`): mobile handles UI presentation (sheets, haptics, camera) from existing allowlisted action contracts; any new server-emitted action ID must be added to `OPERATION_ACTION_IDS` and verified against answer-trust tests.

---

### Phase 1: Expo Dev Client Scaffold & Ask-Only Core Shell
**Goal:** Ship a runnable internal iOS + Android Dev Client build with complete auth/MFA, the Ask-only shell, and foundational rendering.

1. **Workspace & Build Setup (`apps/mobile/`):**
   - Initialize Expo SDK 52+ with TypeScript, Expo Router, TanStack React Query v5, `expo-secure-store`, `expo-local-authentication`, `expo-haptics`, and `eas.json` (`development`, `preview`, `production` profiles).
   - Configure Expo Dev Client builds (iOS Simulator + Android Emulator + physical device profiles).

2. **Authentication, MFA & Account Lifecycle:**
   - Login, Register, Forgot/Reset Password screens.
   - **MFA Challenge flow:** Handle `mfaRequired: true` → TOTP 6-digit code screen (`POST /api/auth/mfa/challenge`) + Recovery Code fallback (`POST /api/auth/mfa/challenge/recovery`).
   - Token storage in `expo-secure-store` (Keychain/Keystore), single-flight refresh interceptor on `401`, optional Face ID / Touch ID / Biometric app unlock.
   - Minimal **Account & Settings Sheet** (accessible from Ask header avatar): user profile, active property switcher, notification preferences/consent (`GET/PUT /api/ask/notification-settings/*`), sign-out (calling `DELETE /api/push/devices`), account deactivation (`POST /api/users/account/deactivate`), and permanent account deletion (`DELETE /api/users/account`).

3. **Ask-Only Core Shell & First Block Set:**
   - Single native Ask surface: Front Porch greeting + starter prompts, conversation thread, session history drawer (`GET /api/ask/sessions/recent`, pin/rename/archive/delete), sticky composer with attachment/camera trigger.
   - Foundational native block renderers:
     - `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`
     - `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY`
   - Graceful, explicit unimplemented-block card (reporting the missing block type in dev builds and showing a clean non-destructive notice in preview builds — never silently dropping data).

4. **On-Device Upload Pre-Processing:**
   - Before uploading to `POST /api/ask/attachments` or `POST /api/ask/properties/:propertyId/intake/files`, run `expo-image-manipulator` to:
     - Convert iOS **HEIC / HEIF** photos to **JPEG** (`image/jpeg`),
     - Resize/compress images to stay safely below `ASK_INTAKE_MAX_BYTES` (10 MB) and avoid memory pressure on `multer.memoryStorage()`.

---

### Phase 2+: Complete Ask Renderer Matrix & Inline Workspaces
**Goal:** Achieve full Ask parity on mobile, tracked not by an arbitrary block count, but by **% of Ask operations fully usable end-to-end on mobile** (read + interactive write/confirm flows).

#### A. All 33 `AskBlock` Types (`apps/frontend/src/features/ask/types.ts:130-220`)

| Wave | Block Types (Exact `type` Discriminators) | Count | Primary Native UX Pattern |
|---|---|---|---|
| **Wave 2A — Core & Structural** | `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`, `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY` *(from Phase 1)* + `METRIC_ROW`, `ASSUMPTIONS`, `LIMITATION`, `CAPABILITY_LIST`, `RELATED_RECORDS`, `OUTPUT_ARTIFACTS` | 12 | Stripe-Craft cards, 2-col metric strips, collapsible disclosures, native share/download for artifacts |
| **Wave 2B — Tables, Timelines & Guidance** | `TABLE`, `TIMELINE`, `TASK_GUIDE`, `WORKFLOW_PROGRESS`, `PROGRESS`, `PRIORITY_LIST`, `ENVIRONMENT_REPORT` | 7 | Responsive stacked/scrollable tables (no dev view toggles), step cards, interactive checklists |
| **Wave 2C — Comparisons, Charts & Lifespan** | `COMPARISON`, `SCENARIO_COMPARISON`, `LIFESPAN`, `TREND_CHART`, `INSIGHT_BOARD` | 5 | Horizontal snap-scroll comparison cards, native SVG/Skia charts (`react-native-gifted-charts` or `victory-native`), lifespan progress bars |
| **Wave 2D — Proactive, Decisions & Monitors** | `PROACTIVE_INSIGHT`, `MONITOR`, `CHANGE_SUMMARY`, `DECISION_PROGRESS`, `DECISION_TRACE`, `OUTCOME_SUMMARY`, `PREFERENCE_REFERENCE`, `RECOMMENDATION_CHANGE`, `WHY_NOW` | 9 | Disposition actions (`DISMISS`/`REMIND_LATER`/`ALREADY_HANDLED`), monitor pause/resume controls, decision audit trails |
| **Total** | | **33** | **100% of `AskBlock` union covered** |

#### B. All 6 Pending Interaction Flows & Inline Workspaces
Write and multi-step flows live outside `AskBlock` (`[Code-traced]` `types.ts:531-535`, `components/ask/`):
1. **Pending Interaction Kinds (`AskPendingWorkItem.pendingKind`):**
   - `CLARIFICATION` (option buttons with `optionId` + optional free text → `POST /api/ask/executions/:id/clarifications`)
   - `PROPERTY_SELECTION` (property picker → `POST /api/ask/executions/:id/property`)
   - `ENTITY_SELECTION` (target selector → `GET /api/ask/target-selectors/:selectorId`)
   - `CONTEXT_CAPTURE` (inline structured capture → `POST /api/ask/executions/:id/captures`)
   - `CONFIRMATION` (review + edit + confirm/cancel → `/confirm`, `/confirm/edit`, `/cancel`)
   - `COMMAND_RECOVERY` (retry/cancel recovery)
2. **Inline Workspaces:**
   - **`RecordEditor`** — Create/edit inventory items, warranties, policies, rooms, maintenance tasks inline with native pickers (date, currency, category chips) and review-before-save.
   - **`CaptureCards` / `ConversationalCapture`** — Guided multi-field and area capture flows.
   - **`GuidanceJourneyWorkspace`** — Step-by-step guided homeowner journeys.
   - **File Intake Review & Promotion** — Disclosure consent (`ASK_INTAKE_DISCLOSURES`), candidate field review (`CONFIRM` / `CORRECT` / `REJECT`), and promotion (`/api/ask/properties/:propertyId/intake/*`).
   - **Candidate Homes Comparison** — Buyer candidate home flows (`/api/ask/candidates/*`).

#### C. Progress Metric
Track release readiness using a living coverage table derived from the backend Ask operation registry:
- **KPI:** `Mobile Usable Ask Ops (%) = (Ops with all emitted blocks + pending interactions + inline workspaces implemented & verified on iOS + Android) / (Total active homeowner Ask ops)`
- Target milestones: **≥40%** (Internal Alpha after Wave 2A+2B + Clarification/Confirmation), **≥80%** (Closed Beta after Wave 2C + `RecordEditor` + Intake), **≥95%** (Store Release Candidate after Wave 2D + Journeys).

---

### Phase 3: Native Device Capabilities & Offline Read Cache
1. **Push Notifications & Deep Linking:**
   - Request OS notification permission on an explicit homeowner opt-in prompt (not cold launch), register native APNs/FCM token via `POST /api/push/devices`, and unregister on sign-out via `DELETE /api/push/devices`.
   - Deep-link notification taps directly into the target Ask execution/session (`Universal Links` on iOS, `App Links` on Android).
2. **Native Voice Input (Speech-to-Text):**
   - Integrate `expo-speech-recognition` (requires Expo Dev Client) into the Ask composer mic button with live partial transcripts and iOS `NSSpeechRecognitionUsageDescription` / `NSMicrophoneUsageDescription` + Android `RECORD_AUDIO` permissions.
3. **Camera & Document Scanning:**
   - Direct camera capture + photo library + PDF document picker (`expo-document-picker`) feeding the Phase 1 resize + HEIC→JPEG pipeline into Ask attachments and intake.
4. **Offline Read Cache:**
   - Persist TanStack Query cache via `react-native-mmkv` so recent Ask conversations, home summary, and saved artifacts remain readable offline with a clear offline banner (write actions disabled while offline; no speculative offline mutation queue in v1).

---

### Phase 4: EAS Build, EAS Update (OTA Policy) & Store Submission
1. **EAS Build Profiles (`eas.json`):**
   - `development` (Dev Client, internal distribution), `preview` (TestFlight / Play Internal Testing), `production` (App Store / Play Store with auto-incremented build numbers).
2. **EAS Update (OTA) Policy:**
   - **Runtime Version Policy:** Use `runtimeVersion: { policy: "fingerprint" }` (or explicit `appVersion` bumped on every native dependency change) so JS bundles never load against incompatible native binaries (`[Inferred]`).
   - **Store Compliance Boundary:** OTA updates are strictly limited to JS/UI bug fixes, Ask block rendering updates, and copy/style tweaks. Any new native permission, SDK upgrade, or material change to app purpose requires a full binary submission through Apple/Google review (`[Inferred]`).
3. **Store Review Checklist:**
   - **Apple App Store:** Guideline 5.1.1(v) in-app account deletion wired to `DELETE /api/users/account`, Privacy Nutrition Labels (camera, mic, push token, Gemini AI processing disclosure matching `ASK_INTAKE_DISCLOSURES`), demo homeowner credentials for Apple review (including MFA test notes if enabled).
   - **Google Play:** Data Safety form, Play App Signing, closed testing track requirement for personal developer accounts (if applicable) (`[Inferred]`).

---

## 5. Open Decisions

| # | Decision | Recommended Default | Why It Must Be Confirmed Before Building |
|---|---|---|---|
| 1 | **Mobile Scope vs. Ask-Only Rule** | **Strict Ask-only surface + minimal Settings sheet** (no tabs, no WebView) | Matches standing Ask-only homeowner product rules; adding tabs would diverge web and mobile UX. |
| 2 | **Shared Ask Types Strategy** | **`packages/ask-contracts/`** workspace package imported by both `apps/frontend` and `apps/mobile` | Copying `features/ask/types.ts` will drift on the next FRD bump; alternative is OpenAPI/JSON-Schema codegen from backend. |
| 3 | **Push Transport for Android** | **Direct FCM alongside existing direct APNs** (reusing `PushDevice` + `sendPushNotification.job.ts`) | Avoids Expo Push relay and receipt-polling job; alternative is switching both iOS & Android to Expo Push + scheduled receipt polling. |
| 4 | **Role Scope** | **Homeowner-only** (no Provider portal in mobile v1) | Aligns with "single-user homes, owner first" direction. |

---

## 6. Audit Methodology Compliance Notes

Applied [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md):
- **§1 Evidence labels:** All current-state claims explicitly tagged `[Code-traced]`, `[Executed]`, or `[Inferred]`.
- **§2 Sibling-branch check:** Checked `login`, `mfa/challenge`, and `mfa/challenge/recovery` together (all three omit JSON tokens); checked `sendPushNotification.job.ts` for both `IOS` and `ANDROID` (only `IOS` is currently queried).
- **§5 Governing docs:** Checked `CLAUDE.md` (`db push` rule, `AUDIT_METHODOLOGY.md` requirement) and Ask-only product direction before listing open decisions.
- **§7 Adversarial & absolute-language pass:** Executed grep check for unsupported absolutes across the finished document before finalizing.
