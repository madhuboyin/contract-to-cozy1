# Contract to Cozy — iOS & Android Mobile App Implementation Plan

> **Document Class:** Target-Architecture & Implementation Plan (`docs/architecture/`)
> **Audit Standard:** Verified against [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md)
> **Status:** Revised v6 — Closes the final push-consent endpoint & web-fallback gaps: dedicated `GET/PUT /api/push/consent` endpoint (`category: 'ALL', channel: 'PUSH'`) leaving web notification settings & `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` byte-for-byte unchanged, explicit v1 out-of-scope note for native push quiet hours, named `/dashboard/ask` query params (`sessionId`, `executionId`), and explicit optional `returnUrl` handling on `/login` for signed-out deep links.
> **Target Audience:** Homeowners only (defaulting to the standing "single-user homes, owner first" direction; see Open Decisions).

---

## Verification & Evidence Labels

Per [`AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md) §1, every factual claim about the current repository is labeled:
- **`[Code-traced]`** — Verified by direct inspection of source files and line numbers cited below; not executed against a live runtime.
- **`[Executed]`** — Observed from a shell command run against the workspace.
- **`[Inferred]`** — Extrapolated from conventions or external platform constraints (e.g., Apple App Store / Google Play / Expo SDK behavior).

---

## 1. Executive Summary & Product Direction

Contract to Cozy will build native **iOS and Android** apps in a new **`apps/mobile/`** workspace using **React Native + Expo (Expo Dev Client)**, pinning the **current stable Expo SDK at Phase 1 kickoff**, backed by the existing Express/Prisma API (`apps/backend/`) and BullMQ worker (`apps/workers/`).

### Standing Product Rules & Existing Client Protection
1. **Zero impact on existing clients:** All Phase 0 backend, schema, worker, and web changes must preserve existing behavior for the **Next.js web app**, **installed PWA**, and the **existing native SwiftUI iOS app** (`apps/ios/ContractToCozy`, `[Code-traced]`). See §5 **No-Impact Guarantees**.
2. **Ask is the sole homeowner interface:** Mobile does **not** recreate legacy desktop tabs (`Home Pulse`, `Inventory`, `Binder`) and does **not** embed a WebView to desktop calculator pages.
3. **Everything stays inline in Ask:** Calculators (such as `PROPERTY_TAX_APPEAL_COMMAND`, refinance modeling, ownership-cost breakdowns, and upgrade planning) are already operated through Ask; mobile renders them natively via Ask blocks and inline workspaces.
4. **Minimal shell chrome:** The mobile app is a **single native Ask surface** (Front Porch / conversation stream, session history drawer, property switcher, composer) plus a minimal **Account & Settings sheet** (profile, MFA status, notification consent/preferences, sign-out, account deactivation/deletion).

### Honest Readiness Assessment
Direct code inspection shows two large foundational workstreams are **not** ready for native mobile today:
1. **Native authentication, MFA & mobile-safe refresh** — `POST /api/auth/login`, `POST /api/auth/mfa/challenge`, and `POST /api/auth/mfa/challenge/recovery` set `httpOnly` cookies and return **no tokens** in JSON, and `POST /api/auth/refresh` performs strict in-place token rotation with no grace window (`TOKEN_REPLAY_DETECTED`) (`[Code-traced]`).
2. **Ask UI renderer & inline workspaces** — The web Ask UI spans **33 `AskBlock` types**, **6 pending interaction kinds**, and multiple interactive inline workspaces across **~44k lines** (`44,042` lines under `apps/frontend/src/components/ask` and `apps/frontend/src/features/ask`, `[Executed]`). Translating this cleanly to React Native is the largest engineering investment in the project.

---

## 2. Verified Current-State Audit of the Codebase

| Area | Current State in Repo | Evidence & Code Citations | Mobile Impact |
|---|---|---|---|
| **Existing Native SwiftUI iOS App** | `apps/ios/ContractToCozy` (+ `apps/ios/DEPLOYMENT.md`) is an existing native SwiftUI app. `APIClient.swift` signs in via the **cookie + CSRF flow** (`HTTPCookieStorage.shared`, `GET /api/csrf-token`, `X-CSRF-Token` on writes, `/api/auth/login`, `/api/auth/me`, `/api/auth/logout`) and does not call `/api/auth/refresh`. | `[Code-traced]` `apps/ios/ContractToCozy/ContractToCozy/Services/APIClient.swift:37-160`; `apps/ios/DEPLOYMENT.md` | Must remain working untouched until an explicit cutover/replacement decision. Needs its own cookie + CSRF + `/api/auth/me` regression test. Bundle ID & `PushDevice` deduplication must be decided before shipping Expo iOS. |
| **Backend Route Surface** | **129** `.ts` route modules in `apps/backend/src/routes/`. | `[Executed]` `ls apps/backend/src/routes/*.ts \| wc -l` → `129` | Full REST surface exists; mobile targets `/api/auth/*`, `/api/users/*`, `/api/push/*`, `/api/properties/*`, and `/api/ask/*`. |
| **Login & MFA Token Delivery** | `AuthController.login`, `verifyMfaChallenge`, and `verifyMfaRecoveryChallenge` call `setAuthCookies()` (`httpOnly: true`, `sameSite: 'strict'`) and return `{ sessionEstablished: true, user }` — **no tokens in JSON**. Note: `POST /api/auth/refresh` already returns `{ success: true, data: result }` (including tokens) to callers today. | `[Code-traced]` `apps/backend/src/controllers/auth.controller.ts:52-77, 112`; `apps/backend/src/controllers/mfa.controller.ts:57-89`; `apps/backend/src/utils/authCookies.util.ts:74-103` | **Phase 0 Blocker.** Native mobile requires explicit JSON access + refresh token issuance on login and both MFA challenge endpoints, gated so browser and Swift cookie responses stay identical to today. |
| **Strict Refresh Rotation & Bearer/CSRF** | `getAccessTokenFromRequest()` accepts `Authorization: Bearer <token>`, `AuthController.refreshToken()` reads `req.body.refreshToken`, and CSRF middleware skips Bearer requests. `AuthService.refreshToken()` swaps `RefreshTokenSession.tokenHash` in place with no grace window — presenting the prior token throws `401 TOKEN_REPLAY_DETECTED`. | `[Code-traced]` `apps/backend/src/utils/authCookies.util.ts:116-145`; `apps/backend/src/controllers/auth.controller.ts:95-115`; `apps/backend/src/middleware/csrf.middleware.ts:62-67`; `apps/backend/src/services/auth.service.ts:441-473`; `apps/backend/prisma/schema.prisma:2627-2643` | **Phase 0 Design Decision.** Scope a 30–60s idempotent reuse grace window **strictly to native mobile sessions** (via nullable `clientType` on `RefreshTokenSession`), leaving cookie/web sessions on strict rotation unchanged. |
| **Native Push & Consent Enforcement** | `PushDevice` (`IOS \| ANDROID`), `NotificationChannelConsent`, and `GET/POST/DELETE /api/push/devices` exist. `sendPushNotificationJob` shares `PUSH`, applies `filterDeliveriesByAggregationPolicy`, delivers to `IOS` via direct **APNs** (`APNS_*`), disables dead iOS tokens, and early-returns if `!webPushOn && !apnsOn`. Currently: (a) it queries only `platform: 'IOS'`; (b) `sendPushNotificationJob` has no `NotificationChannelConsent` check; (c) `NotificationDelivery` has no `category` and parent `Notification` only has `type: String`; (d) `PUT /api/ask/notification-settings/consents/:category` hardcodes `channel: 'EMAIL'` and refuses non-consent-required categories, `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS = ['EMAIL']`, and `GET /api/ask/notification-settings` lists `PUSH` under `unavailableChannels`; and (e) quiet hours are stored on email preference rows (`GLOBAL / ALL / EMAIL`). | `[Code-traced]` `apps/backend/prisma/schema.prisma:7909, 7942-7960, 8040, 8082, 8101-8125`; `apps/backend/src/routes/push.routes.ts:56-71`; `apps/workers/src/jobs/sendPushNotification.job.ts:106-230`; `apps/backend/src/services/ask/askNotificationSettings.service.ts:90-166`; `apps/backend/src/productFramework/notificationPolicy.contract.ts:14` | **Zero-Impact Rule:** Do **not** widen `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` or alter web `GET /api/ask/notification-settings`. Add a dedicated **`GET/PUT /api/push/consent`** endpoint writing `{ category: 'ALL', channel: 'PUSH' }`, check that row on **native `PushDevice` sends only** (leaving web push untouched), mark native push quiet hours **out of scope for v1**, update the `!webPushOn && !apnsOn && !fcmOn` guard, and keep `FCM_DELIVERY_ENABLED=false` until Expo registers Android tokens. |
| **Ask Block, Interaction & Shared-Type Coupling** | **33** `AskBlock` union variants, **6** `pendingKind` values, and inline workspaces (`RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, intake review/promotion, candidate comparison) across **~44k lines** (`44,042`) of Ask `.tsx`. `apps/frontend/src/features/ask/types.ts` is a hand-kept mirror of backend contracts and imports `CaptureInputSchema` from `@/components/property-context/featureContextTypes`. | `[Code-traced]` `apps/frontend/src/features/ask/types.ts:130-220, 531-535, 929`; `[Executed]` `find apps/frontend/src/components/ask apps/frontend/src/features/ask -name "*.tsx" -exec cat {} + \| wc -l` → `44,042` | Stage contract sync to avoid touching web code in Phase 0: generate into `apps/mobile` only first + CI diff check against `apps/frontend/src/features/ask/types.ts`; replace the frontend copy only after zero diff and a passing `next build`. |
| **Docker Build Context & Repo Layout** | Root has no npm/pnpm workspaces. `Makefile` builds images with per-app Docker contexts (`./apps/frontend`, `./apps/backend`). | `[Code-traced]` `Makefile:43, 49` | A sibling `packages/` directory outside `./apps/frontend` will not build in Docker unless Docker build contexts & Dockerfiles move to the repo root, OR types are generated into each app. |
| **Answer-Trust Validator Coupling** | `OPERATION_ACTION_IDS` allowlists action IDs per `AskOperationId`; unallowlisted action IDs are stripped by the answer-trust validator. | `[Code-traced]` `apps/backend/src/services/ask/askAnswerTrustPolicy.ts:118, 604` | Mobile interprets existing allowlisted action contracts locally; any new server-emitted action ID must be registered in `OPERATION_ACTION_IDS`. |
| **File & Photo Uploads** | `ask.routes.ts` uses `multer.memoryStorage()` with a 10 MB cap. Accepted formats differ by endpoint: intake accepts `PDF, JPEG, PNG, WEBP`, while chat attachments accept `PDF, JPEG, PNG, HEIC, HEIF` (no `WEBP`), and `canConvertHeic` is not set to `true` in production (HEIC is rejected today). | `[Code-traced]` `apps/backend/src/routes/ask.routes.ts:19-26`; `apps/backend/src/services/ask/askIntake.contract.ts:7-8`; `apps/backend/src/services/ask/attachments/attachmentPolicy.ts:6-65`; `apps/backend/src/services/ask/attachments/attachment.service.ts:72` | On-device conversion to **JPEG (`image/jpeg`)** is **required** for phone camera photos; `WEBP` is not a safe common output format. |
| **Deep Linking & Account Deletion** | `DELETE /api/users/account` and `POST /api/users/account/deactivate` exist behind `authenticate`. `apps/frontend/public/.well-known/` and `/app/ask/*` do not exist yet; web Ask lives at `/dashboard/ask` and reads `sessionId` and `executionId` query params (`AskRoutePage.tsx:6-7, 51-52`). `apps/frontend/middleware.ts:17` matches static files via `PUBLIC_FILE_PATH_REGEX` (requires an extension), which `apple-app-site-association` lacks, and `middleware.ts:242-247` redirects unauthenticated users to plain `/login` without a return-URL param today. | `[Code-traced]` `apps/backend/src/routes/user.routes.ts:108-109`; `apps/frontend/middleware.ts:17, 242-247`; `apps/frontend/src/app/(dashboard)/dashboard/ask/AskRoutePage.tsx:6-7, 51-52`; `[Executed]` `ls apps/frontend/public/.well-known` → missing; `apps/frontend/src/app/app` missing | Account deletion is ready to wire into Settings. Universal Links require a `middleware.ts` exemption + `next.config` `Content-Type: application/json` header, scoped to `/app/ask/*`, plus an additive `/app/ask/*` → `/dashboard/ask` redirect forwarding `sessionId`/`executionId` and an optional same-origin `returnUrl` param on `/login`. |
| **Database Workflow** | Prisma rule: edit `apps/backend/prisma/schema.prisma` directly and apply with `npx prisma db push` — **no migration files**. | `[Code-traced]` `CLAUDE.md:55-65` | All new `RefreshTokenSession` columns must be **nullable** so `prisma db push` is strictly additive and existing web + Swift clients keep working against the schema. |

---

## 3. Target Architecture (`apps/mobile/`)

```
contract-to-cozy/
├── scripts/
│   └── sync-ask-contracts.ts      # NEW (Phase 0, Staged Option A): Generates platform-agnostic Ask
│                                  # contracts into apps/mobile first + CI diff check vs apps/frontend
├── apps/
│   ├── backend/                   # Existing Express API (Phase 0: native auth/MFA + native-only grace window)
│   ├── workers/                   # Existing BullMQ workers (Phase 0: Android FCM + native-only consent gate)
│   ├── frontend/                  # Existing Next.js web app (Phase 3: .well-known + middleware exemption)
│   ├── ios/                       # Existing native SwiftUI app (untouched in Phase 0; cutover in Open Decisions)
│   └── mobile/                    # NEW (Phase 1+): Expo (current stable SDK at kickoff, Dev Client)
│       ├── app/                   # Expo Router (file-based navigation)
│       │   ├── (auth)/            # Login, Register, Forgot Password, MFA TOTP / Recovery
│       │   └── (ask)/             # Single Ask-only surface + Settings modal/sheet
│       ├── src/
│       │   ├── api/               # HTTP client, Bearer + single-flight refresh, SecureStore
│       │   ├── ask/
│       │   │   ├── contracts/     # Generated Ask contracts (from backend source of truth)
│       │   │   ├── blocks/        # Native renderers for the 33 AskBlock types
│       │   │   ├── interactions/  # Pending interaction handlers (6 pendingKind flows)
│       │   │   └── workspaces/    # Inline workspaces (RecordEditor, Capture, Journeys, Intake)
│       │   ├── native/            # Camera/JPEG pipeline, Speech-to-Text, Biometrics, Push
│       │   └── theme/             # Stripe-Craft design tokens (warm paper, forest, hairline)
│       ├── app.config.ts
│       └── eas.json
```

### Key Architectural Decisions
- **Expo Dev Client (not Expo Go):** Required because native speech-to-text (`expo-speech-recognition`), native APNs/FCM device tokens, and hardware-gated Keychain/Keystore access require custom native code (`[Inferred]`).
- **Native Push Transport (Direct APNs + FCM):** Reuses existing `PushDevice`, `/api/push/devices`, and direct **APNs** delivery on the shared `PUSH` channel by adding direct **FCM** in `sendPushNotification.job.ts` (using `expo-notifications` `getDevicePushTokenAsync()`), while leaving the web-push branch untouched.
- **Design System:** Carry over the web Ask Cozy **Stripe-Craft** tokens directly (warm paper `#FAF9F6`, surface `#FFFFFF`, deep forest `#0F3D2E`, hairline borders `#E5E7EB`, geometric sans typography, tabular numbers, no developer `Auto | List | Cards | Table` toggles).

---

## 4. Phased Implementation Roadmap

### Phase 0: Backend Native Readiness, Push Completion & Staged Contracts (Zero Impact on Existing Clients)
**Goal:** Unblock native mobile auth, Android push, and shared Ask contracts while keeping Web, PWA, and Swift iOS behavior unchanged.

1. **Native-Client Auth, MFA & Native-Only Refresh Grace Window (`apps/backend/`):**
   - **Native token return (Bearer-only):** Gate JSON token issuance on `POST /api/auth/login`, `POST /api/auth/mfa/challenge`, and `POST /api/auth/mfa/challenge/recovery` on the **`X-Client-Platform: mobile` header** (the header is the sole gate — acceptable because it reveals nothing to a caller without valid credentials or an MFA challenge token). When this header is present, **skip `setAuthCookies()`** so `MOBILE_NATIVE` sessions are strictly Bearer-only (preventing React Native's iOS system cookie store from quietly holding a second session alongside the Bearer token, `[Inferred]`). Keep CORS `allowedHeaders` unchanged for web origins, and preserve today's cookie-only login/MFA response for browser and Swift clients (noting `/api/auth/refresh` already returns tokens in JSON at `auth.controller.ts:112`).
   - **Additive schema update:** Add a **nullable** `clientType` column (e.g., `'MOBILE_NATIVE' | null`) to `RefreshTokenSession` (`schema.prisma:2627`), set only by the native login/MFA path, and apply via `npx prisma db push` + `npx prisma generate` (no migration file). Existing web and Swift sessions leave `clientType = null`.
   - **Native-only idempotent grace window (Redis failure fallback):** Cookie/web refresh (`clientType !== 'MOBILE_NATIVE'`) **never touches Redis** and keeps today's strict rotation unchanged. For `MOBILE_NATIVE` sessions only, when `/api/auth/refresh` rotates a token, store the rotated `{ accessToken, refreshToken }` pair in a short-lived encrypted Redis cache (30–60s TTL) keyed by `sessionId + previousTokenHash`. An in-window retry presenting the previous token returns that **same** rotated pair (idempotent — does not re-rotate or invalidate the token delivered by the first response). **If Redis is unavailable**, catch and log the error and **fall back to strict rotation** so a Redis outage never breaks auth. Any replay after the window expires still increments `securityTokenReuseTotal` and returns `401 TOKEN_REPLAY_DETECTED`.
   - **Tests:** Automated tests covering (a) native login (no `Set-Cookie` header), MFA TOTP, MFA recovery, Bearer CSRF bypass, *"response lost after server rotated"* (in-window retry returns same pair; post-window replay fails with `TOKEN_REPLAY_DETECTED`), and Redis-down fallback to strict rotation; (b) **web regression test** confirming strict rotation on `clientType = null` (`client.ts:840`) without touching Redis; and (c) **backend integration test replaying the Swift iOS request sequence** (`POST /api/auth/login` cookies + `GET /api/csrf-token` + `X-CSRF-Token` write + `GET /api/auth/me` — no Xcode test target required).

2. **Push Delivery Completion & Native-Only Consent Gate (`apps/backend/`, `apps/workers/`, `infrastructure/`):**
   - **Android FCM delivery:** Add `apps/workers/src/lib/fcmClient.ts` mirroring `apnsClient.ts` (`FCM_DELIVERY_ENABLED`, Firebase service-account secret in workers' k8s config). Keep **`FCM_DELIVERY_ENABLED=false`** until Expo registers Android tokens. Update the early-return guard in `sendPushNotification.job.ts:116-118` from `if (!webPushOn && !apnsOn)` to **`if (!webPushOn && !apnsOn && !fcmOn)`** (so an Android-only environment does not skip deliveries as disabled), widen the `PushDevice` query to include `ANDROID` alongside `IOS` without modifying the web-push branch (`sendPushNotification.job.ts:145-152`), and disable dead FCM tokens (`disabledAt`, `disabledReason: 'fcm_<reason>'`).
   - **Dedicated native push-consent endpoint & worker gate:** Because `PUT /api/ask/notification-settings/consents/:category` hardcodes `channel: 'EMAIL'`, `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` is `['EMAIL']`, and `GET /api/ask/notification-settings` lists `PUSH` under `unavailableChannels` (`askNotificationSettings.service.ts:90-166`), **do not widen the shared email channel list or alter web notification settings**. Instead, add a dedicated authenticated endpoint **`GET/PUT /api/push/consent`** (body `{ granted: boolean }`) that reads/writes/revokes a single `NotificationChannelConsent` row with **`category: 'ALL', channel: 'PUSH'`**. In `sendPushNotification.job.ts`, leave existing web-push delivery (`PushSubscription`) completely untouched and gate **native `PushDevice` sends only** on an active `{ category: 'ALL', channel: 'PUSH' }` consent row. **Native push quiet hours are out of scope for v1** (deferred until push has its own preference rows rather than coupling to the `GLOBAL / ALL / EMAIL` preference row).

3. **Staged Shared Ask Contracts Sync (`scripts/sync-ask-contracts.ts`):**
   - **Stage 1 (Phase 0 — zero web edits):** Generate platform-agnostic Ask contract types from backend definitions into `apps/mobile/src/ask/contracts/` only, and add a CI check that compares them against `apps/frontend/src/features/ask/types.ts` and reports any drift (non-destructive).
   - **Stage 2 (Post-Phase 0, gated on zero diff):** The **mobile lead / Ask contract owner** reconciles any drift between backend contracts and `apps/frontend/src/features/ask/types.ts` (including extracting `CaptureInputSchema` at `types.ts:929`), then replaces the frontend copy once the CI diff is zero and `cd apps/frontend && npm run build` passes.
   - Document the `OPERATION_ACTION_IDS` rule (`askAnswerTrustPolicy.ts:118`).

---

### Phase 1: Expo Dev Client Scaffold & Ask-Only Core Shell
**Goal:** Ship a runnable internal iOS + Android Dev Client build with complete auth/MFA, the Ask-only shell, and foundational rendering.

1. **Workspace & Build Setup (`apps/mobile/`):**
   - Initialize Expo using the **current stable Expo SDK at kickoff** with TypeScript, Expo Router, TanStack React Query v5, `expo-secure-store`, `expo-local-authentication`, `expo-haptics`, and `eas.json` (`development`, `preview`, `production` profiles).
   - Configure Expo Dev Client builds (iOS Simulator, Android Emulator, and physical device profiles).

2. **Authentication, MFA, Biometrics & Account Lifecycle:**
   - Login, Register, Forgot/Reset Password screens.
   - **MFA Challenge flow:** Handle `mfaRequired: true` → TOTP 6-digit code screen (`POST /api/auth/mfa/challenge`) + Recovery Code fallback (`POST /api/auth/mfa/challenge/recovery`).
   - **Token storage & biometric unlock:** Store the refresh token in `expo-secure-store`. When the user opts in to Face ID / Touch ID / Biometric unlock, store the refresh token with **`requireAuthentication: true`** (OS Keychain/Keystore hardware gating, not just a UI lock screen), with a single-flight refresh interceptor on `401`.
   - Minimal **Account & Settings Sheet** (from Ask header avatar): profile, active property switcher, push consent toggle (`GET/PUT /api/push/consent`) + email notification preferences (`GET/PUT /api/ask/notification-settings/*`), sign-out (`DELETE /api/push/devices`), account deactivation (`POST /api/users/account/deactivate`), and permanent account deletion (`DELETE /api/users/account`).

3. **Ask-Only Core Shell & First Block Set:**
   - Single native Ask surface: Front Porch greeting + starter prompts, conversation thread, session history drawer (`GET /api/ask/sessions/recent`, pin/rename/archive/delete), sticky composer with attachment/camera trigger.
   - Foundational native block renderers: `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`, `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY`.
   - Explicit unimplemented-block notice card (reporting the missing block type in dev builds and showing a clean non-destructive notice in preview builds).

4. **On-Device Upload Pre-Processing (Required JPEG Pipeline):**
   - Before uploading any photo to `POST /api/ask/attachments` or `POST /api/ask/properties/:propertyId/intake/files`, run `expo-image-manipulator` to **always output `image/jpeg`** (converting iOS HEIC/HEIF and avoiding WEBP) and resize/compress below `ASK_INTAKE_MAX_BYTES` (10 MB).

---

### Phase 2+: Complete Ask Renderer Matrix & Inline Workspaces
**Goal:** Reach mobile parity across Ask operations, tracked by **% of active homeowner Ask operations usable end-to-end on mobile** (read + interactive write/confirm flows).

#### A. Target Coverage of All 33 `AskBlock` Types (`apps/frontend/src/features/ask/types.ts:130-220`)

| Wave | Block Types (Exact `type` Discriminators) | Count | Primary Native UX Pattern |
|---|---|---|---|
| **Wave 2A — Core & Structural** | `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`, `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY` *(from Phase 1)* + `METRIC_ROW`, `ASSUMPTIONS`, `LIMITATION`, `CAPABILITY_LIST`, `RELATED_RECORDS`, `OUTPUT_ARTIFACTS` | 12 | Stripe-Craft cards, 2-col metric strips, collapsible disclosures, native share/download for artifacts |
| **Wave 2B — Tables, Timelines & Guidance** | `TABLE`, `TIMELINE`, `TASK_GUIDE`, `WORKFLOW_PROGRESS`, `PROGRESS`, `PRIORITY_LIST`, `ENVIRONMENT_REPORT` | 7 | Responsive stacked/scrollable tables (no dev view toggles), step cards, interactive checklists |
| **Wave 2C — Comparisons, Charts & Lifespan** | `COMPARISON`, `SCENARIO_COMPARISON`, `LIFESPAN`, `TREND_CHART`, `INSIGHT_BOARD` | 5 | Horizontal snap-scroll comparison cards, native SVG/Skia charts (`react-native-gifted-charts` or `victory-native`), lifespan progress bars |
| **Wave 2D — Proactive, Decisions & Monitors** | `PROACTIVE_INSIGHT`, `MONITOR`, `CHANGE_SUMMARY`, `DECISION_PROGRESS`, `DECISION_TRACE`, `OUTCOME_SUMMARY`, `PREFERENCE_REFERENCE`, `RECOMMENDATION_CHANGE`, `WHY_NOW` | 9 | Disposition actions (`DISMISS`/`REMIND_LATER`/`ALREADY_HANDLED`), monitor pause/resume controls, decision audit trails |
| **Goal Total** | | **33** | **Target: full `AskBlock` union coverage** |

#### B. All 6 Pending Interaction Flows & Inline Workspaces
Write and multi-step flows live outside `AskBlock` (`[Code-traced]` `types.ts:531-535`, `components/ask/`):
1. **Pending Interaction Kinds (`AskPendingWorkItem.pendingKind`):** `CLARIFICATION`, `PROPERTY_SELECTION`, `ENTITY_SELECTION`, `CONTEXT_CAPTURE`, `CONFIRMATION`, `COMMAND_RECOVERY`.
2. **Inline Workspaces:** `RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, File Intake Review & Promotion (`ASK_INTAKE_DISCLOSURES`), Candidate Homes Comparison.

#### C. Progress Metric, Denominator & Ownership
- **Authoritative Denominator:** Generated from the backend Ask operation registry / Explore-with-Cozy capability inventory script (active homeowner ops only), checked into `apps/mobile/docs/mobile-op-coverage.json`.
- **Ownership:** Mobile lead (or PR author adding a new homeowner Ask op) updates the coverage manifest alongside each renderer wave; CI reports current coverage %.
- **Target Milestones:** **≥40%** (Internal Alpha after Wave 2A+2B + Clarification/Confirmation), **≥80%** (Closed Beta after Wave 2C + `RecordEditor` + Intake), **≥95%** (Store Release Candidate after Wave 2D + Journeys).

---

### Phase 3: Native Device Capabilities, Deep-Link Hosting & Offline Read Cache
1. **Push Notifications & Deep Linking (Explicit Web Changes Required):**
   - Request OS notification permission on an explicit homeowner opt-in prompt (not cold launch), register native APNs/FCM token via `POST /api/push/devices`, **grant push consent via `PUT /api/push/consent` (`{ granted: true }` → writes `{ category: 'ALL', channel: 'PUSH' }`)** so the native consent gate allows pushes at launch, and unregister on sign-out via `DELETE /api/push/devices`.
   - **Web app changes for Universal Links & App Links:**
     - Add `apps/frontend/public/.well-known/apple-app-site-association` and `apps/frontend/public/.well-known/assetlinks.json`.
     - Add an **explicit exemption** in `apps/frontend/middleware.ts` for `/.well-known/apple-app-site-association` (it has no file extension and does not match `PUBLIC_FILE_PATH_REGEX` at line 17, so without an exemption it falls into auth middleware / login redirect, which Apple's crawler refuses to follow).
     - Add a `Content-Type: application/json` header rule for `/.well-known/apple-app-site-association` in `apps/frontend/next.config.*`.
     - **Add `/app/ask/*` → `/dashboard/ask` web fallback redirect & optional `/login` return path:** Because web Ask lives at `/dashboard/ask` and reads **`sessionId`** and **`executionId`** query params (`AskRoutePage.tsx:6-7, 51-52`), add an additive Next.js route/redirect mapping `/app/ask/*` to `/dashboard/ask?sessionId=...&executionId=...`. Because `apps/frontend/middleware.ts:242-247` currently redirects unauthenticated users to plain `/login`, add optional same-origin `returnUrl` support (restricted to `/dashboard/ask*`) on `/login` so signed-out deep-link taps return to `/dashboard/ask?sessionId=...&executionId=...` after sign-in while leaving existing `/login` behavior unchanged when `returnUrl` is absent.
     - **Path-scope discipline (Zero Impact):** Both `apple-app-site-association` and Android intent filters must claim **only the new `/app/ask/*` prefix** — **not** `/dashboard/*` — so existing email and mobile-web links continue opening in the browser for users who install the app.
2. **Native Voice Input (Speech-to-Text):** Integrate `expo-speech-recognition` (requires Expo Dev Client) with live partial transcripts and iOS/Android mic/speech permissions.
3. **Camera & Document Scanning:** Camera capture + photo library + PDF picker (`expo-document-picker`) feeding the Phase 1 resize + **always-JPEG** pipeline.
4. **Offline Read Cache:** Persist TanStack Query cache via `react-native-mmkv` for offline read access to recent conversations, home summary, and saved artifacts (writes disabled offline).

---

### Phase 4: EAS Build, EAS Update (OTA Policy) & Store Submission
1. **EAS Build Profiles (`eas.json`):** `development` (Dev Client), `preview` (TestFlight / Play Internal Testing), `production` (App Store / Play Store).
2. **EAS Update (OTA) Policy:** Use `runtimeVersion: { policy: "fingerprint" }` (or explicit `appVersion` bumped on native changes); limit OTA updates strictly to JS/UI bug fixes, Ask block rendering updates, and copy/style tweaks (`[Inferred]`).
3. **Store Review Checklist:** Apple Guideline 5.1.1(v) account deletion (`DELETE /api/users/account`), Privacy Nutrition Labels (matching `ASK_INTAKE_DISCLOSURES`), demo homeowner account (with MFA test notes), Google Play Data Safety & closed testing track (`[Inferred]`).

---

## 5. No-Impact Guarantees (Existing Clients Protection Matrix)

| Change | Affected Existing Clients | Isolation Mechanism Keeping Existing Behavior Unchanged | Regression Test Proving Zero Impact |
|---|---|---|---|
| **Native login & MFA JSON token return** (Phase 0) | Web, PWA, Swift iOS (`apps/ios`) | Gated on `X-Client-Platform: mobile` header (sole gate); native path **skips `setAuthCookies()`** (Bearer-only); CORS `allowedHeaders` unchanged for web; cookie-only response shape preserved on login & MFA when header is absent. | (1) Web login/MFA test asserts cookie-only response (`sessionEstablished: true`, no tokens); native test asserts tokens returned with no `Set-Cookie`. (2) **Backend integration test replaying the Swift iOS request sequence** exercises `POST /api/auth/login` (cookies) + `GET /api/csrf-token` + `X-CSRF-Token` write + `GET /api/auth/me`. |
| **Refresh-token grace window & schema change** (Phase 0) | Web, PWA, Swift iOS (`apps/ios`) | New `RefreshTokenSession.clientType` column is **nullable** (strictly additive for `prisma db push`). Grace window + Redis cache apply **only** when `clientType === 'MOBILE_NATIVE'`; cookie refresh never touches Redis, and native refresh falls back to strict rotation if Redis is down. | Web refresh regression test (`client.ts:840` flow) asserts immediate `401 TOKEN_REPLAY_DETECTED` on old-token reuse with zero Redis calls; native test asserts Redis-down fallback; Swift backend integration test asserts login/session works with `clientType = null`. |
| **Dedicated native push-consent endpoint (`GET/PUT /api/push/consent`)** (Phase 0) | Web, PWA | `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` stays `['EMAIL']`; `GET /api/ask/notification-settings` and `PUT /api/ask/notification-settings/consents/:category` are untouched; native push consent writes `{ category: 'ALL', channel: 'PUSH' }` via its own `/api/push/consent` endpoint. | Backend integration test asserts web `GET /api/ask/notification-settings` (including `PUSH` in `unavailableChannels`) and `PUT /api/ask/notification-settings/consents/:category` responses are **byte-for-byte unchanged**. |
| **Android FCM + native-only consent gate** (Phase 0) | Web Push, PWA, Swift iOS (`apps/ios`) | `FCM_DELIVERY_ENABLED` defaults to `false`; early-return guard updated to `!webPushOn && !apnsOn && !fcmOn`; web-push branch (`sendPushNotification.job.ts:145-152`) untouched; `{ category: 'ALL', channel: 'PUSH' }` consent check applies only to native `PushDevice` sends (native push quiet hours out of scope for v1; note: if `apps/ios` wires APNs per `DEPLOYMENT.md:243` before cutover, it must also call `PUT /api/push/consent`). | Worker unit test asserts radar, refinance (`explicitPushConsent`), and home-briefing **web push** deliveries still send when no `NotificationChannelConsent` row exists, `FCM_DELIVERY_ENABLED=false` makes no FCM calls, and Android-only (`fcmOn=true`) does not trigger early-return skip. |
| **Staged Ask contract generation** (Phase 0) | Web, PWA | Stage 1 emits files into `apps/mobile` only — zero edits to `apps/frontend/src/features/ask/types.ts` in Phase 0; Stage 2 runs only after mobile lead / Ask contract owner reconciles drift to zero. | CI diff check + `cd apps/frontend && npm run build` passes with zero web diff in Stage 1. |
| **Universal Links, App Links & `/app/ask/*` redirect** (Phase 3) | Web, PWA (mobile Safari/Chrome) | `middleware.ts` exemption applies only to `/.well-known/apple-app-site-association`; AASA & Android intent filters claim only `/app/ask/*` (not `/dashboard/*`); additive `/app/ask/*` → `/dashboard/ask?sessionId=...&executionId=...` redirect and optional `/login?returnUrl=...` (validated to `/dashboard/ask*`) leave existing `/login` behavior unchanged when omitted. | HTTP test asserts `200 application/json` (no redirect) on `/.well-known/apple-app-site-association`, `/dashboard/*` excluded from AASA paths, `/app/ask/*` forwards `sessionId`/`executionId` to `/dashboard/ask` when signed in, and signed-out requests route through `/login?returnUrl=...` and return to `/dashboard/ask?sessionId=...` after sign-in. |

---

## 6. Open Decisions

| # | Decision | Recommended Default | Alternative / Trade-Off |
|---|---|---|---|
| 1 | **Existing SwiftUI iOS App (`apps/ios/ContractToCozy`)** | **Retire `apps/ios` if unpublished** (per `DEPLOYMENT.md:217-224`, not to be published before MFA — eliminating bundle-ID and duplicate-`PushDevice` concerns); if already published, replace it with Expo iOS and reuse its bundle ID at cutover | Ship as two separate apps with distinct bundle IDs — requires scoping `PushDevice` by `bundleId` to prevent duplicate pushes to the same user. |
| 2 | **Refresh-Token Grace Window (Native Only)** | **30–60s idempotent retry cache** (encrypted Redis entry keyed by `sessionId + previousTokenHash`) scoped to `RefreshTokenSession.clientType = 'MOBILE_NATIVE'`, falling back to strict rotation if Redis is down (cookie refresh never touches Redis) | Store encrypted rotated token pair on `RefreshTokenSession` in Postgres (avoids Redis dependency on auth path, adds nullable columns). |
| 3 | **Push Consent Endpoint & Quiet Hours (Native Only)** | **Dedicated `GET/PUT /api/push/consent`** writing `{ category: 'ALL', channel: 'PUSH' }` (leaving web settings & `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` untouched) + native-only check in worker; **native push quiet hours out of scope for v1** | Add an optional `channel` field (defaulting to `'EMAIL'`) on existing consent endpoint; or read the email `GLOBAL / ALL / EMAIL` quiet-hours row for native push in v1. |
| 4 | **Shared Ask Contracts & Docker Context** | **Staged Option A:** Generate into `apps/mobile` first + CI diff check vs `apps/frontend`; mobile lead / Ask contract owner reconciles drift before Stage 2 replaces frontend copy (keeps per-app Docker contexts untouched) | **Option B:** Move Docker build contexts to repo root + root workspaces + `packages/ask-contracts/` replacing both backend and frontend copies. |
| 5 | **Deep-Link Path Prefix & Web Fallback** | **New narrow `/app/ask/*` prefix** + additive web redirect `/app/ask/*` → `/dashboard/ask?sessionId=...&executionId=...` + optional `/login?returnUrl=...` | Claiming `/dashboard/*` would hijack existing mobile-web / email links for users who install the app. |
| 6 | **Push Transport for Android & Role Scope** | **Direct FCM alongside existing direct APNs** (`FCM_DELIVERY_ENABLED=false` until launch); **Homeowner-only, Ask-only surface** | Expo Push + receipt polling; Provider mobile app deferred. |

---

## 7. Audit Methodology Compliance Notes

Applied [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md):
- **§1 Evidence labels:** All current-state claims tagged `[Code-traced]`, `[Executed]`, or `[Inferred]`.
- **§2 Sibling-branch check:** Audited `login`, `mfa/challenge`, and `mfa/challenge/recovery`; audited `sendPushNotification.job.ts` across web push (`PushSubscription`) vs. native (`PushDevice` `IOS`/`ANDROID`); audited `apps/ios/ContractToCozy` (`APIClient.swift`) alongside web `client.ts`; audited intake vs. chat attachment MIME policies.
- **§5 Governing docs:** Checked `CLAUDE.md`, `Makefile`, `apps/frontend/middleware.ts`, `apps/ios/DEPLOYMENT.md`, and Ask-only product direction.
- **§7 Adversarial & absolute-language pass:** Executed grep check for unsupported absolutes and verified zero-impact boundaries across Web, PWA, and Swift iOS.
