# Contract to Cozy — iOS & Android Mobile App Implementation Plan

> **Document Class:** Target-Architecture & Implementation Plan (`docs/architecture/`)
> **Audit Standard:** Verified against [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md)
> **Status:** Revised v8 — Proposed online-first Expo implementation. Dedicated mobile authentication, opt-in Ask recovery and independent native push delivery preserve existing web, PWA and Swift workflows. Section 5 lists planned tests.
> **Audience:** Homeowners only. Ask is the primary surface for every home, including the first one.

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
1. **Preserve existing clients.** Keep web, installed PWA and SwiftUI behavior intact across all phases. Section 5 defines the regression checks.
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
| **Login & MFA Token Delivery** | `AuthController.login`, `verifyMfaChallenge`, and `verifyMfaRecoveryChallenge` call `setAuthCookies()` (`httpOnly: true`, `sameSite: 'strict'`) and return `{ sessionEstablished: true, user }` — **no tokens in JSON**. Note: `POST /api/auth/refresh` already returns `{ success: true, data: result }` (including tokens) to callers today. | `[Code-traced]` `apps/backend/src/controllers/auth.controller.ts:52-77, 112`; `apps/backend/src/controllers/mfa.controller.ts:57-89`; `apps/backend/src/utils/authCookies.util.ts:74-103` | Add dedicated Expo endpoints under `/api/auth/mobile`. Keep existing login and MFA contracts intact. |
| **Strict Refresh Rotation & Bearer/CSRF** | `getAccessTokenFromRequest()` accepts `Authorization: Bearer <token>`, `AuthController.refreshToken()` reads `req.body.refreshToken`, and CSRF middleware skips Bearer requests. `AuthService.refreshToken()` swaps `RefreshTokenSession.tokenHash` in place with no grace window — presenting the prior token throws `401 TOKEN_REPLAY_DETECTED`. | `[Code-traced]` `apps/backend/src/utils/authCookies.util.ts:116-145`; `apps/backend/src/controllers/auth.controller.ts:95-115`; `apps/backend/src/middleware/csrf.middleware.ts:62-67`; `apps/backend/src/services/auth.service.ts:441-473`; `apps/backend/prisma/schema.prisma:2627-2643` | Use transactional PostgreSQL retry state for native sessions only. |
| **Native Push & Consent Enforcement** | `PushDevice` (`IOS \| ANDROID`), `NotificationChannelConsent`, and `GET/POST/DELETE /api/push/devices` exist. `sendPushNotificationJob` shares `PUSH`, applies `filterDeliveriesByAggregationPolicy`, delivers to `IOS` via direct **APNs** (`APNS_*`), disables dead iOS tokens, and early-returns if `!webPushOn && !apnsOn`. Currently: (a) it queries only `platform: 'IOS'`; (b) `sendPushNotificationJob` has no `NotificationChannelConsent` check; (c) `NotificationDelivery` has no `category` and parent `Notification` only has `type: String`; (d) `PUT /api/ask/notification-settings/consents/:category` hardcodes `channel: 'EMAIL'` and refuses non-consent-required categories, `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS = ['EMAIL']`, and `GET /api/ask/notification-settings` lists `PUSH` under `unavailableChannels`; and (e) quiet hours are stored on email preference rows (`GLOBAL / ALL / EMAIL`). | `[Code-traced]` `apps/backend/prisma/schema.prisma:7909, 7942-7960, 8040, 8082, 8101-8125`; `apps/backend/src/routes/push.routes.ts:56-71`; `apps/workers/src/jobs/sendPushNotification.job.ts:106-230`; `apps/backend/src/services/ask/askNotificationSettings.service.ts:90-166`; `apps/backend/src/productFramework/notificationPolicy.contract.ts:14` | **Client isolation.** Do **not** widen `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` or alter web `GET /api/ask/notification-settings`. Add a dedicated **`GET/PUT /api/push/consent`** endpoint writing `{ category: 'ALL', channel: 'PUSH' }`, check that row on **native `PushDevice` sends only** (leaving web push untouched), mark native push quiet hours **out of scope for v1**, use an independent Expo dispatch check for APNs/FCM, and keep FCM disabled until Android registration. |
| **Ask Block, Interaction & Shared-Type Coupling** | **33** `AskBlock` union variants, **6** `pendingKind` values, and inline workspaces (`RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, intake review/promotion, candidate comparison) across **~44k lines** (`44,042`) of Ask `.tsx`. `apps/frontend/src/features/ask/types.ts` is a hand-kept mirror of backend contracts and imports `CaptureInputSchema` from `@/components/property-context/featureContextTypes`. | `[Code-traced]` `apps/frontend/src/features/ask/types.ts:130-220, 531-535, 929`; `[Executed]` `find apps/frontend/src/components/ask apps/frontend/src/features/ask -name "*.tsx" -exec cat {} + \| wc -l` → `44,042` | Stage contract sync to avoid touching web code in Phase 0: generate into `apps/mobile` only first + CI compatibility check against `apps/frontend/src/features/ask/types.ts`; replace the frontend copy only after semantic reconciliation and a passing `next build`. |
| **Docker Build Context & Repo Layout** | Root has no npm/pnpm workspaces. `Makefile` builds images with per-app Docker contexts (`./apps/frontend`, `./apps/backend`). | `[Code-traced]` `Makefile:43, 49` | A sibling `packages/` directory outside `./apps/frontend` will not build in Docker unless Docker build contexts & Dockerfiles move to the repo root, OR types are generated into each app. |
| **Answer-Trust Validator Coupling** | `OPERATION_ACTION_IDS` allowlists action IDs per `AskOperationId`; unallowlisted action IDs are stripped by the answer-trust validator. | `[Code-traced]` `apps/backend/src/services/ask/askAnswerTrustPolicy.ts:118, 604` | Mobile interprets existing allowlisted action contracts locally; any new server-emitted action ID must be registered in `OPERATION_ACTION_IDS`. |
| **File & Photo Uploads** | `ask.routes.ts` uses `multer.memoryStorage()` with a 10 MB cap. Accepted formats differ by endpoint: intake accepts `PDF, JPEG, PNG, WEBP`, while chat attachments accept `PDF, JPEG, PNG, HEIC, HEIF` (no `WEBP`), and `canConvertHeic` is not set to `true` in production (HEIC is rejected today). | `[Code-traced]` `apps/backend/src/routes/ask.routes.ts:19-26`; `apps/backend/src/services/ask/askIntake.contract.ts:7-8`; `apps/backend/src/services/ask/attachments/attachmentPolicy.ts:6-65`; `apps/backend/src/services/ask/attachments/attachment.service.ts:72` | On-device conversion to **JPEG (`image/jpeg`)** is **required** for phone camera photos; `WEBP` is not a safe common output format. |
| **Deep Linking & Account Deletion** | `DELETE /api/users/account` and `POST /api/users/account/deactivate` exist behind `authenticate`. `apps/frontend/public/.well-known/` and `/app/ask/*` do not exist yet; web Ask lives at `/dashboard/ask` and reads `sessionId` and `executionId` query params (`AskRoutePage.tsx:6-7, 51-52`). `apps/frontend/middleware.ts:17` matches static files via `PUBLIC_FILE_PATH_REGEX` (requires an extension), which `apple-app-site-association` lacks, and `middleware.ts:242-247` redirects unauthenticated users to plain `/login` without a return-URL param today. | `[Code-traced]` `apps/backend/src/routes/user.routes.ts:108-109`; `apps/frontend/middleware.ts:17, 242-247`; `apps/frontend/src/app/(dashboard)/dashboard/ask/AskRoutePage.tsx:6-7, 51-52`; `[Executed]` `ls apps/frontend/public/.well-known` → missing; `apps/frontend/src/app/app` missing | Handle household conflicts and cleanup. Preserve propertyId, sessionId and executionId through sign-in. |
| **Session restoration and logout** | Native body-only refresh faces CSRF validation. Refresh sets cookies unconditionally. Logout requires authentication and uses the supplied refresh token to revoke the matching session. | [Code-traced] `apps/backend/src/middleware/csrf.middleware.ts:27-35,62-68`, `controllers/auth.controller.ts:95-115,207-218`, `routes/auth.routes.ts:319-321`, `services/auth.service.ts:386-401` (relative to backend src) | Cover cold start and server revocation explicitly. |
| **Refinance eligibility** | The preference mapper requires an enabled, unmuted PUSH preference and active web subscription. The producer also checks outbound policy, refinance flags, web enablement and VAPID configuration. Native registration alone satisfies neither dependency. | [Code-traced] `apps/backend/src/refinanceRadar/refinanceAlertPreference.service.ts:100-131`, `apps/workers/src/jobs/refinanceTransitionAlert.job.ts:73-107,142-201` | Evaluate native transport and subscription eligibility separately. |
| **Push delivery outcomes** | The shared worker uses the notification action URL and marks the delivery sent after any success. | [Code-traced] `apps/workers/src/jobs/sendPushNotification.job.ts:176,232-249` | Isolate native retries from web delivery state. |
| **Consent list** | The generic list includes all channels for the user. The web page selects the matching category and EMAIL. | [Code-traced] `apps/backend/src/services/decisionPlatform/notificationChannelConsent.service.ts:63-64`, `apps/frontend/src/app/(dashboard)/dashboard/notifications/page.tsx:153-157` | Preserve the list contract and verify mixed rows. |
| **Token types** | Access and refresh verifiers enforce distinct token types. The refresh secret can fall back to JWT_SECRET. Only the refresh payload declares a session ID. | [Code-traced] `apps/backend/src/utils/jwt.util.ts:9-24,67-86,135-150`, `apps/backend/src/config/jwt.config.ts:52-54` | Preserve type validation and add session binding for Expo access tokens. |
| **Ask request identity** | Middleware assigns correlation IDs to all requests. Web capture already sends idempotency keys and confirmation versions. | [Code-traced] `apps/backend/src/middleware/requestId.middleware.ts:11-23`, `apps/frontend/src/components/ask/workspace/CaptureCards.tsx:125-150,306` | Require explicit recovery version selection. |

---

## 3. Target Architecture (`apps/mobile/`)

```
contract-to-cozy/
├── scripts/
│   └── sync-ask-contracts.ts      # NEW (Phase 0, Staged Option A): Generates platform-agnostic Ask
│                                  # contracts into apps/mobile first + CI compatibility check vs apps/frontend
├── apps/
│   ├── backend/                   # Existing Express API (Phase 0: native auth/MFA + transactional native retry)
│   ├── workers/                   # Existing BullMQ workers (Phase 0: Android FCM + native-only consent gate)
│   ├── frontend/                  # Existing Next.js web app (Phase 3: .well-known + middleware exemption)
│   ├── ios/                       # Existing native SwiftUI app (untouched in Phase 0; cutover in §6)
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
- **Push transport.** Use `expo-notifications` device tokens with direct APNs and FCM. Reuse device registration and APNs infrastructure. Dispatch Expo work separately from the existing web and Swift job.
- **Design System:** Carry over the web Ask Cozy **Stripe-Craft** tokens directly (warm paper `#FAF9F6`, surface `#FFFFFF`, deep forest `#0F3D2E`, hairline borders `#E5E7EB`, geometric sans typography, tabular numbers, no developer `Auto | List | Cards | Table` toggles).

---

## 4. Phased Implementation Roadmap

### Phase 0 — Mobile services and existing-client isolation
**Goal:** Unblock native mobile auth, Android push, and shared Ask contracts while keeping Web, PWA, and Swift iOS behavior unchanged.

1. **Dedicated Expo authentication and transactional refresh retries**
   - **Route ownership.** Add POST controllers under `/api/auth/mobile`. Reuse existing validators, authentication services, MFA verification, rate limits, audit events, role and account checks. Existing browser, PWA and Swift controllers retain their cookie responses, CORS and CSRF behavior. A platform header cannot select a different response on existing endpoints.
   - **Session creation.** `POST /api/auth/mobile/login` returns either a mobile-bound MFA challenge or the authenticated user and token pair. `POST /api/auth/mobile/mfa/challenge` and `POST /api/auth/mobile/mfa/challenge/recovery` accept only the corresponding mobile challenge. Prevent challenge exchange between client families. Apply the existing unauthenticated CSRF exception pattern only to these three exact new cookie-independent routes. Issue no authentication cookies on any mobile route. Include the validated native session ID in Expo access claims for logout and recovery scoping.
   - **Restore.** `POST /api/auth/mobile/refresh` takes only a refresh Bearer credential. Explicitly verify refresh type, signature, expiry, owner and persisted `MOBILE_NATIVE` session. Reject conflicting credential sources on this route. Preserve access-token type checks on protected APIs. Prevent legacy refresh from rotating a native session and vice versa. Keep legacy `POST /api/auth/refresh` cookie/body parsing, empty-body cookie requests with CSRF header, response cookies and strict rotation unchanged.
   - **Persistence.** Add nullable `clientType`, previous token hash, encrypted retry response, key version and retry expiry to `RefreshTokenSession` in Prisma. Set `MOBILE_NATIVE` on native session creation only. Existing null sessions retain strict rotation. Run `npm run prisma:generate` from `apps/backend` when dependencies are present. The owner handles migrations separately.
   - **Atomic retry.** Serialize only MOBILE_NATIVE rotations per session in PostgreSQL. Verify signature, account, ownership, expiry and revocation inside the rotation workflow. Commit the new token hash and encrypted response together before returning. Use authenticated encryption with separately managed keys and bind the response to the session and rotation. A retry of the immediately preceding token within 30–60 seconds returns the identical pair only while its successor still matches the current hash. Replace retry state on further rotation, clear it on revocation and purge expired material. Reject older or expired replays with `401 TOKEN_REPLAY_DETECTED` and increment `securityTokenReuseTotal`. Roll back failed writes, fail closed on unreadable state and require sign-in when recovery is impossible. Never rotate a second time for the same retry. A delayed first response must carry the same usable credentials as its retry.
   - **Revocation.** `POST /api/auth/mobile/logout` requires an authenticated Expo access Bearer and a refresh token in the body. Match both to the same user and native session. Serialize only native logout with native refresh. Accept the current credential or the valid immediate predecessor within the retry window. Revoke and clear retry state atomically. Keep logout idempotent. Preserve legacy `POST /api/auth/logout` hash matching, cookie clearing and response behavior. Extend existing account closure and security reset handling to invalidate affected native sessions and retry material without changing existing client contracts.
   - **Tests.** Exercise the session and client regressions in §5, including rollback, key failure and logout racing refresh.

2. **Push Delivery Completion & Native-Only Consent Gate (`apps/backend/`, `apps/workers/`, `infrastructure/`):**
   - **Android FCM delivery:** Add `apps/workers/src/lib/fcmClient.ts` mirroring `apnsClient.ts` (`FCM_DELIVERY_ENABLED`, Firebase service-account secret in workers' k8s config). Keep **`FCM_DELIVERY_ENABLED=false`** until Expo registers Android tokens. Use an independent Expo job that skips only when both native transports are disabled. Select registered Expo IOS and ANDROID devices for the enabled transports. Disable dead FCM tokens with `disabledAt` and `disabledReason`. Record Expo ownership on registration from the verified session. Exclude Expo registrations from the legacy iOS query and legacy registrations from Expo dispatch, including during token reassignment.
   - **Dedicated native push-consent endpoint & worker gate:** Because `PUT /api/ask/notification-settings/consents/:category` hardcodes `channel: 'EMAIL'`, `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` is `['EMAIL']`, and `GET /api/ask/notification-settings` lists `PUSH` under `unavailableChannels` (`askNotificationSettings.service.ts:90-166`), **do not widen the shared email channel list or alter web notification settings**. Instead, add a dedicated authenticated endpoint **`GET/PUT /api/push/consent`** (body `{ granted: boolean }`) that reads/writes/revokes a single `NotificationChannelConsent` row with **`category: 'ALL', channel: 'PUSH'`**. Leave web push untouched and gate Expo sends on an active `{ category: 'ALL', channel: 'PUSH' }` consent row. **Native push quiet hours are out of scope for v1** (deferred until push has its own preference rows rather than coupling to the `GLOBAL / ALL / EMAIL` preference row).
   - **Eligibility before enqueue.** Inventory radar, refinance, home briefing and all other PUSH producers. Preserve web eligibility, payloads, suppression, aggregation and enqueue decisions. Evaluate Expo eligibility independently, including native-only deployments. For refinance, check both the early outbound gate and preference mapping. Use enabled APNs/FCM and an active matching device independently of web subscriptions, WEB_PUSH_DELIVERY_ENABLED and VAPID keys. Preserve outbound controls, refinance enablement, property-specific explicit opt-in, cadence, cooldowns, quiet hours and scope rules. Require global native consent in addition to domain consent. Provide any missing category-specific opt-in through the domain preference contract. Suppress native delivery when evidence is incomplete.
   - **Queue isolation.** Route all Expo work to a distinct native job that cannot invoke web push. For mixed accounts enqueue web work exactly as before and assign each native send to one worker path. Additional category and audience fields are optional and ignored by the web branch. Keep existing queued jobs processable without these fields. Never infer new Expo eligibility from absent metadata. Preserve existing Swift behavior and resolve its APNs ownership before registering Expo iOS devices.
   - **Native outcomes.** Recheck authorization, consent and active device ownership before dispatch. Track outcomes and retry transient failures per native PushDevice only. Deduplicate by delivery and device, skip successful recipients and disable permanently invalid tokens. Native retry state must survive a successful web send and must never rerun web push or overwrite its status. Handle token changes, permission withdrawal and account switches without transferring consent.
   - **Native destination v1.** Define a versioned payload with a destination kind and only the necessary opaque identifiers (property, session, execution or canonical record). Use generic lock-screen text. Resolve the current authorized workspace on tap per Phase 3. Never execute an action from the payload.

3. **Staged Shared Ask Contracts Sync (`scripts/sync-ask-contracts.ts`):**
   - **Stage 1.** Inventory canonical backend request, response, block, pending interaction, action and workspace DTOs. Generate deterministic, platform-independent exports into `apps/mobile/src/ask/contracts/`. Include transitive capture schemas without UI imports. CI regenerates and reports stale output, checks discriminators exhaustively and compiles bidirectional assignability fixtures against the web mirror, including nullability, optional fields and enum values. Report web-only helpers separately. Leave web files unchanged.
   - **Stage 2.** The Ask contract owner reconciles semantic differences, extracts `CaptureInputSchema` and preserves web helper exports. Replace the web mirror with generated local types once compatibility fixtures pass and `cd apps/frontend && npm run build` succeeds. Keep per-app Docker contexts.
   - Document the `OPERATION_ACTION_IDS` rule (`askAnswerTrustPolicy.ts:118`).

4. **Ask recovery contract.** Require a verified Expo session and an explicit versioned request contract (`mobileRecovery.version = 1` plus a stable operation ID). A correlation ID or existing idempotency key alone never selects this path. Preserve existing web writes, locks, revision requirements, errors and duplicate behavior. Retain domain authorization, idempotency and confirmation checks for all callers. Map each message, upload, promotion, confirmation and journey step to its authoritative execution or domain result. Reuse existing idempotency support and add missing server-side deduplication for opted-in operations before exposing writes. Bind the stable operation ID to user, property, operation and payload. Reject mismatched reuse, serialize duplicates and persist the outcome with the effect or provide durable reconciliation for external effects. Recheck current authorization on replay. Define status lookup for unknown outcomes and revision checks for concurrent edits.

---

### Phase 1: Expo Dev Client Scaffold & Ask-Only Core Shell
**Goal:** Ship a runnable internal iOS + Android Dev Client build with complete auth/MFA, the Ask-only shell, and foundational rendering.

1. **Workspace & Build Setup (`apps/mobile/`):**
   - Resolve Swift distribution status, bundle ID, signing ownership, APNs topic and credentials before configuring iOS builds (§6).
   - Initialize Expo using the **current stable Expo SDK at kickoff** with TypeScript, Expo Router, TanStack React Query v5, `expo-secure-store`, `expo-local-authentication`, `expo-haptics`, and `eas.json` (`development`, `preview`, `production` profiles).
   - Configure Expo Dev Client builds (iOS Simulator, Android Emulator, and physical device profiles).

2. **Authentication, MFA, Biometrics & Account Lifecycle:**
   - Support registration, login, forgot/reset password, verification via the existing web email link and explicit return to the app. Refresh account status on resume. Handle expired or already-used links and rate-limited resend via `POST /api/auth/resend-verification` after authenticating the unverified user. Preserve verification restrictions. [Code-traced] `apps/backend/src/services/auth.service.ts:87-89` and `routes/auth.routes.ts:345-348`.
   - After authentication, load authorized homes. With no home, offer inline creation, address confirmation, correction and retry, then open the first Ask conversation. With multiple homes, validate the saved selection or prompt for one. Handle unsupported roles without exposing homeowner data.
   - **MFA Challenge flow:** Handle `mfaRequired: true` → TOTP 6-digit code screen (`POST /api/auth/mobile/mfa/challenge`) + Recovery Code fallback (`POST /api/auth/mobile/mfa/challenge/recovery`).
   - **Token storage & biometric unlock:** Store the refresh token in `expo-secure-store`. When the user opts in to Face ID / Touch ID / Biometric unlock, store the refresh token with **`requireAuthentication: true`** (OS Keychain/Keystore hardware gating, not just a UI lock screen), with a single-flight refresh interceptor on `401`. Keep access tokens in memory. On launch unlock the stored refresh credential and restore through Phase 0. Persist its replacement before releasing waiting requests. Cancellation stays locked, invalidated keys or failed secure writes require sign-in, and transient outages allow retry. Never loop on refresh failures. Only retry safe reads automatically. Reconcile writes as described in Phase 2.
   - Minimal **Account & Settings Sheet** (from Ask header avatar): profile, active property switcher, push consent toggle (`GET/PUT /api/push/consent`) + email notification preferences (`GET/PUT /api/ask/notification-settings/*`), sign-out, account deactivation (`POST /api/users/account/deactivate`), and permanent account deletion (`DELETE /api/users/account`).
   - **Sign-out.** Stop new work, settle any in-flight refresh, unregister only this installation via `DELETE /api/push/devices`, then independently attempt `POST /api/auth/mobile/logout` with access Bearer and refresh token in the body. Bound both calls. Always clear SecureStore credentials, reconciliation IDs, in-memory queries, drafts, temporary files and pending destinations. Ignore late responses. Return to login even offline and disclose unconfirmed remote logout or device cleanup.
   - **Account closure.** Confirm the selected action and explain its consequences. Revoke sessions and disable devices server-side on success, then perform the same local purge. On `409 HOUSEHOLD_OWNERSHIP_BLOCKED`, explain the ownership issue and preserve the account. Reconcile ambiguous responses before claiming success. [Code-traced] `apps/backend/src/controllers/user.controller.ts:217-233,277-279`.

3. **Ask-Only Core Shell & First Block Set:**
   - Single native Ask surface: Front Porch greeting + starter prompts, conversation thread, session history drawer (`GET /api/ask/sessions/recent`, pin/rename/archive/delete), sticky composer with attachment/camera trigger.
   - Foundational native block renderers: `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`, `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY`.
   - **Permanent fallback.** Decode server responses at runtime. Render recognized content alongside a clear update notice for unknown blocks, actions or pending kinds. Disable unsupported actions and dependent confirmations. Keep safe history and navigation available. Test older app builds against newer payload fixtures.
   - **Accessible shell.** Support dynamic type, contrast, reduced motion, adequate touch targets, safe areas, keyboard avoidance and Android back navigation. Test focus order, labels and announcements with VoiceOver and TalkBack. Provide readable stacked financial tables and text equivalents for charts.
   - **Observability.** Record platform, build, app version, correlation ID, crash reports, auth failure codes, Ask latency, unsupported type counts, conversion/upload failures and push delivery/open outcomes. Redact tokens, identifiers tied to homes or people, URLs, prompts, financial data and file contents before export. Verify redaction with fixtures.

4. **On-Device Upload Pre-Processing (Required JPEG Pipeline):**
   - Before uploading any photo to `POST /api/ask/attachments` or `POST /api/ask/properties/:propertyId/intake/files`, run `expo-image-manipulator` to **always output `image/jpeg`** (converting iOS HEIC/HEIF and avoiding WEBP) and resize/compress below `ASK_INTAKE_MAX_BYTES` (10 MB). Preserve original PDF bytes and MIME type. Validate size and endpoint policy before submission, explain rejection and remove temporary files.

---

### Phase 2+: Complete Ask Renderer Matrix & Inline Workspaces
**Goal:** Reach mobile parity across Ask operations, tracked by **% of active homeowner Ask operations usable end-to-end on mobile** (read + interactive write/confirm flows). The waves below track renderer ownership. Deliver the following workflows alongside those renderers.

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
   - **Wave 2A** implements all six handlers, core homeowner reads, safe confirmation, recovery and attachment submission. Build these before dependent workspaces.
   - **Wave 2B** completes record editing, capture, intake review and promotion, documents and task guidance.
   - **Wave 2C** completes property tax, refinance, ownership costs, upgrades and comparison scenarios with assumptions and evidence.
   - **Wave 2D** completes monitoring, proactive insights, decisions and guided journey continuation.
2. **Inline Workspaces:** `RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, File Intake Review & Promotion (`ASK_INTAKE_DISCLOSURES`), Candidate Homes Comparison.

3. **Interruption recovery across every wave.** Persist only protected reconciliation identifiers for outstanding requests. On timeout, backgrounding, process restart or reconnect, reload canonical status before allowing another submission. Show pending, completed, failed or unresolved state. Reuse the original ID for an authorized retry. Never silently resubmit a consequential action. Expired prompts require fresh review and confirmation. On property change, detach the prior interaction and discard late results from the visible thread. On concurrent web edits, reload current data and resolve conflicts before writing.
4. **Acceptance.** Simulate double taps, a lost response after commit, app termination during upload or confirmation, stale browser edits, expired prompts and switching homes mid-request. Verify one effect, accurate recovery, no cross-home content and no repeated journey progression.

#### C. Progress Metric, Denominator & Ownership
- **Authoritative Denominator:** Generated from the backend Ask operation registry / Explore-with-Cozy capability inventory script (active homeowner ops only), checked into `apps/mobile/docs/mobile-op-coverage.json`.
- **Ownership:** Mobile lead (or PR author adding a new homeowner Ask op) updates the coverage manifest alongside each renderer wave; CI reports current coverage %.
- **Milestones.** Track ≥40% after 2A–2B, ≥80% after 2C and ≥95% after 2D. Count an operation once, only when its applicable read, input, confirmation, failure and recovery paths work on both platforms. Record evidence, unsupported steps and exclusions in the manifest.
- **Critical journeys require full coverage.** Track registration through first home and first Ask, MFA and restore, switching homes, resuming a conversation, confirmed record edits, document intake and promotion, financial comparisons, journey continuation, notification navigation, sign-out and account closure separately. Require all applicable journeys on both platforms for v1 regardless of the aggregate percentage.

---

### Phase 3 — Native device capabilities, deep links and reconnect behavior
1. **Push Notifications & Deep Linking (Explicit Web Changes Required):**
   - Request OS notification permission on an explicit homeowner opt-in prompt (not cold launch), register native APNs/FCM token via `POST /api/push/devices`, **grant push consent via `PUT /api/push/consent` (`{ granted: true }` → writes `{ category: 'ALL', channel: 'PUSH' }`)** so the native consent gate allows pushes at launch, and unregister on sign-out via `DELETE /api/push/devices`. On denial offer Settings guidance. Explain account-wide consent versus device permission and the absence of separate native quiet hours. On opt-out revoke consent and disable registration as appropriate. Refresh registration on token change.
   - **Web app changes for Universal Links & App Links:**
     - Add `apps/frontend/public/.well-known/apple-app-site-association` and `apps/frontend/public/.well-known/assetlinks.json`.
     - Add an **explicit exemption** in `apps/frontend/middleware.ts` for `/.well-known/apple-app-site-association` (it has no file extension and does not match `PUBLIC_FILE_PATH_REGEX` at line 17, so without an exemption it falls into auth middleware / login redirect, which Apple's crawler refuses to follow).
     - Add a `Content-Type: application/json` header rule for `/.well-known/apple-app-site-association` in `apps/frontend/next.config.*`.
     - Map `/app/ask/*` to `/dashboard/ask` before authentication redirects can discard context. Forward only validated `propertyId`, `sessionId` and `executionId`. Preserve the encoded relative destination through login and MFA. Accept only the exact same-origin Ask path with allowlisted parameters. Reject external, malformed or ambiguous targets and preserve default login behavior without a destination.
     - **Existing link preservation:** Both `apple-app-site-association` and Android intent filters must claim **only the new `/app/ask/*` prefix** — **not** `/dashboard/*` — so existing email and mobile-web links continue opening in the browser for users who install the app.
   - **Native tap handling.** Handle foreground, background and cold starts through the same resolver. Defer navigation until unlock, sign-in and MFA complete. Validate payload version, account, property membership and target relationships server-side. Confirm a home switch, fetch the current authorized record or workspace and deduplicate repeated taps. For missing, inaccessible, mismatched or unsupported destinations, offer a safe return to Ask without disclosing private details.
2. **Native Voice Input (Speech-to-Text):** Integrate `expo-speech-recognition` (requires Expo Dev Client) with live partial transcripts and iOS/Android mic/speech permissions.
3. **Camera and documents.** Camera and library images use the Phase 1 JPEG pipeline. PDF picker selections bypass conversion. Test permission denial, cancellation and oversize files.
4. **Online-first Ask.** Keep TanStack Query data in memory only. Disable disk persistence and offline mutation queues. Show connection status, disable submission while offline and offer reconnect. A cold start offline offers retry without restoring home content. On reconnect validate the session and property access, reconcile outstanding operations, then refetch current data.
   - Limit durable app session data to the protected refresh credential and minimal opaque reconciliation IDs in SecureStore. Scope IDs to the account and property, remove them on resolution or sign-out and never persist prompts, query results, drafts, financial data, documents or artifacts for offline use. Clean up app-owned temporary upload files on completion, cancellation and restart.
   - Verify restart, reconnect, shared-device account changes, revoked membership, offline sign-out and delayed responses after cleanup. Defer offline reading and any persistent Ask cache until explicitly required.

---

### Phase 4: EAS Build, EAS Update (OTA Policy) & Store Submission
1. **EAS Build Profiles (`eas.json`):** `development` (Dev Client), `preview` (TestFlight / Play Internal Testing), `production` (App Store / Play Store).
2. **EAS Update (OTA) Policy:** Use `runtimeVersion: { policy: "fingerprint" }` (or explicit `appVersion` bumped on native changes); limit OTA updates strictly to JS/UI bug fixes, Ask block rendering updates, and copy/style tweaks (`[Inferred]`).
3. **Store Review Checklist:** Apple Guideline 5.1.1(v) account deletion (`DELETE /api/users/account`), Privacy Nutrition Labels (matching `ASK_INTAKE_DISCLOSURES`), demo homeowner account (with MFA test notes), Google Play Data Safety & closed testing track (`[Inferred]`). Include signing and distribution ownership, store assets, permission explanations, telemetry and local storage disclosures, physical-device accessibility checks and compatibility tests for older builds. Verify current store requirements at submission.

---

## 5. Regression and acceptance matrix

| Change | Clients | Expected behavior | Planned checks |
|---|---|---|---|
| Login and MFA | All | Dedicated Expo endpoints reuse authentication policy. | Test password, TOTP, recovery, challenge crossover rejection and no mobile authentication cookies. Verify unchanged cookie-only login/MFA on legacy routes even with a platform header. Replay Swift login, CSRF fetch, protected write and me request. |
| Session restoration and rotation | All | Native Bearer restore and transactional retries. Existing strict cookie rotation remains intact. | Cold start with no cookies, expired access, rejected mixed credentials, unchanged cookie CSRF, no native authentication cookies, simultaneous requests, lost response, rollback, unreadable keys, subsequent rotation, expiry, revocation and strict web replay rejection. |
| Credential isolation | All | Preserve token-type validation and legacy refresh parsing. | Reject refresh credentials as API access, access tokens as mobile refresh, mixed mobile refresh sources and cross-family session use. Verify web cookie refresh with empty body and CSRF token, existing body handling and unchanged errors. |
| Existing logout | Web, PWA, Swift | Preserve hash-matched revocation, status, response and cookie clearing. | Compare successful, missing-token, mismatched and repeated logout under equivalent authenticated requests. Verify no native retry coordination on legacy sessions. |
| Logout and account closure | Native | Local purge runs even when remote logout fails. Account closure respects ownership. | Check revoked session and retry state, concurrent refresh, offline sign-out, device cleanup failure, unaffected other sessions on ordinary logout, deletion conflict and successful purge. |
| **Dedicated native push-consent endpoint (`GET/PUT /api/push/consent`)** (Phase 0) | Web, PWA | `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` stays `['EMAIL']`; `GET /api/ask/notification-settings` and `PUT /api/ask/notification-settings/consents/:category` are untouched; native push consent writes `{ category: 'ALL', channel: 'PUSH' }` via its own `/api/push/consent` endpoint. | Backend integration test asserts web `GET /api/ask/notification-settings` (including `PUSH` in `unavailableChannels`) and `PUT /api/ask/notification-settings/consents/:category` responses are **byte-for-byte unchanged**. |
| Generic consent list | Web | Keep GET /api/notifications/channel-consents multi-channel. | Return ALL/EMAIL and ALL/PUSH in both orders with opposite grant states. Verify web displays and edits only matching email consent and leaves push untouched. |
| PUSH producers and transports | Web, PWA, Swift, Expo | Preserve web eligibility independently. Native delivery requires consent and applicable domain settings. Legacy Swift registrations remain isolated. | Trace radar, refinance and briefing from event to outcome for web-only, native-only and mixed accounts. Include missing category consent, revoked consent after enqueue, Android-only, disabled FCM, invalid tokens, partial success and duplicate retries and no double sends across Swift and Expo. |
| Web delivery parity | Web and PWA | Existing producer and worker behavior stays intact. | Compare web-only enqueue counts, recipients, payloads, retries and final status with the baseline. Process old jobs. Verify native-only refinance without web configuration or subscription sends zero web pushes. In mixed accounts a failed native send retries without repeating successful web sends and vice versa. |
| Ask contracts and recovery | Web and native | Keep existing builds usable as contracts evolve. | Compile compatibility fixtures, build web, exercise unknown types and run §4 interruption cases across all six pending kinds. |
| Existing Ask writes | Web | No added locking, revision requirements or validation for ordinary requests. | Compare edits, duplicate submissions and confirmations with and without existing keys and correlation IDs. Assert identical responses, errors and effects and no entry into mobile recovery. |
| Online-first storage | Expo | No persistent Ask content. | Inspect storage after restart, interruption and logout. Verify reconnect rechecks access and resolves outstanding IDs without replaying writes. |
| Links and taps | All | Claim only `/app/ask/*`. Preserve existing browser routes. | Verify both association files return JSON without redirects, signed-in and signed-out navigation through MFA preserves all three IDs, invalid return destinations fail safely and stale or unauthorized taps disclose nothing. |

---

## 6. Recommended decisions and remaining dependencies

| # | Decision | Recommended Default | Alternative / Trade-Off |
|---|---|---|---|
| 1 | **Existing SwiftUI iOS App (`apps/ios/ContractToCozy`)** | **Retire `apps/ios` if unpublished** (per `DEPLOYMENT.md:217-224`, not to be published before MFA — eliminating bundle-ID and duplicate-`PushDevice` concerns); if already published, replace it with Expo iOS and reuse its bundle ID at cutover | Ship as two separate apps with distinct bundle IDs — requires scoping `PushDevice` by `bundleId` to prevent duplicate pushes to the same user. |
| 2 | Native retry state | PostgreSQL transactional retry state for 30–60 seconds. Select the exact duration and key management configuration during Phase 0. | Separate Redis writes leave a failure interval after database commit. |
| 3 | **Push Consent Endpoint & Quiet Hours (Native Only)** | **Dedicated `GET/PUT /api/push/consent`** writing `{ category: 'ALL', channel: 'PUSH' }` (leaving web settings & `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` untouched) + native-only check in worker; **native push quiet hours out of scope for v1** | Add an optional `channel` field (defaulting to `'EMAIL'`) on existing consent endpoint; or read the email `GLOBAL / ALL / EMAIL` quiet-hours row for native push in v1. |
| 4 | **Shared Ask Contracts & Docker Context** | **Staged Option A:** Generate into `apps/mobile` first + CI compatibility check vs `apps/frontend`; mobile lead / Ask contract owner reconciles semantic drift before Stage 2 replaces frontend copy (keeps per-app Docker contexts untouched) | **Option B:** Move Docker build contexts to repo root + root workspaces + `packages/ask-contracts/` replacing both backend and frontend copies. |
| 5 | **Deep-Link Path Prefix & Web Fallback** | **New narrow `/app/ask/*` prefix** + additive web redirect `/app/ask/*` → `/dashboard/ask?propertyId=...&sessionId=...&executionId=...` + optional `/login?returnUrl=...` | Claiming `/dashboard/*` would hijack existing mobile-web / email links for users who install the app. |
| 6 | **Push Transport for Android & Role Scope** | **Direct FCM alongside existing direct APNs** (`FCM_DELIVERY_ENABLED=false` until Expo registers Android tokens); **Homeowner-only, Ask-only surface** | Expo Push + receipt polling; Provider mobile app deferred. |
| 7 | Offline access | Online-first with in-memory queries and protected reconciliation IDs. | Defer offline reading. |
| 8 | Authentication boundary | Dedicated Expo controllers under `/api/auth/mobile` reuse existing policy and services. | Avoid platform-header branching on legacy endpoints. |

---

## 7. Requirements and verification scope

Follow the [sole homeowner interface FRD](../product/ASK_COZY_SOLE_HOMEOWNER_INTERFACE_FRD.md), [inline workspace FRD](../product/ASK_COZY_INLINE_WORKSPACE_FRD.md) and [guided journey continuation design](../product/ASK_COZY_GUIDED_JOURNEY_CONTINUATION_FRD.md). Preserve canonical domain ownership, authorization, confirmation and current-state recovery.

Section 2 retains the v6 audit snapshot and adds code traces for v7 and v8. Historical command counts describe that snapshot. Refresh the inventory when generating contracts. The roadmap and matrix describe proposed work and planned verification. No runtime, device or store verification is claimed for v8.
