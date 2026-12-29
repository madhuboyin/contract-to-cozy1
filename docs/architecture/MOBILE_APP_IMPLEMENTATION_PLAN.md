# Contract to Cozy — iOS & Android Mobile App Implementation Plan

> **Document Class:** Target-Architecture & Implementation Plan (`docs/architecture/`)
> **Audit Standard:** Verified against [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md)
> **Status:** Revised v3 — Incorporates refresh-token rotation grace-window design, Docker build-context & shared-contract sync strategy, worker-level push consent enforcement, exact upload/HEIC→JPEG rules, FCM k8s secrets, `.well-known` deep-link hosting, biometric Keychain gating, and progress denominator ownership.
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

### Standing Product Rules Govern Mobile Scope
Per the Ask-first homeowner product direction:
1. **Ask is the sole homeowner interface.** Mobile does **not** recreate legacy desktop tabs (`Home Pulse`, `Inventory`, `Binder`) and does **not** embed a WebView to desktop calculator pages.
2. **Everything stays inline in Ask.** Calculators (such as `PROPERTY_TAX_APPEAL_COMMAND`, refinance modeling, ownership-cost breakdowns, and upgrade planning) are already operated through Ask; mobile renders them natively via Ask blocks and inline workspaces.
3. **Minimal shell chrome.** The mobile app is a **single native Ask surface** (Front Porch / conversation stream, session history drawer, property switcher, composer) plus a minimal **Account & Settings sheet** (profile, MFA status, notification consent/preferences, sign-out, account deactivation/deletion).

### Honest Readiness Assessment
Direct code inspection shows two large foundational workstreams are **not** ready for native mobile today:
1. **Native authentication, MFA & mobile-safe refresh** — `POST /api/auth/login`, `POST /api/auth/mfa/challenge`, and `POST /api/auth/mfa/challenge/recovery` set `httpOnly` cookies and return **no tokens** in JSON, and `POST /api/auth/refresh` performs strict in-place token rotation with no grace window (`TOKEN_REPLAY_DETECTED`) (`[Code-traced]`).
2. **Ask UI renderer & inline workspaces** — The web Ask UI spans **33 `AskBlock` types**, **6 pending interaction kinds**, and multiple interactive inline workspaces across **~44k lines** (`44,042` lines under `apps/frontend/src/components/ask` and `apps/frontend/src/features/ask`, `[Executed]`). Translating this cleanly to React Native is the largest engineering investment in the project.

---

## 2. Verified Current-State Audit of the Codebase

| Area | Current State in Repo | Evidence & Code Citations | Mobile Impact |
|---|---|---|---|
| **Backend Route Surface** | **129** `.ts` route modules in `apps/backend/src/routes/`. | `[Executed]` `ls apps/backend/src/routes/*.ts \| wc -l` → `129` | Full REST surface exists; mobile targets `/api/auth/*`, `/api/users/*`, `/api/push/*`, `/api/properties/*`, and `/api/ask/*`. |
| **Login & MFA Token Delivery** | `AuthController.login` calls `setAuthCookies()` (`httpOnly: true`, `sameSite: 'strict'`) and returns `{ sessionEstablished: true, user }` — **no tokens in JSON**. MFA returns `{ mfaRequired: true, ... }` → `POST /api/auth/mfa/challenge` and `POST /api/auth/mfa/challenge/recovery`, both of which also set cookies and return `{ sessionEstablished: true, user }` with **no tokens**. | `[Code-traced]` `apps/backend/src/controllers/auth.controller.ts:52-77`; `apps/backend/src/controllers/mfa.controller.ts:57-89`; `apps/backend/src/utils/authCookies.util.ts:74-103` | **Phase 0 Blocker.** Native mobile requires explicit JSON access + refresh token issuance on login and both MFA challenge endpoints. |
| **Strict Refresh Rotation & Bearer/CSRF** | `getAccessTokenFromRequest()` accepts `Authorization: Bearer <token>`, `AuthController.refreshToken()` reads `req.body.refreshToken`, and CSRF middleware skips Bearer requests. However, `AuthService.refreshToken()` swaps `RefreshTokenSession.tokenHash` in place with **no grace window** — presenting the prior token throws `401 TOKEN_REPLAY_DETECTED`. | `[Code-traced]` `apps/backend/src/utils/authCookies.util.ts:116-145`; `apps/backend/src/controllers/auth.controller.ts:95-115`; `apps/backend/src/middleware/csrf.middleware.ts:62-67`; `apps/backend/src/services/auth.service.ts:441-473` | **Phase 0 Design Decision.** On mobile, a dropped response or iOS app suspension mid-refresh causes a retry with the old token, forcefully logging the user out. A client-side single-flight queue does not solve this. |
| **Native Push & Consent Enforcement** | `PushDevice` (`platform: IOS \| ANDROID`, `token`, `disabledAt`, `disabledReason`), `NotificationChannelConsent`, and `GET/POST/DELETE /api/push/devices` already exist. `sendPushNotificationJob` shares the `PUSH` channel, applies `filterDeliveriesByAggregationPolicy`, delivers to `IOS` via direct **APNs** (`APNS_*` env vars), and disables dead iOS tokens. However: (a) it queries **only `platform: 'IOS'`** (no Android FCM), and (b) **`sendPushNotificationJob` has no `NotificationChannelConsent` or quiet-hours check** — consent is only checked upstream in `homeActionProactiveDelivery.service.ts` / its worker job. | `[Code-traced]` `apps/backend/prisma/schema.prisma:8040, 8082, 8101-8125`; `apps/backend/src/routes/push.routes.ts:56-71`; `apps/workers/src/jobs/sendPushNotification.job.ts:106-230`; `apps/workers/src/lib/apnsClient.ts:32-52` | **Phase 0 Work.** Add direct Android **FCM** delivery + k8s Firebase service-account secret, and enforce `NotificationChannelConsent` + quiet hours directly inside `sendPushNotification.job.ts` before any APNs/FCM send. |
| **Ask Block, Interaction & Shared-Type Coupling** | **33** `AskBlock` union variants, **6** `pendingKind` values (`CLARIFICATION`, `PROPERTY_SELECTION`, `ENTITY_SELECTION`, `CONTEXT_CAPTURE`, `CONFIRMATION`, `COMMAND_RECOVERY`), and inline workspaces (`RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, file intake review/promotion, candidate comparison) across **~44k lines** (`44,042`) of Ask `.tsx`. `apps/frontend/src/features/ask/types.ts` mirrors backend contracts and imports `CaptureInputSchema` from `@/components/property-context/featureContextTypes` (not yet platform-agnostic). | `[Code-traced]` `apps/frontend/src/features/ask/types.ts:130-220, 531-535, 929`; `[Executed]` `find apps/frontend/src/components/ask apps/frontend/src/features/ask -name "*.tsx" -exec cat {} + \| wc -l` → `44,042` | Largest effort in the project. Also requires untangling `CaptureInputSchema` and choosing a single-source-of-truth contract sync strategy compatible with Docker builds. |
| **Docker Build Context & Repo Layout** | Root has no npm/pnpm workspaces. `Makefile` builds images with per-app Docker contexts (`./apps/frontend`, `./apps/backend`). | `[Code-traced]` `Makefile:43, 49` | A sibling `packages/` directory outside `./apps/frontend` will not build in Docker unless Docker build contexts & Dockerfiles move to the repo root, OR types are generated/synced into each app. |
| **Answer-Trust Validator Coupling** | `OPERATION_ACTION_IDS` allowlists action IDs per `AskOperationId`; unallowlisted action IDs are stripped by the answer-trust validator. | `[Code-traced]` `apps/backend/src/services/ask/askAnswerTrustPolicy.ts:118, 604` | Mobile interprets existing allowlisted action contracts locally; any new server-emitted action ID must be registered in `OPERATION_ACTION_IDS`. |
| **File & Photo Uploads** | `ask.routes.ts` uses `multer.memoryStorage()` with a 10 MB cap (`ASK_INTAKE_MAX_BYTES` / `ATTACHMENT_EFFECTIVE_MAX_BYTES`). Accepted formats **differ by endpoint**: intake accepts `PDF, JPEG, PNG, WEBP` (`askIntake.contract.ts:8`), while chat attachments accept `PDF, JPEG, PNG, HEIC, HEIF` with **no WEBP** (`attachmentPolicy.ts:6`), and `canConvertHeic` is not set to `true` anywhere in production (`attachment.service.ts:72`), so **HEIC is rejected today**. | `[Code-traced]` `apps/backend/src/routes/ask.routes.ts:19-26`; `apps/backend/src/services/ask/askIntake.contract.ts:7-8`; `apps/backend/src/services/ask/attachments/attachmentPolicy.ts:6-65`; `apps/backend/src/services/ask/attachments/attachment.service.ts:72` | On-device conversion to **JPEG (`image/jpeg`)** is **required** (not optional) for phone camera photos, and `WEBP` is not a safe common output format across both endpoints. |
| **Deep Linking & Account Deletion** | `DELETE /api/users/account` and `POST /api/users/account/deactivate` exist behind `authenticate`. `apps/frontend/public/.well-known/` does **not** exist yet. | `[Code-traced]` `apps/backend/src/routes/user.routes.ts:108-109`; `[Executed]` `ls apps/frontend/public/.well-known` → missing | Account deletion is ready to wire into Settings; Universal Links / App Links require adding `.well-known/apple-app-site-association` and `.well-known/assetlinks.json` to web hosting. |
| **Database Workflow** | Prisma rule: edit `apps/backend/prisma/schema.prisma` directly and apply with `npx prisma db push` — **no migration files**. | `[Code-traced]` `CLAUDE.md:55-65` | Any schema additions (e.g., refresh grace-window fields on `RefreshTokenSession`) follow `schema.prisma` + `prisma db push` + `prisma generate` in `apps/backend` and `apps/workers`. |

---

## 3. Target Architecture (`apps/mobile/`)

```
contract-to-cozy/
├── scripts/
│   └── sync-ask-contracts.ts      # NEW (Phase 0, Option A default): Generates/syncs platform-agnostic
│                                  # Ask contracts from backend source into apps/frontend & apps/mobile
│                                  # (CI-verified; preserves per-app Docker build contexts)
├── apps/
│   ├── backend/                   # Existing Express API (Phase 0: native auth/MFA + refresh grace window)
│   ├── workers/                   # Existing BullMQ workers (Phase 0: Android FCM + consent gate)
│   ├── frontend/                  # Existing Next.js web app (Phase 3: .well-known deep-link files)
│   └── mobile/                    # NEW (Phase 1+): Expo (current stable SDK at kickoff, Dev Client)
│       ├── app/                   # Expo Router (file-based navigation)
│       │   ├── (auth)/            # Login, Register, Forgot Password, MFA TOTP / Recovery
│       │   └── (ask)/             # Single Ask-only surface + Settings modal/sheet
│       ├── src/
│       │   ├── api/               # HTTP client, Bearer + single-flight refresh, SecureStore
│       │   ├── ask/
│       │   │   ├── contracts/     # Generated/synced Ask contracts (from backend source of truth)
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
- **Native Push Transport (Direct APNs + FCM):** Reuses existing `PushDevice`, `/api/push/devices`, and direct **APNs** delivery on the shared `PUSH` channel by adding direct **FCM** in `sendPushNotification.job.ts` (using `expo-notifications` `getDevicePushTokenAsync()`). Avoids adding an Expo Push relay and receipt-polling job. *(See Open Decisions if Expo Push is preferred.)*
- **Design System:** Carry over the web Ask Cozy **Stripe-Craft** tokens directly (warm paper `#FAF9F6`, surface `#FFFFFF`, deep forest `#0F3D2E`, hairline borders `#E5E7EB`, geometric sans typography, tabular numbers, no developer `Auto | List | Cards | Table` toggles).

---

## 4. Phased Implementation Roadmap

### Phase 0: Backend Native Readiness, Push Completion & Shared Contracts
**Goal:** Resolve all three backend/build blockers before writing mobile UI.

1. **Native-Client Auth, MFA & Mobile-Safe Refresh Rotation (`apps/backend/`):**
   - **Native token return:** Add an explicit, opt-in native client mode (e.g., `X-Client-Platform: mobile` header, keeping browser responses cookie-only so web XSS token-exposure posture stays intact) on:
     - `POST /api/auth/login` (`auth.controller.ts`)
     - `POST /api/auth/mfa/challenge` (`mfa.controller.ts`)
     - `POST /api/auth/mfa/challenge/recovery` (`mfa.controller.ts`)
     returning `{ accessToken, refreshToken, expiresIn, user }` in JSON.
   - **Refresh-token rotation grace window (Design Decision):** Replace strict zero-grace hash replacement in `auth.service.ts:441-473` with a **short reuse grace window (e.g., 30–60s)** on `RefreshTokenSession` (storing `previousTokenHash` + `previousTokenGraceUntil` — updated via `schema.prisma` + `prisma db push` + `prisma generate`, no migration file — or caching the rotated pair for bounded idempotent retry). Requests presenting `previousTokenHash` within the grace window receive a valid session response instead of `TOKEN_REPLAY_DETECTED`; requests outside the grace window still increment `securityTokenReuseTotal` and return `401 TOKEN_REPLAY_DETECTED`.
   - **Tests:** Add automated tests covering native login, MFA TOTP challenge, MFA recovery challenge, Bearer CSRF bypass (`csrf.middleware.ts:62-67`), and specifically **"response lost after the server rotated" (in-window retry succeeds; post-window replay fails with `TOKEN_REPLAY_DETECTED`)**.

2. **Push Delivery Completion & Worker-Level Consent Gate (`apps/backend/`, `apps/workers/`, `infrastructure/`):**
   - **Android FCM delivery:** Add `apps/workers/src/lib/fcmClient.ts` mirroring `apnsClient.ts` (`FCM_DELIVERY_ENABLED`, Firebase service-account JSON/credentials), query both `IOS` and `ANDROID` active `PushDevice` rows in `sendPushNotification.job.ts`, and disable unregistered/invalid FCM tokens (`disabledAt`, `disabledReason: 'fcm_<reason>'`).
   - **k8s Secrets:** Add the Firebase service-account secret and `FCM_DELIVERY_ENABLED` env var to the workers' Kubernetes deployment config alongside the existing `APNS_*` config.
   - **Consent & quiet-hours enforcement (Design Decision):** Enforce `NotificationChannelConsent` (`schema.prisma:8040`) and user quiet hours **directly inside `sendPushNotification.job.ts`** as a defense-in-depth gate before any APNs or FCM send (so no producer can accidentally bypass user consent).

3. **Shared Ask Contracts Sync (`scripts/sync-ask-contracts.ts` — Option A Default):**
   - Untangle the web-only import in `apps/frontend/src/features/ask/types.ts:929` (`CaptureInputSchema` from `@/components/property-context/featureContextTypes`) into a platform-agnostic contract definition.
   - Establish backend Ask contract definitions as the single source of truth and add a deterministic sync/generation script (checked in CI) that emits identical contract files into `apps/frontend` and `apps/mobile` — designed to prevent contract drift without modifying existing per-app Docker build contexts (`Makefile:43, 49`). *(If Option B — repo-root Docker context + workspace package — is selected instead, update `Makefile`, `apps/*/Dockerfile`, and k3s build scripts in Phase 0 and replace both backend and frontend copies with the workspace package.)*
   - Document the `OPERATION_ACTION_IDS` rule (`askAnswerTrustPolicy.ts:118`): mobile renders native sheets/controls from existing allowlisted actions; any new server-emitted action ID must be added to `OPERATION_ACTION_IDS`.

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
   - Minimal **Account & Settings Sheet** (from Ask header avatar): profile, active property switcher, notification preferences/consent (`GET/PUT /api/ask/notification-settings/*`), sign-out (`DELETE /api/push/devices`), account deactivation (`POST /api/users/account/deactivate`), and permanent account deletion (`DELETE /api/users/account`).

3. **Ask-Only Core Shell & First Block Set:**
   - Single native Ask surface: Front Porch greeting + starter prompts, conversation thread, session history drawer (`GET /api/ask/sessions/recent`, pin/rename/archive/delete), sticky composer with attachment/camera trigger.
   - Foundational native block renderers: `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`, `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY`.
   - Explicit unimplemented-block notice card (reporting the missing block type in dev builds and showing a clean non-destructive notice in preview builds).

4. **On-Device Upload Pre-Processing (Required JPEG Pipeline):**
   - Before uploading any photo to `POST /api/ask/attachments` or `POST /api/ask/properties/:propertyId/intake/files`, run `expo-image-manipulator` to:
     - **Always output `image/jpeg`** (converting iOS HEIC/HEIF and avoiding WEBP, which chat attachments reject),
     - Resize/compress below `ASK_INTAKE_MAX_BYTES` (10 MB) to stay safely within `multer.memoryStorage()` limits.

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

#### C. Progress Metric, Denominator & Ownership
- **Authoritative Denominator:** Generate the list of active homeowner Ask operations directly from the backend Ask operation registry / Explore-with-Cozy capability inventory script (excluding admin-only and disabled/internal ops), checked into `apps/mobile/docs/mobile-op-coverage.json`.
- **Ownership:** The mobile lead (or PR author adding a new homeowner Ask op) updates the coverage manifest alongside each Ask renderer wave; CI can report current coverage %.
- **KPI:** `Mobile Usable Ask Ops (%) = (Active homeowner ops with all emitted blocks + pending interactions + inline workspaces implemented & verified on iOS + Android) / (Total active homeowner ops in manifest)`
- **Target Milestones:** **≥40%** (Internal Alpha after Wave 2A+2B + Clarification/Confirmation), **≥80%** (Closed Beta after Wave 2C + `RecordEditor` + Intake), **≥95%** (Store Release Candidate after Wave 2D + Journeys).

---

### Phase 3: Native Device Capabilities, Deep-Link Hosting & Offline Read Cache
1. **Push Notifications & Deep Linking:**
   - Request OS notification permission on an explicit homeowner opt-in prompt (not cold launch), register native APNs/FCM token via `POST /api/push/devices`, and unregister on sign-out via `DELETE /api/push/devices`.
   - **Web/Hosting prerequisite:** Add `apps/frontend/public/.well-known/apple-app-site-association` (iOS Universal Links) and `apps/frontend/public/.well-known/assetlinks.json` (Android App Links), served with `Content-Type: application/json` and no redirect, so notification taps and shared links open directly inside the target Ask execution/session.
2. **Native Voice Input (Speech-to-Text):**
   - Integrate `expo-speech-recognition` (requires Expo Dev Client) into the Ask composer mic button with live partial transcripts and iOS `NSSpeechRecognitionUsageDescription` / `NSMicrophoneUsageDescription` + Android `RECORD_AUDIO` permissions.
3. **Camera & Document Scanning:**
   - Direct camera capture + photo library + PDF document picker (`expo-document-picker`) feeding the Phase 1 resize + **always-JPEG** pipeline into Ask attachments and intake.
4. **Offline Read Cache:**
   - Persist TanStack Query cache via `react-native-mmkv` so recent Ask conversations, home summary, and saved artifacts remain readable offline with a clear offline banner (write actions disabled while offline; no speculative offline mutation queue in v1).

---

### Phase 4: EAS Build, EAS Update (OTA Policy) & Store Submission
1. **EAS Build Profiles (`eas.json`):**
   - `development` (Dev Client, internal distribution), `preview` (TestFlight / Play Internal Testing), `production` (App Store / Play Store with auto-incremented build numbers).
2. **EAS Update (OTA) Policy:**
   - **Runtime Version Policy:** Use `runtimeVersion: { policy: "fingerprint" }` (or explicit `appVersion` bumped on every native dependency change) so JS bundles only load against compatible native binaries (`[Inferred]`).
   - **Store Compliance Boundary:** OTA updates are limited to JS/UI bug fixes, Ask block rendering updates, and copy/style tweaks. Any new native permission, SDK upgrade, or material change to app purpose requires a full binary submission through Apple/Google review (`[Inferred]`).
3. **Store Review Checklist:**
   - **Apple App Store:** Guideline 5.1.1(v) in-app account deletion wired to `DELETE /api/users/account`, Privacy Nutrition Labels (camera, mic, push token, Gemini AI processing disclosure matching `ASK_INTAKE_DISCLOSURES`), demo homeowner credentials for Apple review (including MFA test notes if enabled).
   - **Google Play:** Data Safety form, Play App Signing, closed testing track requirement for personal developer accounts (if applicable) (`[Inferred]`).

---

## 5. Open Decisions

| # | Decision | Recommended Default | Alternative / Trade-Off |
|---|---|---|---|
| 1 | **Refresh-Token Grace Window** | **30–60s reuse grace window** on `RefreshTokenSession` (`previousTokenHash` + `previousTokenGraceUntil`) | Short-lived cached rotated-pair replay map in Redis (avoids schema change, but adds Redis dependency to auth path). |
| 2 | **Shared Ask Contracts & Docker Context** | **Option A:** CI-checked sync/codegen from backend contracts into `apps/frontend` & `apps/mobile` (keeps per-app Docker contexts in `Makefile` untouched) | **Option B:** Move Docker build contexts to repo root + root workspaces + `packages/ask-contracts/` replacing both backend and frontend copies. |
| 3 | **Push Consent Enforcement** | **Enforce `NotificationChannelConsent` + quiet hours inside `sendPushNotification.job.ts`** | Prove and test that every producer creating `PUSH` deliveries checks consent upstream (more fragile as new producers are added). |
| 4 | **Push Transport for Android** | **Direct FCM alongside existing direct APNs** (reusing `PushDevice` + `sendPushNotification.job.ts`) | Switch both iOS & Android to Expo Push + scheduled receipt-polling job. |
| 5 | **Mobile Scope & Role** | **Strict Ask-only surface + minimal Settings sheet; Homeowner-only** | Matches standing Ask-only and "single-user homes, owner first" rules. |

---

## 6. Audit Methodology Compliance Notes

Applied [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md):
- **§1 Evidence labels:** All current-state claims tagged `[Code-traced]`, `[Executed]`, or `[Inferred]`.
- **§2 Sibling-branch check:** Checked `login`, `mfa/challenge`, and `mfa/challenge/recovery`; checked `sendPushNotification.job.ts` for `IOS` vs `ANDROID` and consent checks; checked intake vs. chat attachment MIME policies (`askIntake.contract.ts` vs. `attachmentPolicy.ts`).
- **§5 Governing docs:** Checked `CLAUDE.md` (`db push`, `AUDIT_METHODOLOGY.md`), `Makefile` Docker contexts, and Ask-only product direction.
- **§7 Adversarial & absolute-language pass:** Executed grep check for unsupported absolutes and reframed target goals explicitly.
