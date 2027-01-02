# Contract to Cozy — iOS & Android Mobile App Implementation Plan

> **Document Class:** Target-Architecture & Implementation Plan (`docs/architecture/`)
> **Audit Standard:** Verified against [`docs/architecture/AUDIT_METHODOLOGY.md`](./AUDIT_METHODOLOGY.md)
> **Status:** v8.2 — Phase 0A implemented in source. See the [Phase 0A API and recovery reference](../../apps/mobile/README.md). Phases 1, 2 and 3 and the Phase 0B server side (2026-12-29) are built in source. Database application, push and link credentials, runtime integration checks and device verification remain.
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
| **Native Push & Consent Enforcement** | `PushDevice` (`IOS \| ANDROID`), `NotificationChannelConsent`, and `GET/POST/DELETE /api/push/devices` exist. `sendPushNotificationJob` shares `PUSH`, applies `filterDeliveriesByAggregationPolicy`, delivers to `IOS` via direct **APNs** (`APNS_*`), disables dead iOS tokens, and early-returns if `!webPushOn && !apnsOn`. Currently: (a) it queries only `platform: 'IOS'`; (b) `sendPushNotificationJob` has no `NotificationChannelConsent` check; (c) `NotificationDelivery` has no `category` and parent `Notification` only has `type: String`; (d) `PUT /api/ask/notification-settings/consents/:category` hardcodes `channel: 'EMAIL'` and refuses non-consent-required categories, `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS = ['EMAIL']`, and `GET /api/ask/notification-settings` lists `PUSH` under `unavailableChannels`; and (e) quiet hours are stored on email preference rows (`GLOBAL / ALL / EMAIL`). | `[Code-traced]` `apps/backend/prisma/schema.prisma:7909, 7942-7960, 8040, 8082, 8101-8125`; `apps/backend/src/routes/push.routes.ts:56-71`; `apps/workers/src/jobs/sendPushNotification.job.ts:106-230`; `apps/backend/src/services/ask/askNotificationSettings.service.ts:90-166`; `apps/backend/src/productFramework/notificationPolicy.contract.ts:14` | Keep the web settings, browser subscription path and legacy APNs delivery semantics intact. Apply the new consent check and independent transport selection to Expo only. |
| **Ask Block, Interaction & Shared-Type Coupling** | **33** `AskBlock` union variants, **6** `pendingKind` values, and inline workspaces (`RecordEditor`, `CaptureCards` / `ConversationalCapture`, `GuidanceJourneyWorkspace`, intake review/promotion, candidate comparison) across **~44k lines** (`44,042`) of Ask `.tsx`. `apps/frontend/src/features/ask/types.ts` is a hand-kept mirror of backend contracts and imports `CaptureInputSchema` from `@/components/property-context/featureContextTypes`. | `[Code-traced]` `apps/frontend/src/features/ask/types.ts:130-220, 531-535, 929`; `[Executed]` `find apps/frontend/src/components/ask apps/frontend/src/features/ask -name "*.tsx" -exec cat {} + \| wc -l` → `44,042` | Stage contract sync to avoid touching web code in Phase 0A: generate into `apps/mobile` only first + CI compatibility check against `apps/frontend/src/features/ask/types.ts`; replace the frontend copy only after semantic reconciliation and a passing `next build`. |
| **Docker Build Context & Repo Layout** | Root has no npm/pnpm workspaces. `Makefile` builds images with per-app Docker contexts (`./apps/frontend`, `./apps/backend`). | `[Code-traced]` `Makefile:43, 49` | A sibling `packages/` directory outside `./apps/frontend` will not build in Docker unless Docker build contexts & Dockerfiles move to the repo root, OR types are generated into each app. |
| **Answer-Trust Validator Coupling** | `OPERATION_ACTION_IDS` allowlists action IDs per `AskOperationId`; unallowlisted action IDs are stripped by the answer-trust validator. | `[Code-traced]` `apps/backend/src/services/ask/askAnswerTrustPolicy.ts:118, 604` | Mobile interprets existing allowlisted action contracts locally; any new server-emitted action ID must be registered in `OPERATION_ACTION_IDS`. |
| **File & Photo Uploads** | `ask.routes.ts` uses `multer.memoryStorage()` with a 10 MB cap. Accepted formats differ by endpoint: intake accepts `PDF, JPEG, PNG, WEBP`, while chat attachments accept `PDF, JPEG, PNG, HEIC, HEIF` (no `WEBP`), and `canConvertHeic` is not set to `true` in production (HEIC is rejected today). | `[Code-traced]` `apps/backend/src/routes/ask.routes.ts:19-26`; `apps/backend/src/services/ask/askIntake.contract.ts:7-8`; `apps/backend/src/services/ask/attachments/attachmentPolicy.ts:6-65`; `apps/backend/src/services/ask/attachments/attachment.service.ts:72` | On-device conversion to **JPEG (`image/jpeg`)** is **required** for phone camera photos; `WEBP` is not a safe common output format. |
| **Deep Linking & Account Deletion** | `DELETE /api/users/account` and `POST /api/users/account/deactivate` exist behind `authenticate`. `apps/frontend/public/.well-known/` and `/app/ask/*` do not exist yet; web Ask lives at `/dashboard/ask` and reads `sessionId` and `executionId` query params (`AskRoutePage.tsx:6-7, 51-52`). `apps/frontend/middleware.ts:17` matches static files via `PUBLIC_FILE_PATH_REGEX` (requires an extension), which `apple-app-site-association` lacks, and `middleware.ts:242-247` redirects unauthenticated users to plain `/login` without a return-URL param today. | `[Code-traced]` `apps/backend/src/routes/user.routes.ts:108-109`; `apps/frontend/middleware.ts:17, 242-247`; `apps/frontend/src/app/(dashboard)/dashboard/ask/AskRoutePage.tsx:6-7, 51-52`; `[Executed]` `ls apps/frontend/public/.well-known` → missing; `apps/frontend/src/app/app` missing | Handle household conflicts and cleanup. Preserve propertyId, sessionId and executionId through sign-in. |
| **Session restoration and logout** | Native body-only refresh faces CSRF validation. Refresh sets cookies unconditionally. Logout requires authentication and uses the supplied refresh token to revoke the matching session. | [Code-traced] `apps/backend/src/middleware/csrf.middleware.ts:27-35,62-68`, `controllers/auth.controller.ts:95-115,207-218`, `routes/auth.routes.ts:319-321`, `services/auth.service.ts:386-401` (relative to backend src) | Cover cold start and server revocation explicitly. |
| **Refinance eligibility** | The preference mapper requires an enabled, unmuted PUSH preference and active web subscription. The producer also checks outbound policy, refinance flags, web enablement and VAPID configuration. Native registration alone satisfies neither dependency. | [Code-traced] `apps/backend/src/refinanceRadar/refinanceAlertPreference.service.ts:100-131`, `apps/workers/src/jobs/refinanceTransitionAlert.job.ts:73-107,142-201` | Evaluate native transport and subscription eligibility separately. |
| **Refinance preference writes** | Enabling browser push requires web configuration and an active browser subscription. The same transaction writes EMAIL and PUSH preferences. | [Code-traced] `apps/backend/src/refinanceRadar/refinanceAlertPreference.service.ts:166-227`, [Inline Workspace FRD, revision 1.444](../product/ASK_COZY_INLINE_WORKSPACE_FRD.md) | Use independent property-level Expo preferences. Preserve browser registration inside Ask. |
| **Device identity** | Device upsert can reassign a platform/token pair. Listing and disabling currently use account ownership without a client family. The legacy worker selects active iOS devices. | [Code-traced] `apps/backend/prisma/schema.prisma:8101-8125`, `apps/backend/src/services/pushDevice.service.ts:49-99`, `apps/workers/src/jobs/sendPushNotification.job.ts:151-157`. [Executed] Searches of `apps/frontend/src` and `apps/ios` found no direct `push/devices`, `registerPushDevice` or `unregisterPushDevice` references in application source. No current web, installed PWA or Swift caller was identified. | Preserve every existing registration as legacy. Test synthetic Swift records even without a current registration call. |
| **Push delivery outcomes** | The shared worker uses the notification action URL and marks the delivery sent after any success. | [Code-traced] `apps/workers/src/jobs/sendPushNotification.job.ts:176,232-249` | Isolate native retries from web delivery state. |
| **Queue ownership** | One delivery per notification/channel holds status and enqueue time. Immediate enqueue stamps the row after queueing. Radar selects pending unclaimed rows, claims before queueing and releases failed claims. | [Code-traced] `apps/backend/prisma/schema.prisma:7942-7961`, `apps/backend/src/services/notification.service.ts:215-272`, `apps/workers/src/runners/radarNotificationDelivery.poller.ts:35-126` | Keep existing claims, job payloads and recovery independent of Expo. |
| **Consent list** | The generic list includes all channels for the user. The web page selects the matching category and EMAIL. | [Code-traced] `apps/backend/src/services/decisionPlatform/notificationChannelConsent.service.ts:63-64`, `apps/frontend/src/app/(dashboard)/dashboard/notifications/page.tsx:153-157` | Preserve the list contract and verify mixed rows. |
| **Token types** | Access and refresh verifiers enforce distinct token types. The refresh secret can fall back to JWT_SECRET. Legacy access tokens omit session identity. Expo access tokens carry a verified session ID. | [Code-traced] `apps/backend/src/utils/jwt.util.ts:9-24,45-86,135-150`, `apps/backend/src/config/jwt.config.ts:52-54` | Preserve type validation and add session binding for Expo access tokens. |
| **Token issuance and rotation** | Legacy rotation already passes the persisted session ID following commit `e82fb44b`. Expo signs the same ID into both credentials and rotates the refresh identifier. | [Code-traced] `apps/backend/src/utils/refresh-session.util.ts`, `apps/backend/src/services/auth.service.ts`, `apps/backend/src/services/mobileSession.service.ts` | Preserve strict legacy rotation and limit the 45-second retry window to Expo. |
| **Credential middleware** | Standard authentication verifies access tokens. The current auth limiter looks for refresh credentials in cookies or body and otherwise falls back to an IP key. | [Code-traced] `apps/backend/src/middleware/auth.middleware.ts:45`, `apps/backend/src/middleware/rateLimiter.middleware.ts:151-174,219-231` | Use Expo-specific Bearer verification and limiter keys. |
| **Eligibility evidence** | Re-grant replaces the current consent timestamp. A token upsert can change owner without changing the device creation date. | [Code-traced] `apps/backend/src/services/decisionPlatform/notificationChannelConsent.service.ts:29-59`, `apps/backend/src/services/pushDevice.service.ts:54-74` | Track the start of the current Expo registration. Treat incomplete history conservatively. |
| **Ask request identity** | Middleware assigns correlation IDs to all requests. Web capture already sends idempotency keys and confirmation versions. | [Code-traced] `apps/backend/src/middleware/requestId.middleware.ts:11-23`, `apps/frontend/src/components/ask/workspace/CaptureCards.tsx:125-150,306` | Require explicit recovery version selection. |

---

## 3. Target Architecture (`apps/mobile/`)

```
contract-to-cozy/
├── scripts/
│   └── sync-ask-contracts.ts      # NEW (Phase 0A, Staged Option A): Generates platform-agnostic Ask
│                                  # contracts into apps/mobile first + CI compatibility check vs apps/frontend
├── apps/
│   ├── backend/                   # Existing Express API (Phase 0A: native auth/MFA + transactional native retry)
│   ├── workers/                   # Existing BullMQ workers (Phase 0B: Android FCM + native-only consent gate)
│   ├── frontend/                  # Existing Next.js web app (Phase 3: .well-known + middleware exemption)
│   ├── ios/                       # Existing native SwiftUI app (untouched in Phases 0A and 0B; cutover in §6)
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

### Phase 0A — Expo authentication, Ask contracts and write recovery
**Dependencies.** Start with session identity, Stage 1 contract generation and the recovery protocol. Phase 1 depends on these foundations. Phase 0B can start once the session contract is defined and proceed alongside Phases 1 and 2. Neither push delivery nor Stage 2 web type replacement blocks the client shell.

1. **Dedicated Expo authentication and transactional refresh retries**
   - **Route ownership.** Add POST controllers under `/api/auth/mobile`. Reuse existing validators, authentication services, MFA verification, rate limits, audit events, role and account checks. Existing browser, PWA and Swift controllers retain their cookie responses, CORS and CSRF behavior. A platform header cannot select a different response on existing endpoints.
   - **Session creation.** `POST /api/auth/mobile/login` returns either a mobile-bound MFA challenge or the authenticated user and token pair. `POST /api/auth/mobile/mfa/challenge` and `POST /api/auth/mobile/mfa/challenge/recovery` accept only the corresponding mobile challenge. Prevent challenge exchange between client families. Apply the existing unauthenticated CSRF exception pattern only to these three exact new cookie-independent routes. Issue no authentication cookies on any mobile route. Include the validated native session ID in Expo access claims for logout and recovery scoping.
   - **Sign both tokens.** Use an Expo-specific pair issuer and `generateMobileAccessToken` for password login, successful TOTP, recovery code and refresh. On session creation allocate one server-generated ID and persist it as the session primary key. Explicitly sign that same `sessionId` into the access and refresh payloads with their respective token types. Return credentials only after commit. Keep `buildBaseClaims`, legacy token issuers and legacy response shapes unchanged.
   - **Rotate within the session.** On a new rotation pass the verified persisted ID to the Expo pair issuer. Generate a fresh refresh `jti` and hash, retaining the existing row ID and MFA state. Never use the new-session helper for rotation. An idempotent retry returns the committed pair without minting credentials.
   - **CSRF scope.** Add only `/auth/mobile/login`, `/auth/mobile/mfa/challenge` and `/auth/mobile/mfa/challenge/recovery` to `csrfExemptAuthPaths` relative to the API mount. No wildcard or exceptions for refresh and logout. Their required Bearer headers already select the existing CSRF skip. Each controller must still verify the route-specific credential and reject cookie-only requests.
   - **Access claim propagation.** Extend the access payload type with optional `sessionId`. After access-type verification, have `parseAccessPayload` preserve a validated session ID when present, leaving `parseBaseAuthPayload` and the legacy object shape unchanged. Carry it through authentication middleware to the request context. Verify the session belongs to the user, is active and has `clientType = MOBILE_NATIVE` before selecting Expo behavior. Never infer family from a request field, bundle ID or correlation ID.
   - **Restore.** `POST /api/auth/mobile/refresh` takes only a refresh Bearer credential. Explicitly verify refresh type, signature, expiry, owner and persisted `MOBILE_NATIVE` session. Reject conflicting credential sources on this route. Preserve access-token type checks on protected APIs. Prevent legacy refresh from rotating a native session and vice versa. Keep legacy `POST /api/auth/refresh` cookie/body parsing, empty-body cookie requests with CSRF header, response cookies and strict rotation unchanged.
   - **Route middleware.** Mobile refresh and logout extract a single Authorization Bearer credential directly and use `verifyRefreshToken`. Neither mounts `authenticate` or `authenticateAllowUnverified`, which expect access credentials. Reject missing, malformed, wrong-type and conflicting sources. Check the persisted native session before any mutation. Protected Ask, consent and registration routes continue to require access tokens.
   - **Rate limits.** Reuse existing auth thresholds and MFA challenge limits through separate Expo limiter instances with per-route Redis namespaces. Normalize login identity, preserve MFA attempt accounting, and use a digest of the Bearer credential for refresh and a separate authenticated session limit for logout. Apply an IP ceiling before verification to bound malformed or changing credentials. Never log credentials or use raw tokens as keys. Keep existing limiter configuration, counters and key extraction unchanged.
   - **Persistence.** Add nullable `clientType`, previous token hash, encrypted retry response, key version and retry expiry to `RefreshTokenSession` in Prisma. Set `MOBILE_NATIVE` on native session creation only. Existing null sessions retain strict rotation. For both session and push changes in Phases 0A and 0B, edit `apps/backend/prisma/schema.prisma` directly. From `apps/backend`, run `npm run prisma:generate` when dependencies are present. The repository owner applies these schema changes with `npx prisma db push`. Do not create migration files. Update affected Prisma relations, service contracts, worker types and API validators together.
   - **Atomic retry.** Serialize only MOBILE_NATIVE rotations per session in PostgreSQL. Verify signature, account, ownership, expiry and revocation inside the rotation workflow. Commit the new token hash and encrypted response together before returning. Use authenticated encryption with separately managed keys and bind the response to the session and rotation. A retry of the immediately preceding token within 30–60 seconds returns the identical pair only while its successor still matches the current hash. Replace retry state on further rotation, clear it on revocation and purge expired material. Reject older or expired replays with `401 TOKEN_REPLAY_DETECTED` and increment `securityTokenReuseTotal`. Roll back failed writes, fail closed on unreadable state and require sign-in when recovery is impossible. Never rotate a second time for the same retry. A delayed first response must carry the same usable credentials as its retry.
   - **Revocation.** `POST /api/auth/mobile/logout` accepts the refresh Bearer alone, including when the in-memory access token is absent or expired. Never mint a replacement pair for logout. Serialize with rotation and match the verified subject, session ID and current token hash or immediate predecessor within the retry window. Atomically revoke only that native session and clear its retry material. Repeated logout of an already revoked session is a no-op. Phase 0B adds conditional cleanup of the verified installation only. Missing or stale bindings must not block revocation. Preserve legacy logout hash matching, cookies and responses. Account closure and security resets invalidate affected native sessions and retry material.
   - **Tests.** Exercise the session and client regressions in §5, including rollback, key failure and logout racing refresh.

2. **Staged Shared Ask Contracts Sync (`scripts/sync-ask-contracts.ts`):**
   - **Stage 1.** Inventory canonical backend request, response, block, pending interaction, action and workspace DTOs. Generate deterministic, platform-independent exports into `apps/mobile/src/ask/contracts/`. Include transitive capture schemas without UI imports. CI regenerates and reports stale output, checks discriminators exhaustively and compiles bidirectional assignability fixtures against the web mirror, including nullability, optional fields and enum values. Report web-only helpers separately. Leave web files unchanged.
   - **Stage 2 (separate follow-up outside Phase 0A).** The Ask contract owner reconciles semantic differences, extracts `CaptureInputSchema` and preserves web helper exports. Replace the web mirror with generated local types once compatibility fixtures pass and `cd apps/frontend && npm run build` succeeds. Keep per-app Docker contexts.
   - Document the `OPERATION_ACTION_IDS` rule (`askAnswerTrustPolicy.ts:118`).

3. **Ask recovery contract.** Require a verified Expo session and an explicit versioned request contract (`mobileRecovery.version = 1` plus a stable operation ID). A correlation ID or existing idempotency key alone never selects this path. Preserve existing web writes, locks, revision requirements, errors and duplicate behavior. Retain domain authorization, idempotency and confirmation checks for all callers. Map each message, upload, promotion, confirmation and journey step to its authoritative execution or domain result. Reuse existing idempotency support and add missing server-side deduplication for opted-in operations before exposing writes. Bind the stable operation ID to user, property, operation and payload. Reject mismatched reuse, serialize duplicates and persist the outcome with the effect or provide durable reconciliation for external effects. Recheck current authorization on replay. Define status lookup for unknown outcomes and revision checks for concurrent edits.
   - **Implemented client contract (Phase 0A).** A request on an existing target must send `expectedRevision` from `GET /api/ask/mobile/revisions/:kind/:id`; a missing or stale revision returns `409 ASK_MOBILE_CONFLICT`. Repeating an `operationId` never re-runs the write: it returns `202` with the current status from `GET /api/ask/mobile/operations/:operationId`. After a final `REJECTED` status, a deliberate retry uses a new `operationId` with a fresh revision; `UNKNOWN` is reconciled from that status and the domain read before any new attempt. The outcome, including the new execution for `/retry` and `/regenerate`, is recorded before the response is flushed, for any response method (including `204`), so the revision claim is already released when the client receives the reply. The response body is never changed, and it is sent even if the outcome write fails. A reservation still `PENDING` after 120 seconds is abandoned: its revision claim is released for the next operation and its status reads `UNKNOWN`.
   - **Session lifecycle notes.** A mobile refresh is refused, so the user signs in again, when the account's MFA setting changed since the session was created. Logout of an already revoked or expired native session returns `signedOut` without error; an expired refresh credential is rejected at the route before the service, and the client purges locally either way.

### Phase 0B — Independent Expo registration, preferences and delivery

**Dependencies.** Use the Phase 0A verified session identity. Complete these services before Phase 3 push integration. Preserve existing Swift and browser dispatch while this work proceeds.

**Implementation status (2026-12-29).** Built in source; not yet applied to a database or run against APNs/FCM.
- **Schema** (`schema.prisma`, applied by the owner with `prisma db push`):
  - `PushDevice` gains nullable `clientFamily` (`MOBILE_NATIVE`), `registrationRevision`, `registrationStartedAt` and `registeredSessionId`. No default and no backfill.
  - New `NativePushDelivery` table, unique on source event key and device.
  - New `NativeRefinancePreference` table, unique on user and property, off by default.
- **Registration** (`pushDevice.service.ts`):
  - The family comes from `req.user.mobileSessionId`. GET, POST and DELETE on `/api/push/devices` are scoped by owner and family.
  - These start a new registration: a new token, an owner change, a reactivation, or a row with no start time. Each one advances the revision, sets the server start time and skips the old registration's outstanding native sends.
  - A heartbeat keeps the revision and start time and rebinds the calling session. The same session's older token is retired.
  - A cross-family token collision returns `409 PUSH_DEVICE_FAMILY_CONFLICT` and leaves the existing row as it is, in both directions.
  - No Swift cutover transfer is built, because the Swift app was retired unpublished (decision 1).
  - Native logout (`useMobileSession`, inside its transaction) disables only the registrations bound to that verified session.
- **Consent and refinance endpoints** (`nativePushSettings.service.ts`, `nativePush.controller.ts`):
  - `GET/PUT /api/push/consent` serves native sessions only (`403 NATIVE_SESSION_REQUIRED` otherwise). It reads and writes the `ALL`/`PUSH` row, and a re-grant after revocation starts a new interval.
  - `GET/PUT /api/push/properties/:propertyId/refinance-preference` runs behind `propertyAuthMiddleware`.
  - Enabling refinance alerts needs account consent, an active Expo registration and that platform's transport flag (`409` with `NATIVE_PUSH_CONSENT_REQUIRED`, `NATIVE_DEVICE_REQUIRED` or `NATIVE_TRANSPORT_UNAVAILABLE`). Turning it off always works.
  - Web notification settings, email consent and browser push are untouched. Every existing consent reader filters on `EMAIL`.
- **Shared policy and fan-out** (`services/nativePush/nativePushPolicy.ts`, `nativePushFanOut.ts`), used by the backend and the workers. Eligibility and timing:
  - Notifications are pushed only when non-routine.
  - The user's PUSH preference for the category can mute, snooze or quiet a notification. Critical notifications ignore quiet hours.
  - Savings and Benefits needs an explicit PUSH opt-in. Refinance is excluded here because it has its own path.
  - Radar follows the decision schedule. A deferred decision is never advanced.
  - Refinance uses the same readiness, confidence, rollout and cooldown safeguards as the web path. Its outbound gate is `WORKER_OUTBOUND_NOTIFICATIONS_ENABLED` plus `REFINANCE_PUSH_ALERTS_ENABLED`, never the web push flags. Its cooldown reads native history only.
- **Fan-out requirements and payloads.** Every candidate requires:
  - active consent with `consentedAt <= dueAt`;
  - a registration with `registrationStartedAt <= dueAt`;
  - property access;
  - a due time inside the 24-hour lookback.

  Rows are inserted conflict-safe, then a job carrying only the row ID is queued. Payloads use fixed templates and destination v1 (`ASK_HOME` with property and notification IDs; `REFINANCE_WORKSPACE` with property ID and snapshot ID). Source keys are the notification ID, or `refinance/<domainEventId>`.
- **Fan-out points.** Each is isolated in its own try/catch:
  - after the legacy enqueue in `NotificationService.create`, skipped for dry-run;
  - a separate 60-second due-decision query at the end of each radar delivery tick;
  - before the web decision in the refinance domain event handler.

  Dry-run notifications are marked `outboundSuppressed: true` in metadata. That key is present only on dry-run notifications, so the recovery poll never sends them.
- **Workers:**
  - `lib/fcmClient.ts`: HTTP v1 client with an RS256 service-account grant, using `FCM_DELIVERY_ENABLED` and `FCM_SERVICE_ACCOUNT_JSON`.
  - APNs payloads gain an optional `destination` key.
  - `jobs/sendNativePush.job.ts`: atomic claim of pending, due-retry and expired-claim rows. Before sending it rechecks device, owner, revision, start time, consent, refinance preference, access, lookback and transport. Backoff runs 5 min, 15 min, 1 h, 4 h, with at most 5 attempts. A dead token disables the device only at the matching revision.
  - `runners/nativePush.poller.ts`: every 5 minutes, and only while APNs or FCM is enabled, repairs missed fan-out over 24 hours (notifications, radar decisions, refinance events) and replays due rows.
  - The legacy push job now also filters `clientFamily: null`. Runner `native-push-poller` owns the `native-push-queue` consumer.
- **Evidence:**
  - Backend: `tests/unit/nativePushPhase0B.test.js` (17).
  - Workers: `tests/unit/nativePushDelivery.test.js` (20).
  - Related suites pass: push device service, Phase 0A session, notification create, legacy push/SMS job, radar delivery poller, refinance alert job, domain events.
  - `tsc` is clean for backend and workers.
- **Not yet verified:**
  - the database push;
  - a real APNs or FCM send;
  - a device tap through destination v1 (Phase 3);
  - the byte-for-byte web settings integration test, which needs a database.
- **Settings to configure:**
  - Workers need `APNS_DELIVERY_ENABLED` and `APNS_*` (`APNS_BUNDLE_ID=com.contracttocozy.app`), plus `FCM_DELIVERY_ENABLED=false` until Android tokens exist.
  - The backend reads the same two `*_DELIVERY_ENABLED` flags when someone enables refinance alerts.

1. **Native push infrastructure**
   - **Android FCM delivery:** Add `apps/workers/src/lib/fcmClient.ts` mirroring `apnsClient.ts` (`FCM_DELIVERY_ENABLED`, Firebase service-account secret in workers' k8s config). Keep **`FCM_DELIVERY_ENABLED=false`** until Expo registers Android tokens. Use an independent Expo job that skips only when both native transports are disabled. Select registered Expo IOS and ANDROID devices for the enabled transports. Disable dead FCM tokens with `disabledAt` and `disabledReason`.
   - **Device persistence.** Add nullable `PushDevice.clientFamily` with no default or backfill. Existing and future legacy registrations remain null. Only a verified Expo session writes `MOBILE_NATIVE` for iOS or Android. Keep the existing unique platform/token pair. Add a nullable registration revision for Expo that changes on ownership or token changes so stale jobs and provider responses cannot disable a reassigned device.
   - **Registration lifetime.** Add nullable `registrationStartedAt` and a nullable binding to the registering native session and its registration revision. Set the server timestamp and advance the revision on initial registration, owner change, reactivation, token replacement or cutover. Retire superseded registrations. Heartbeats and metadata updates preserve the timestamp. On authenticated re-registration bind the current session so a delayed logout from an older session cannot disable the device. Logout disables only a current Expo registration matching the verified user, session and revision. Leave unrelated devices and account consent intact.
   - **Registration boundary.** Derive family server-side for GET, POST and DELETE on `/api/push/devices`. Scope lists, updates and disables by authenticated owner and family. Preserve same-family account reassignment atomically, invalidate old pending sends and never transfer consent. A cross-family collision must leave the existing registration intact. Only an explicit Swift replacement at cutover may transfer registration after ownership verification, invalidating outstanding work and requiring Expo consent. Filter the legacy iOS worker by `clientFamily IS NULL` in addition to its existing predicates. Expo selects only active `MOBILE_NATIVE` devices.
   - **Dedicated native push-consent endpoint & worker gate:** Because `PUT /api/ask/notification-settings/consents/:category` hardcodes `channel: 'EMAIL'`, `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` is `['EMAIL']`, and `GET /api/ask/notification-settings` lists `PUSH` under `unavailableChannels` (`askNotificationSettings.service.ts:90-166`), **do not widen the shared email channel list or alter web notification settings**. Instead, add a dedicated Expo-authenticated endpoint **`GET/PUT /api/push/consent`** (body `{ granted: boolean }`) that reads/writes/revokes a single `NotificationChannelConsent` row with **`category: 'ALL', channel: 'PUSH'`**. Leave web push untouched and gate Expo sends on an active `{ category: 'ALL', channel: 'PUSH' }` consent row. No global Expo quiet-hours control in v1. Preserve category-specific timing rules independently of global email settings.
   - **Eligibility before enqueue.** Inventory radar, refinance, home briefing and all other PUSH producers. Preserve web eligibility, payloads, suppression, aggregation and enqueue decisions. Evaluate Expo eligibility independently, including native-only deployments. For refinance, check both the early outbound gate and preference mapping. Use enabled APNs/FCM and an active matching device independently of web subscriptions, WEB_PUSH_DELIVERY_ENABLED and VAPID keys. Preserve outbound controls, refinance enablement, property-specific explicit opt-in, cadence, cooldowns, quiet hours and scope rules. Require global native consent in addition to domain consent. Provide any missing category-specific opt-in through the domain preference contract. Suppress native delivery when evidence is incomplete.
   - **Refinance contract.** Add `GET/PUT /api/push/properties/:propertyId/refinance-preference` for verified Expo homeowners with current property access. Store `NativeRefinancePreference` uniquely by user and property with explicit enabled state, consent and revocation timestamps, cadence, sensitivity, quiet hours and timezone. Default off. Enabling requires deliberate property-level consent, active global Expo consent, an active eligible Expo registration and configured native transport. Allow revocation even when a device or transport is unavailable. Never derive consent from another channel.
   - **Refinance isolation.** Keep the existing browser writer, validation errors, Ask capture and EMAIL/PUSH rows intact. Evaluate Expo before web-only early returns, using the same financial readiness, confidence, outbound policy, timing and suppression safeguards. Read current consent at enqueue and dispatch. Keep Expo delivery history separate so native sends cannot consume browser or email cooldowns, bypass domain-wide limits or change existing alert decisions.
   - **Delivery persistence.** Add `NativePushDelivery` per recipient device. Store a stable source event key, optional `notificationId` reference, `pushDeviceId`, registration revision, intended user, property where applicable, category, status, attempts, claim time, next attempt, sent time, provider ID and sanitized failure reason. Enforce uniqueness on source event key and device. Use the canonical notification ID as the key for notification-backed sends and a namespaced domain event ID for Expo-only events. Both enqueue paths must use the same key for the same event. Never create a browser PUSH delivery or extra visible inbox item just to obtain an ID. Keep `NotificationDelivery` and its notification/channel uniqueness, status, claims and retry semantics unchanged for web and legacy Swift.
   - **Fan-out points.** At immediate notification processing in `notification.service.ts` and due radar decisions in `radarNotificationDelivery.poller.ts`, invoke the same idempotent Expo fan-out independently of the legacy enqueue. Preserve existing queue calls, job IDs, payloads, claims, timestamps and claim release. Evaluate native-only events outside web subscription, pending-row and transport guards, including a separate due-decision query for radar. Respect deferral, aggregation and dry-run restrictions. Isolate Expo errors from legacy results.
   - **Missed fan-out recovery.** Proposed defaults are a five-minute native poll and a rolling 24-hour lookback. Page by due time and ID through immediate notifications, radar decisions and supported Expo-only domain events. Persist `dueAt` on the native delivery using notification creation time, radar evaluation time or deferred release time, and domain event creation time respectively. Radar-linked notifications follow the decision schedule exclusively. Never advance a deferred alert. For each candidate require an active matching owner and family, non-null `registrationStartedAt <= dueAt`, and active global and required category grants each with `consentedAt <= dueAt` and no revocation. Re-grant starts a new consent interval. Require current property access, applicable domain and transport policy, matching registration revision and no successful send. Never use device creation or heartbeat timestamps as ownership evidence. Recheck these conditions before dispatch, including on retries. Skip ambiguous, suppressed, expired and dry-run events. Insert only missing event/device pairs with conflict-safe inserts, leaving existing outcomes untouched. Record scan failures and gaps beyond the lookback for diagnosis. This pass repairs missing rows only. Existing rows follow the replay policy below.
   - **Enqueue and replay.** Persist eligible device rows before queueing a dedicated Expo job carrying only the native delivery ID. A separate native poller claims due pending rows, retryable failures and expired claims atomically. Use bounded backoff and terminal failure handling. Recover queue-add failures and worker interruption without relying on legacy replay. Existing pollers and `SEND_PUSH_NOTIFICATION` never select native records. Expo workers write delivery outcomes only to `NativePushDelivery`.
   - **Native outcomes.** Recheck authorization, consent and active device ownership before dispatch. Track outcomes and retry transient failures per native PushDevice only. Check the intended owner and registration revision again before sending or applying a provider result. Skip stale work and successful recipients. Disable permanently invalid tokens only for the matching registration. Native retry state must survive a successful web send and must never rerun web push or overwrite its status. Handle token changes, permission withdrawal and account switches without transferring consent.
   - **Native destination v1.** Define a versioned payload with a destination kind and only the necessary opaque identifiers (property, session, execution or canonical record). Use generic lock-screen text. Resolve the current authorized workspace on tap per Phase 3. Never execute an action from the payload.
   - **Expo-only payloads.** Each supported category supplies a fixed lock-screen template and an allowlisted destination builder. For refinance, use “You have an update in Ask Cozy” with the refinance workspace kind, property ID and opaque source reference from the validated transition event (`refinanceTransitionAlert.job.ts:273-283`). Use `refinance/<domainEventId>` as the stable source key. Persist the template key and versioned destination on the native delivery row for retries. Never copy raw event text, amounts, addresses or arbitrary URLs into the payload. Suppress delivery if the event lacks a valid mapping or authorized target. No Notification row is required.

---

### Phase 1: Expo Dev Client Scaffold & Ask-Only Core Shell
**Goal:** Ship a runnable internal iOS + Android Dev Client build with complete auth/MFA, the Ask-only shell, and foundational rendering.

**Implementation status (2026-12-29).** Built in `apps/mobile` (see its README): Expo SDK 58, Expo Router, React Query, SecureStore with biometric gating, the session manager, the full auth and account lifecycle, homes, the Ask shell with history and attachments, the six first answer cards with the permanent fallback, redacted telemetry and the JPEG pipeline. Decision 1 is resolved: the unpublished Swift app is retired and production uses its bundle ID `com.contracttocozy.app` (development and preview builds add a suffix). Phase 1 gap pass (same day): telemetry carries the build number, OS version and a per-request correlation ID (the client sends `X-Request-Id`, which `requestId.middleware.ts` adopts); reduced motion is honored; contrast is measured by a test (text 4.5:1, control outlines 3:1, both themes); `expo-haptics` confirms sends and attachments; attachments stay with their conversation, can be removed, and reload with it; older-build behavior is tested against server-shaped fixtures that a backend test validates against `AskExecutionResponseSchema`. Those fixtures confirmed that real follow-up buttons are `START_WORKFLOW` actions, which Phase 1 disables until the Phase 2 workflow handlers exist. Evidence: 103 Jest tests, `tsc`, Metro bundles for iOS and Android, `expo prebuild` for both platforms and `expo install --check`; CI runs these in `.github/workflows/mobile-quality-gates.yml` on Node 24 (React Native 0.88 needs 22.13+). Not yet verified: a native simulator or device build, VoiceOver and TalkBack passes, Android behavior of `requireAuthentication` on each rotation, and any run against a real backend. No crash-reporting vendor is configured; `setTelemetrySink` is the hook.

**Phase 1 review fixes (2026-12-29).** All four review findings were confirmed in code and fixed in `apps/mobile` only.
- **Session generations.** The session generation changes on sign-in, sign-out and every local credential drop. `http.ts` records the generation each request was sent under, and:
  - doesn't send a request if the session changes while its token is being read;
  - discards a response that arrives after a change, as `SESSION_CHANGED`;
  - never retries across a change.

  Automatic refresh-and-resend is now for `GET` only. A write's `401 INVALID_TOKEN` goes back to its caller, because the error handler can return that code after a handler has run.
- **Credential storage.** Every credential write and clear runs in order through one queue. A rotation from an ended session never persists. A sign-out during sign-in wins and the sign-in reports `SESSION_CHANGED`. Sign-out writes a `ctc.signedOut` marker before deleting: while the marker is set, `read()` returns no credential and retries the delete. Only a successful sign-in write lifts it, and if lifting fails the sign-in fails. If neither the marker nor the delete works, the person is told.
- **Conversation drawer.** It resets rows, paging, menu, rename and the archive filter when the home changes. It ignores responses from an earlier home or filter, and requests each page cursor only once.
- **Foreground refresh.** On resume, `401`, `403 ACCOUNT_SUSPENDED` and `403 ACCOUNT_INACTIVE` purge local state and return to sign-in. Network errors, 5xx responses, stale responses and unrelated 403s keep the session.
- **Evidence.** 230 Jest tests, `tsc` and an iOS bundle. Each new regression test was checked to fail with its fix removed.

**Phase 1 second review fixes (2026-12-29).** Three more findings, all confirmed and fixed in `apps/mobile` only.
- **Sign-out marker read fails closed.** If the `ctc.signedOut` marker cannot be read, `read()` returns `unavailable`: nothing is restored and nothing is deleted. The app shows a "We couldn’t check your sign-in" retry screen (new phase `unavailable`, handled like offline) with Try again and Sign out.
- **Biometric changes are generation-checked.** The biometric write and its rollback each run only if the session is still current and not signing out. Each one writes the credential current when the queued step runs, never one captured earlier. A rotation adopts its new credential inside the same queued step as its write, so later queued writes already see it. A stale change alters nothing.
- **Drawer actions are generation-checked.** Pin, rename, archive and delete capture the drawer generation. If the home or filter changed while the request ran, they don’t reload, report or close the open conversation.
- **Evidence.** 236 Jest tests, `tsc` and an iOS bundle. Each new test was checked to fail with its fix removed.

**Phase 1 third review fixes (2026-12-29).** Both findings confirmed and fixed in `apps/mobile` only.
- **Route layout hooks.** `app/(app)/_layout.tsx` and `app/(auth)/_layout.tsx` now call `useStackAnimation()` before their auth redirect. A probe showed React 19 doesn't throw for this shape, since the redirect branch has no stateful hooks. It does log "change in the order of Hooks" and an internal "Expected static flag was missing" error whenever a mounted layout moves from redirecting to rendering. `layouts.test.tsx` keeps each layout mounted through every phase, using a real context like `useAuth`, and fails on any React error.
- **Drawer archive and delete.** These compare the finished request against the conversation open now (a ref), not the one open when they started. Opening another conversation while an archive is in flight is never undone.
- **Evidence.** 240 Jest tests and `tsc`. The layout and drawer tests were checked to fail against the previous code.

1. **Workspace & Build Setup (`apps/mobile/`):**
   - Resolve Swift distribution status, bundle ID, signing ownership, APNs topic and credentials before configuring iOS builds (§6).
   - Initialize Expo using the **current stable Expo SDK at kickoff** with TypeScript, Expo Router, TanStack React Query v5, `expo-secure-store`, `expo-local-authentication`, `expo-haptics`, and `eas.json` (`development`, `preview`, `production` profiles).
   - Configure Expo Dev Client builds (iOS Simulator, Android Emulator, and physical device profiles).

2. **Authentication, MFA, Biometrics & Account Lifecycle:**
   - Support registration, login, forgot/reset password, verification via the existing web email link and explicit return to the app. Refresh account status on resume. Handle expired or already-used links and resend via the public `POST /api/auth/resend-verification-by-email` (`{ email }`), because an unverified account cannot sign in and so cannot reach the authenticated `POST /api/auth/resend-verification`. The public route always answers `202` with the same message, returns no token, never changes the account, sends at most one email per address per 60 seconds and is limited to 5 per hour per email and 20 per hour per IP (`429`). Offer resend on the registration success screen, after a login refused with `EMAIL_NOT_VERIFIED`, and on an expired or invalid link, with a 60-second countdown, as web does (`components/auth/ResendVerificationEmail.tsx`). Preserve verification restrictions. [Code-traced] `apps/backend/src/services/auth.service.ts` `requestVerificationEmailByAddress` and `routes/auth.routes.ts` `/resend-verification-by-email`.
   - After authentication, load authorized homes. With no home, offer inline creation, address confirmation, correction and retry, then open the first Ask conversation. With multiple homes, validate the saved selection or prompt for one. Handle unsupported roles without exposing homeowner data.
   - **MFA Challenge flow:** Handle `mfaRequired: true` → TOTP 6-digit code screen (`POST /api/auth/mobile/mfa/challenge`) + Recovery Code fallback (`POST /api/auth/mobile/mfa/challenge/recovery`).
   - **Token storage & biometric unlock:** Store the refresh token in `expo-secure-store`. When the user opts in to Face ID / Touch ID / Biometric unlock, store the refresh token with **`requireAuthentication: true`** (OS Keychain/Keystore hardware gating, not just a UI lock screen), with a single-flight refresh interceptor for expired access on protected API calls only, excluding authentication and logout. Keep access tokens in memory. On launch unlock the stored refresh credential and restore through Phase 0A. Persist its replacement before releasing waiting requests. Cancellation stays locked, invalidated keys or failed secure writes require sign-in, and transient outages allow retry. Never loop on refresh failures. Only retry safe reads automatically. Reconcile writes as described in Phase 2.
   - **Account & Settings.** From the Ask avatar expose profile, property selection, email preferences, sign-out, deactivation (`POST /api/users/account/deactivate`) and deletion (`DELETE /api/users/account`). Render only email controls from `/api/ask/notification-settings` and its email update endpoints. Ignore the web-specific PUSH entry in `unavailableChannels` on Expo. Add working native controls in Phase 3 once Phase 0B is available. Preserve the web response and presentation.
   - **Sign-out.** Stop new work and bound the wait for any in-flight rotation. Send the latest available SecureStore refresh credential as Bearer to `POST /api/auth/mobile/logout`, bypassing automatic refresh. Server-side session-bound cleanup works without an access token. Always clear credentials, reconciliation IDs, in-memory queries, drafts, temporary files and pending destinations. Ignore late responses. Return to login even when offline, biometric access is denied or the credential is unavailable. Report unconfirmed revocation or device cleanup without claiming remote success.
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

**Implementation status — Wave 2A, first slice (2026-12-29).** Built in `apps/mobile`:
- *Actions.* `START_WORKFLOW` buttons, list-row actions (`CONVERSATION_CONTINUE`, `MUTATE_RECORD`, `FILTER_RESULT`), capability "Explore in Ask" launches and typed Suggested Next Actions are sent as new Ask messages with `launchContext` (`surface: 'MOBILE_ASK'`, source execution, declared operation and entity) or `suggestedActionSelection`, matching the web dispatch; the server re-validates all of it. Follow-ups come only from the latest answer; typed actions replace text suggestions, and a governed answer with none shows none (web `followUps.ts`). Links and `NAVIGATE` stay disabled; `DISMISS` and `REMIND_LATER` wait for Wave 2B (`OPEN_FILE_INTAKE` shipped in its second slice).
- *Pending interactions.* `CLARIFICATION` (options by `optionId`, free text, never mind), `PROPERTY_SELECTION`, `ENTITY_SELECTION` (answered from the list's row buttons when the selection list has them, as on the web), `CONFIRMATION` (read-only and editable fields, explicit-consent rule, destructive styling, expiry) and `COMMAND_RECOVERY` ("Check status" re-submits the same confirmation version). Each runs through `recoverAsk('execution')`: the app reads `GET /api/ask/mobile/revisions/execution/:id`, sends it as `expectedRevision` with one operation ID per intent (also the `idempotencyKey` for confirm and clarification), shows the fresh state on `409 ASK_MOBILE_CONFLICT`, looks up a lost or 5xx response under the same ID and revision, and withdraws the answer when access is lost. The result replaces the answer in place; a home switch drops late results.
- *Blocks.* `METRIC_ROW`, `ASSUMPTIONS`, `LIMITATION`, `CAPABILITY_LIST`, `RELATED_RECORDS` and `OUTPUT_ARTIFACTS` (12 of 33). Related and created records are named, not linked.
- *Evidence.* 125 Jest tests, including 12 server-shaped fixtures that `apps/backend/tests/unit/mobileAskFixtures.test.js` validates against `AskExecutionResponseSchema`; `tsc`; iOS and Android bundles. Nothing has run against a real backend or device.
- *Capture forms (2026-12-29, second slice).* `captureRequests` render as inline forms (`src/ask/capture.ts` rules, `src/ask/CaptureForms.tsx`): scalar questions, `GROUP` forms (group titles as sections, `when` conditions), `RELATIONAL_UPDATE`, `RELATIONAL_SELECT_CREATE` (pick existing or add new) and the shared `RecordEditor` (sections, collapsed sections, `visibleWhen`, changed markers, server `editor.errors`, the whole record sent with hidden fields blank). Every field type the backend uses is covered: `BOOLEAN`, `SINGLE_SELECT`, `MULTI_SELECT`, `DOCUMENT_MULTI_SELECT` (uploading added in Wave 2B, third slice), `INTEGER`, `DECIMAL`, `NUMBER`, `MONEY`, `SHORT_TEXT`, `LONG_TEXT`, `TIME`, `APPROXIMATE_DATE`. Answers match the server's validator (`captureFeatureContext.validateInputValue`): only active fields, empty optional fields left out, numbers as numbers, "not sure" as `null`, `{ $skip: true }` for "Skip for now". Financial and security forms need the consent tick, including before picking an existing record (`askCapture` refuses without it). Submissions go through `POST /captures` with `recoverAsk('execution')` and the operation ID as `idempotencyKey`; `409 ASK_CONTEXT_VERSION_CONFLICT` shows the refreshed answer the server sends with it, and `ASK_CAPTURE_NOT_ACTIVE` reloads the answer. A request with an unknown field type keeps the update notice. Not carried over from the web: drafts kept across app restarts, the appliance-label scan hand-off, and the web's per-tool layouts (mobile uses one form layout). `apps/mobile/src/__tests__/fixtures/captureCatalog.json` holds the 78 catalog definitions; a mobile test checks every one renders as a form, and `mobileAskFixtures.test.js` fails when the copy drifts from the live catalog. Evidence: 138 Jest tests, `tsc`, iOS/Android bundles, backend fixture test 17/17. Not run against a real backend or device.
- *Wave 2B, first slice (2026-12-29): the seven blocks and the coverage manifest.* `TABLE` (one stacked card per row, first column as title, "Showing N of M" from `totalCount`), `TIMELINE` (dates at their recorded precision, categories, meta, row actions), `TASK_GUIDE` (eyebrow, chips, step outline with done/skipped/current/upcoming, tip, main facts, history, notes holding their action), `WORKFLOW_PROGRESS`, `PROGRESS` (the domain's percent and basis as a bar, metrics, next steps as actionable rows), `PRIORITY_LIST` (bucket badges, reason, due date, the "review" launch and timing filters sent with the same `launchContext` as the web: `HOME_ACTION` + `actionId`, `HOME_ACTION_FILTER` with an empty entity) and `ENVIRONMENT_REPORT` (summary, current conditions, insights with recommended steps and source, preparation checklists, questions, an incomplete-sources note). 19 of 33 blocks. Row actions on these blocks reuse the Wave 2A dispatch; the environment report passes the same entity per row as the web (an insight without a record is its own entity). Not carried over: the priority list's acknowledge/remind-later controls (they call a separate Home Actions route, not Ask), the timeline's search, filters and story playback, and the environment report's charts, history and hazard detail. The coverage manifest `apps/mobile/docs/mobile-op-coverage.json` is generated by `apps/backend/scripts/mobile-op-coverage.ts` from `ASK_OPERATION_DEFINITIONS` (234 operations) and the mobile decoder's `SUPPORTED_BLOCK_TYPES`: per operation it records `missingBlockTypes` and `rendererReady` (computed: 215 of 234 today) and hand-entered `verified.ios` / `verified.android` dates, `exclusion` and `notes`, which regeneration keeps. Only an operation verified on both platforms counts as `usable` (0 today: nothing has run on a device). `mobileAskFixtures.test.js` fails when the manifest is stale and prints the coverage line on every run. Evidence: 147 Jest tests, `tsc` (mobile and backend), iOS/Android bundles, backend fixture test 20/20.
- *Wave 2B, second slice (2026-12-29): file intake.* A sheet (`src/intake/IntakeSheet.tsx`, rules in `src/intake/intakeFlow.ts`, state in `src/intake/useIntake.ts`) follows the web `AskIntakeDialog` step for step. It opens from an answer's `OPEN_FILE_INTAKE` action, preset to its `intakeKind`, and from the composer's "+" menu ("Add a file to my home records"). Step 1: take a photo, choose a photo, or choose a PDF, and pick who can see the file. Photos are re-encoded as JPEG under 10 MB (`prepareUpload`). Step 2: say what the file is ("Let Cozy decide" or one of `config.kinds`, or only the `choice.options` when the server asked). An inspection report also needs its type and date. Reading needs the AI-processing consent; an appliance label is read on our server, without that consent, and a label photo is read as soon as it is kept. "Keep without reading" and "Remove file" are offered here. Step 3: accept, edit or reject each proposed detail (inspection findings are accept/reject only), type in a needed detail the reader missed (`details`), and then "Add to my home" (`promote`). A label draft can be edited (name, fields, room), saved (`PATCH label`), added to inventory (`label/confirm`) or rejected (`label/dismiss`); a rejected or orphaned label can be read again. The done state asks the result's follow-up question ("Show my warranties", etc.) as the next turn of the conversation behind the sheet, never a link. The same file uploaded again opens the kept record where it was left (`PROPERTY_RECORD_DUPLICATE_CONTENT` → `details.recordId`).
  - *Recovery.* Every call runs through `recoverAsk('intake')`. The upload sends `mobileRecovery` as JSON text in the multipart form, and the ledger reserves the record under the operation ID (`res.locals.mobileUploadId`). A lost upload is looked up through `GET /api/ask/mobile/operations/:id`, and its `resourceId` opens the kept file. It is uploaded once more, with the same ID and the same prepared bytes, only when the server never saw it; the temporary JPEG is kept until the upload settles. Each later step reads `GET /api/ask/mobile/revisions/intake/:recordId` once per intent and names it as `expectedRevision`: `409 ASK_MOBILE_CONFLICT` shows the fresh view with "This file changed since it was shown", and a lost or 5xx response is looked up, then resent at most once with the same ID and revision. Otherwise "Check again" is offered. One step runs at a time, checked synchronously, so a same-tick double tap sends nothing twice. Closing the sheet or switching homes drops late results.
  - *Failure copy.* Known codes get our own sentence (the web `FAILURE_COPY`), the server's message is shown only for a 4xx the person can fix, and otherwise the step's own default.
  - *Not carried over.* Drop and paste, the add-item form's "Scan the label instead" preset (room and name), and resuming a chat attachment through "Save to Home Records".
  - *Evidence.* 168 Jest tests (`intakeFlow.test.ts` 13, `intakeSheet.test.tsx` 8); the double-tap test fails with the guard removed. The fixtures in `src/__tests__/fixtures/intake.ts` are typed against the generated `AskIntakeView`, since the backend has no runtime schema for intake views. Also `tsc`, `expo install --check` and iOS/Android bundles. Nothing has run against a real backend or device.
- *Wave 2B, third slice (2026-12-29): uploads inside capture forms.* A `DOCUMENT_MULTI_SELECT` field with `allowUpload` and `uploadTarget: 'HOME_RECORDS'` offers its `uploadLabel` button (take a photo, choose a photo, choose a PDF). Every backend field that allows uploads uses that target: negotiation attach, maintenance evidence, project documents and the activation-context evidence. A field with any other target offers no upload. As on the web (`AttachEvidenceControl` → `uploadRecordForWorkflow`), the file is kept at once as a household Home Record through `POST /api/properties/:propertyId/records`, with its title as the file name. Its description, record type and sensitivity come from `uploadRecord`, and `recordTypeFrom` keeps the button off, with "Choose what the document is first, then upload.", until the answer it depends on is given. `uploadRecord.notice` is shown before the picker opens. The new record appears as a selected choice and its ID joins the answer, which is sent as before. Logic is in `src/ask/recordUpload.ts`; the control (`DocumentUpload`) is in `src/ask/CaptureForms.tsx`.
  - *Differences from the web.* With room for one, the upload replaces the choice; the web keeps the earlier choice and drops the upload. With room for several, a full field asks for one to be unselected first. The form's send button is off while a file uploads.
  - *Recovery without the ledger.* The records route does not run `recoverAsk`, and this slice changes no backend code. A resend is still safe, because Home Records refuses a file whose bytes it already keeps and names that record (`PROPERTY_RECORD_DUPLICATE_CONTENT` → `details.recordId`). So a lost or 5xx response is sent once more with the same prepared bytes, and the duplicate answer gives the record kept by the first attempt. If it is still unknown, the app says "We couldn’t confirm the upload. Try again: the same file is never kept twice." The temporary JPEG is removed after the upload settles. One upload at a time per field, checked synchronously.
  - *Where it works.* The Ask screen gives forms the selected home (`UploadHomeContext`); without one, the picker still works and says uploading is not available here.
  - *Evidence.* 178 Jest tests (`recordUpload.test.tsx` 10), with a server-shaped `captureDocumentUpload` fixture that `mobileAskFixtures.test.js` validates (21/21). Also `tsc`, `expo install --check` and iOS/Android bundles. Nothing has run against a real backend or device.
- *Wave 2B, fourth slice (2026-12-29): documents.* These follow the web `DocumentResultList`, `PropertyRecordAskDetail` and the three download strips (`src/documents/documents.ts` rules, `src/documents/DocumentViews.tsx`).
  - *Document lists.* In `document-lookup-groups` and `property-documents` (DOCUMENT_LOOKUP, PROPERTY_SUMMARY), each row's title opens its current record inline, one row at a time. A `PROPERTY_RECORD` row reads `GET /api/properties/:propertyId/records/:recordId`, so record-level visibility applies. A `DOCUMENT` row reads the legacy `GET /api/documents/property/:propertyId/:documentId`. The 404's code tells "removed or no longer visible" (`PROPERTY_RECORD_NOT_FOUND` / `DOCUMENT_NOT_FOUND`) from "this home is no longer available to you", and other failures say the record could not be loaded. Row actions (Archive, Restore, etc.) dispatch as before.
  - *Opening the file.* This is a deliberate difference from the web, which leaves downloading to its Home Records page: Ask on mobile never links to a desktop page, so "Open the file" opens the current version's short-lived link (or the legacy `fileSignedUrl`) in the phone's viewer through `Linking.openURL`. A record download is logged with `register-download` without waiting on it, as the web does. A version that is still being checked, quarantined or missing is not opened, and the reason is shown.
  - *Ready exports.* `HOME_RECORD_EXPORT_STATUS` (`HOME_REPORT_EXPORT`), `MATERIAL_SPECS_LIST` (`MATERIAL_SPEC_EXPORT`) and `PERMIT_TRACKER_STATUS` (`PERMIT_DISCLOSURE_EXPORT`) rows whose status is `Ready` get a download button. It fetches a fresh link (`/api/reports/exports/:id/download`, `/materials/exports/:id` `signedUrl`, `/permits/disclosure/:id` `fileUrl`) and opens it.
  - *Share links.* A shared home report ("Shared until …" rows, or the `HOME_RECORD_EXPORT_SHARE` receipt) gets "Share the link": the token is read fresh from `/reports/exports`, refused when revoked or expired, and the link `WEB_URL/reports/share/<token>` (the public redacted copy, meant for someone else) goes to the share sheet, which includes Copy. No link is kept in the answer.
  - *No backend change.* Fixtures `documentLookup` and `exportStatus` are validated by `mobileAskFixtures.test.js` (23/23).
  - *Evidence.* 186 Jest tests (`documents.test.tsx` 8), `tsc`, `expo install --check`, iOS/Android bundles. Nothing has run against a real backend or device.
- *Wave 2B, fifth slice (2026-12-29): the guided-journey workspace.* This follows the web `GuidanceJourneyWorkspace` and `GuidanceJourneyList` (`src/ask/journeys.ts` rules; the cards are in `src/ask/blocks/Blocks.tsx`).
  - *The workspace.* The Guidance Overview's `guidance-journey-workspace` (a TASK_GUIDE from GUIDANCE_JOURNEY_CONTINUE) shows, in order:
    - where the journey stands: the producer's progress label, with a bar whose width is the producer's completed/total;
    - the steps, as one horizontal strip (the web's phone layout), so they never push the current step down;
    - the current step, with its facts, its primary action, and the "add a missing detail" actions;
    - what has been recorded;
    - when no step is left, a closing note instead of the current step.
    Skip and dismiss are the producer's QUIET actions, kept behind "More". Nothing shown is computed here.
  - *Opening in place.* "Open journey" in the `guidance-journeys-items` list is read the way the web reads it (`presentInConversation: false`). The same request goes in this conversation's session, so the server keeps its history and context, but it is not added as a turn (`useConversation().readInPlace`, through `ReadInPlaceContext`). The journey replaces the list inside the card, with "All journeys" to go back and its boundary note below. Its own actions name the read that opened it as their source.
  - *Fresh reads.* Every open reads the journey fresh. If it is no longer available, the list returns with what the server said ("This journey was dismissed. Your journeys are listed below."), or a plain failure line. Going back, or switching homes, while a journey is opening drops the late result.
  - *Differences from the web.* The web keeps the opened journey in the result's view state across a reload; mobile does not keep it, and a reopened conversation shows the list. The web layout leaves out the SECONDARY "add a missing detail" actions; mobile shows them with the current step.
  - *No backend change.* Fixtures `journeyList` and `journeyWorkspace` are validated by `mobileAskFixtures.test.js` (25/25).
  - *Evidence.* 193 Jest tests (`journeys.test.tsx` 5, two more in `conversation.test.tsx`), plus `tsc`, `expo install --check` and the iOS and Android bundles. Nothing has run against a real backend or a device.
- *Wave 2B status.* The planned slices are all built. Acknowledge/remind-later shipped with the Phase 2 review fixes below.
- *Wave 2C (2026-12-29): comparisons, charts and lifespan.* These five blocks follow their web renderers. The cards are in `src/ask/blocks/Wave2C.tsx`; the rules are in `src/ask/blocks/wave2cRules.ts`, each one a port of its web helper. 24 of 33 block types now render natively.
  - *COMPARISON* (refinance, coverage, upgrades, sell/hold/rent, quotes, permit readiness):
    - One card per option, in a horizontal snap-scroll strip.
    - Each card shows the option's badges (their basis is the accessibility hint), its summary, its attributes and its own actions.
    - A value is marked "Leads" only where the server set `leading`. The "At a glance" lines come from those marks alone (web `comparisonLeaders`), so the phone never ranks options itself.
    - The option `amount` is not shown, matching the web.
  - *SCENARIO_COMPARISON* (HVAC repair or replace): the direction sentence, the current and what-if verdicts with up to four reasons each, the scenario's assumptions, and its actions.
  - *LIFESPAN* (appliance failure risk):
    - One bar per item on a shared year scale (`lifespanScaleMax`), furthest through its life first (`lifespanOrder`): the age fill, the dashed typical-life band and an age marker.
    - The status label is the server's.
    - Items with no age are listed with their "add the year" actions.
    - The "Showing X of Y." note follows the web `collectionNote`.
  - *TREND_CHART* (refinance rate history, break-even):
    - Drawn with `react-native-svg` (15.16.0, Expo-pinned; new dependency). The value range and mapping are the web's: FIT pads by 12%, ZERO keeps zero in view.
    - Drawn on the chart: the series, area fills, ticks, category labels, opportunity windows, reference lines, markers and highlights.
    - Below the chart: a legend with each series' last value. A reference line outside the range is said in words.
    - The rate-history chart keeps the web's "Both rates / 30-year / 15-year" switch.
    - Screen readers hear the web's summary sentence. "Show the numbers" lists every value.
    - Chart range actions (e.g. "Last 52 weeks") are ordinary Ask actions.
  - *INSIGHT_BOARD* (do-nothing simulator): each section in its declared layout:
    - BARS: range bars scaled to the section's largest maximum, at least 4% wide;
    - CARDS: tone-accented cards with their actions;
    - STEPS: numbered steps;
    - DISCLOSURE: collapsed until opened.
  - *The decoder* checks each new block's shape. A trend chart whose series do not have one value per category is treated as unknown (update notice) instead of being drawn wrong.
  - *Differences from the web:*
    - Tap or drag on any chart to read a point's values; the web inspects only the rate-history chart, by hover.
    - The web's Auto/Card strip/Table choice for comparisons, and its Sell/Hold/Rent path visuals (which parse currency strings on the client), are not carried over: the strip is the phone layout, and every value shown is the server's.
    - The web rebuilds a missing rate-history chart from the rate table for older servers. The current producer always sends the chart when there are two or more points, so mobile does not.
    - The web's id-specific SUMMARY cards for refinance, ownership costs, break-even and the like render as the generic summary on mobile; their content is the same.
  - *Coverage.* The manifest was regenerated: 223 of 234 operations are renderer-ready (was 215). What is still missing is Wave 2D's types (DECISION_PROGRESS, WHY_NOW, PREFERENCE_REFERENCE, OUTCOME_SUMMARY, RECOMMENDATION_CHANGE, MONITOR, CHANGE_SUMMARY). The "newer server" fixture now uses MONITOR as its unknown block.
  - *Evidence:*
    - 202 Jest tests, including 9 in `wave2c.test.tsx`;
    - fixtures `refinanceComparison`, `hvacScenario`, `applianceLifespan`, `rateHistoryChart`, `breakEvenChart` and `doNothingBoard`, validated by `mobileAskFixtures.test.js` (31/31);
    - `tsc`, `expo install --check`, and the iOS and Android bundles.
    Nothing has run against a real backend or a device; the SVG chart has not been seen on a screen.
- *Wave 2D (2026-12-29): proactive insights, monitors, changes, decisions and outcomes.* These nine blocks follow their web renderers. The cards are in `src/ask/blocks/Wave2D.tsx` and the rules, ported from the web, in `src/ask/blocks/wave2dRules.ts`. **All 33 block types now render natively**, and the coverage manifest counts 234 of 234 operations renderer-ready. That is a necessary condition only: none is verified on a device, so `usable` stays 0.
  - *MONITOR* (refinance rate monitor):
    - The status is read fresh from `GET /api/ask/monitors/:id` when the card appears, as on the web.
    - Pause or Resume, and Stop behind a confirmation, go through `PATCH /api/ask/monitors/:id`. Only the producer's `edit-monitor` action is shown.
    - The route sets an absolute status and has no recovery ledger, so a lost or 5xx response is settled by reading the monitor. If it already has the asked status, the change happened; otherwise the same action is resent once. If the outcome is still unknown, the card says so and never tries a third time (`src/ask/monitor.ts`).
    - A 404/403 hides the controls ("This monitor is no longer available.").
    - One change at a time, checked synchronously.
  - *CHANGE_SUMMARY* (home change summary):
    - Consecutive changes are grouped into one list in the Thread (web `BlockSequence` → `groupChanges`), with the web header, urgent and important counts, and "Looking for older history?" carrying the HOME_TIMELINE_EVENTS action.
    - Each row opens in place: why it matters, when, source and its review action. A Recorded row is dated by when it was recorded; a Due date is read as a calendar date (UTC).
    - The row's `linkedAction` is a desktop page, so it is not shown (Ask on mobile never links to one).
  - *DECISION_PROGRESS*:
    - Lifecycle and context are shown as two separate chips.
    - A stale or conflicted context shows the web's warning above the verdict.
    - Reasons are listed; limitations open on tap.
  - *DECISION_TRACE*: collapsed until opened.
  - *WHY_NOW*, *RECOMMENDATION_CHANGE*: the previous verdict struck through → the current one; the web's category sentence; the changed factors.
  - *PREFERENCE_REFERENCE*: visibility, expiry and "Answer without this preference", which sends the producer's question as a follow-up.
  - *OUTCOME_SUMMARY*: verification and dispute badges, a superseded entry dimmed, the observed cost, and the limitation.
  - *PROACTIVE_INSIGHT*:
    - "Cozy noticed this", with source and freshness, the affected home or candidate, why now, and its actions.
    - The available dispositions are *listed* ("Notification controls available: …"), exactly as on the web, which does not run them from an answer either. No disposition route is called. Mobile adds no write the web does not make.
    - No current operation declares PROACTIVE_INSIGHT or DECISION_TRACE in `allowedBlockTypes`; both render if a producer sends them.
  - *Fixtures:* `rateMonitor`, `homeChanges`, `hvacDecision`, `hvacOutcome` and `proactiveInsight`.
    - Every schema type now renders, so `newerServer` carries a `FUTURE_BLOCK` the schema does not know.
    - `mobileAskFixtures.test.js` checks that fixture's other blocks against the schema, and checks that exactly one block is the newer type.
    - That is the only backend change (a test file).
  - *Evidence:*
    - 210 Jest tests, including 8 in `wave2d.test.tsx`. The double-tap test fails when the guard is removed (3 sends).
    - The backend fixture test passes 36/36.
    - `tsc`, `expo install --check`, and the iOS and Android bundles pass.
    Nothing has run against a real backend or a device.
- *Phase 2 review fixes (2026-12-29).* All five findings were confirmed in code and fixed in `apps/mobile` only (no backend or web change). Where earlier notes in this section say an action, intake step or intake upload is resent once after a "not found" lookup, or that its revision is fetched when it is sent, these fixes replace that behavior.
  1. *Revision binding.* An action or intake step names the revision read together with what is on screen (`bindExecution`, `bindView`), not one fetched at the tap. The revision is read first, then the answer or file, so an edit between the two reads can only cause a conflict. If the revision could not be read, the next tap shows the latest version for review and sends nothing.
  2. *Operations that outlive the app.* `src/state/pendingOperations.ts` saves each action, intake step, intake upload and attachment in the secure store before it is sent, and removes it once settled.
     - It stores identifiers, account, home, route and revision only; never a message, form values or file contents. At most 20 entries, for 24 hours, all removed at sign-out.
     - `src/state/reconcile.ts` and `useRecoveryNotices` look up what was left behind at launch, on return to the app, when a screen lets go of an operation, and every 30 seconds while one is still running. This is read-only. A notice on the Ask screen says what happened and opens the conversation, file or documents.
     - An operation is not handed over while its request is still on the wire, because a lookup could find no record of a request that is about to arrive.
  3. *No automatic resend of an action, step or upload.* A lookup that finds no record, or a recorded `UNKNOWN`, is shown as unresolved with "Check again" and "Try again". Only "Try again" resends, with the same operation ID, body and revision. After an app restart there is no body to resend, so the notice sends the person to the current state instead.
  4. *Attachment recovery.* A 202 or lost response is settled from the ledger and the conversation's own attachment list (`src/ask/attachments.ts`). The converted photo is kept until then, and no second file can be attached meanwhile.
  5. *Priority-list controls.* Acknowledge and remind-later run on `POST /api/properties/:id/home-actions/:actionId/commands` with the web's timing rules (`src/ask/homeActionCommand.ts`). The route has no recovery envelope, so a failure is shown and the next tap is the retry. `DEFER` sends `consequenceAcknowledged: true`, which `HomeActionCommandSchema` requires and `UnifiedHomeSurface` sends. The web Ask `PriorityListBlock` omitted it, so its reminder button was refused wherever the server offers `DEFER`; fixed separately in Ask FRD revision 1.631.
  - *Known limits.* The ledger never runs an operation ID twice, so "Try again" on a recorded `UNKNOWN` returns `UNKNOWN` again; reopening the conversation shows the current state and allows a new action. Plain Ask messages (`send.ts`) are unchanged: they still resend once under the same ID after a "not found" lookup and are not saved on the device.
  - *Evidence.* 264 Jest tests (24 new), `tsc`, and the iOS and Android bundles pass. Reverting each fix in a scratch copy (17 single changes across the five) makes at least one test fail. Nothing has run against a real backend or a device.
- *Phase 2 second review fixes (2026-12-29).* Three more findings, all confirmed and fixed in `apps/mobile` only.
  1. *Nothing is sent without its recovery entry.* `pendingOperations.save` reports `saved`, `outstanding` or `failed`, and only `saved` lets an action, intake step, intake upload or attachment go out; otherwise the person sees why and can try again. A store that cannot be read is no longer taken for an empty one, so earlier entries are never overwritten. An unsettled entry is never dropped to make room: at 20 entries, settled and expired ones go first, then new ones are refused. Signing out clears a store that stays unreadable.
  2. *An unsettled operation blocks a second one.* `save` refuses (`outstanding`) when an earlier operation of the same account and home on the same answer, kept file, intake upload or conversation attachment has no known outcome. This runs in the same serialized step as the write, so it holds before the first lookup and while offline. `useRecoveryNotices` also returns `held`, which disables only the affected controls and says why. A known outcome frees them at once; an unconfirmed one frees them when the person has opened the current state or dismissed the notice. Entries still expire after 24 hours, which also ends the block.
  3. *A notice stays until its resource is on screen.* It is removed after the file's view, the conversation (with its file list, for a shared file) or the documents answer has loaded, or on Dismiss. A failed or overtaken load keeps it.
  - *Evidence.* 278 Jest tests, `tsc`, and the iOS and Android bundles pass. Reverting the fixes one at a time in a scratch copy (16 changes) makes at least one test fail each time. `askRecovery.test.tsx` drives the Ask screen itself. Nothing has run against a real backend or a device.
- *Phase 2 third review fixes (2026-12-29).* Both findings confirmed and fixed in `apps/mobile` only.
  - *Malformed index.* Only an absent index counts as empty. Malformed JSON or anything but a list of IDs is a storage failure: nothing is sent and the index is left as it is. The message now adds that signing out and back in clears a store that keeps failing.
  - *Dismissal across a home switch.* `dismiss` checks that its account and home are still the ones on screen, both when it is called and after the removal. If not, it only forgets the operation; it no longer looks up the previous home or cancels the new home's lookup.
  - *Evidence.* 284 Jest tests and `tsc` pass; removing each of the four checks makes a test fail. Nothing has run against a real backend or a device.
- *Phase 2 status.* All four waves' block renderers are built. Still open:
  - Per-operation device verification, which is what the plan's milestones count.
- *Earlier review fixes.* an action in flight on an answer blocks a second tap synchronously (a same-tick double tap could otherwise let the second intent's conflict overwrite the first's result), and a capability that is not ready shows its reason instead of a launch button. Optional editable confirmation fields cannot be cleared from either client: `EditAskConfirmationSchema` requires a non-empty value.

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

Push integration depends on Phase 0B and the Phase 1 shell. Other device features can proceed independently.

1. **Push Notifications & Deep Linking (Explicit Web Changes Required):**
   - Request OS notification permission on an explicit homeowner opt-in prompt (not cold launch), register native APNs/FCM token via `POST /api/push/devices`, **grant push consent via `PUT /api/push/consent` (`{ granted: true }` → writes `{ category: 'ALL', channel: 'PUSH' }`)** so the native consent gate allows pushes at launch, and rely on session-bound logout for sign-out cleanup. On denial offer Settings guidance. Explain account-wide consent versus device permission and the absence of a global Expo quiet-hours control. Read account consent from `GET /api/push/consent` and show device permission from native OS APIs separately. Use `DELETE /api/push/devices` for explicit installation removal and revoke global consent only on account-wide opt-out. Refresh registration on token change. In the inline refinance settings show a separate property-specific Expo alerts control using the Phase 0B refinance endpoint. Explain that global consent alone does not enable financial alerts. Keep browser settings independent.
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

**Implementation status (2026-12-29).** Built in `apps/mobile` and `apps/frontend`; no backend change. Details are in the app's README.

- *Differences from the plan above.* The two `/.well-known` files are route handlers, not files in `public/`, because the Apple team ID and Android signing fingerprint are deployment values that are not in the repository (`APPLE_TEAM_ID`, `ANDROID_APP_LINK_SHA256`). They answer with an empty, valid association until those are set. The routes set `application/json` themselves, so `next.config.js` is unchanged.
- *Links and taps* share one resolver. A target waits in memory through unlock, sign-in and MFA. Choosing to sign out drops it; a session found ended at launch does not. A notification opens as its Ask question or conversation, never as a website page. Another home is opened only after the person agrees.
- *Web login* returns only to `/dashboard/ask` with `propertyId`, `sessionId` and `executionId`, and only for homeowners. Every other login keeps its existing destination.
- *Reconnect* runs in order: session, homes, unsettled operations, then data. Nothing is queued while offline.
- *Checked:* 315 Jest tests, `tsc`, 20 deliberate breakages each caught by a test, iOS and Android bundles, `expo prebuild` for both platforms (entitlements and intent filters inspected), and the web production build served locally with both association files and the `/app/ask` redirects requested over HTTP.
- *Not checked:* anything on a device or simulator, a real push, a verified universal or app link, speech recognition, a run against a real backend, and VoiceOver or TalkBack.
- *Phase 3 review fixes (2026-12-29).* All four findings confirmed and fixed in `apps/mobile` only.
  - *Reconnect:* a connection alone no longer allows sending. Submissions stay disabled, and taps keep waiting, until the session and homes are confirmed and unsettled operations were looked up. A failed check is retried (3, 10, then every 30 seconds) or at once with "Try now". The banner says which state it is.
  - *Push registration:* the choice is saved on the phone before the server is told, and settled after it answers. A step that fails or whose answer is lost shows as "couldn't confirm", with both "Finish turning on" and "Turn off on this device". Settling never grants or revokes the account's consent. Turning off is tracked the same way, so an unconfirmed turn-off is finished later instead of being registered again.
  - *Voice:* listening stops when the home or conversation changes or another screen opens, a permission answered afterwards starts nothing, and a new run waits for the cancelled one's last event.
  - *Token upkeep:* registration is repeated on return to the app and after a reconnect (the server treats an unchanged token as a heartbeat). Failures are recorded without the token and shown in settings.
  - *Checked:* 331 Jest tests, `tsc`, iOS and Android bundles, and 19 more deliberate breakages, each caught by a test.
- *Phase 3 second review fix (2026-12-29).* Confirmed and fixed in `apps/mobile` only. A push request now belongs to the account that made it from the moment it is asked for, before the permission prompt or the queue. That is checked again right before every registration, removal, consent change and local write, so a request left over from a signed-out account does nothing. 339 Jest tests, `tsc`.
- *First phone test and fixes (2026-12-29).* iOS build 6 (`d0b89cf8`) on an iPhone through iPhone Mirroring, against the live server.
  - *Worked:* update with the session kept, starters, answers, switching homes, history, and return from the background.
  - *Failed:* the account push setting and refinance alerts did not load. The cause is not confirmed; the live API may predate Phase 0B or lack its schema. Links could not be tested because the website's Phase 3 changes were not live.
  - *Not tested:* typing, voice, camera, turning notifications on, links, offline and reconnect, cold start, signing out, and Face ID.
  - *Fixed in code, not yet on a device:* app and notification icons; "Try again" for settings that did not load; Back fixed at the top of Notifications; the latest question scrolls into view on asking, answering and opening a conversation; repeated facts in task rows; Face ID availability is read again on return to the app; and the web deployment now passes `APPLE_TEAM_ID` and `ANDROID_APP_LINK_SHA256`, which it did not before.
- *Second phone test (2026-12-29).* iOS build 7 (`fcb53998`), same setup.
  - *Worked:* cold start with the session kept, Back and "Try again" on Notifications, task rows saying each fact once, a new question scrolling into view, a typed question sent and answered, and the four "+" options.
  - *Still failing on the server:* the push setting and refinance alerts. A new maintenance answer still had the paging sentence removed in FRD 1.632, so the live API was not on the latest code. The website's Phase 3 changes were not live either.
  - *Found and fixed in code, not yet on a device:* an answer could stop about 160 px too far down (the previous answer's follow-ups go when a new one arrives, and the position was read before that settled); reopening a conversation could open at its first question (the list kept the previous one's measurements); and a section disappeared while "Try again" was loading.
  - *Unclear:* the icon was still blank in TestFlight; the Home Screen was not checked. The status bar is missing inside the app through mirroring only as far as known.
  - *Not tested:* voice, camera, photo and PDF pickers, turning notifications on, links, offline and reconnect, signing out, and Face ID.
- *App redesign (2026-12-29).* `apps/mobile` only: no website, PWA or API change. Still one Ask surface with no tab bar.
  - *Look:* new light and dark colours, Poppins headings with the system body font, one drawn icon set, floating header and composer (iOS 26 glass where the phone has it, a solid surface elsewhere), bottom sheets, grouped lists, and a light and dark launch screen.
  - *Home:* a drawn house, a card with what needs attention from the existing concierge response (loading, unavailable and nothing-due are each said plainly), and suggested questions.
  - *Answers:* headline first, a "First up" card, filter chips, room tiles, and rows that open a sheet when they have two or more actions. A row with one action keeps its button. Ordinary notes are quiet text; cautions stay cards.
  - *History:* grouped by day, with search through the existing `POST /api/ask/sessions/search`.
  - *Native parts added:* `expo-font`, `expo-glass-effect`, `expo-splash-screen`, `expo-system-ui`. The app version is 0.2.0, so a new store build is required and updates stay off older builds.
  - *Checked:* 360 Jest tests, `tsc`, iOS and Android bundles, native project generation for both platforms, and the real screens drawn in a desktop browser with sample data in light, dark and large text. *Not checked:* any phone or simulator, including the glass effect, sheet dragging, keyboard behaviour, VoiceOver and TalkBack.
  - *Open:* whether to offer a photo of the owner's own home in place of the drawing. That would need storage.
- *Third phone test (2026-12-29).* iOS build 8 (0.2.0, `7037496c`), iPhone Mirroring, live server, dark mode.
  - *Worked:* the new design throughout, including iOS glass; suggested and typed questions; the latest question in view on asking and on reopening a conversation; sheets opening and closing; history search; homes, account and notifications. The push setting and refinance alerts, which failed in the first two tests, now load. The app icon shows in TestFlight and search.
  - *Found and fixed in code, not yet on a device:* a white flash on opening in dark mode (the navigator's default background); text showing through behind the header; history reopening on the last search; Home slightly too tall, and changing under the finger while loading; a room's sheet not showing its items (now read from the existing room insights endpoint, for viewers too) and repeating its name; arrows on Pin and Archive; and the error screen having no dark colours.
  - *Not tested:* turning notifications on, voice, camera and file pickers, links, offline and reconnect, signing out, the on-screen keyboard, light mode, VoiceOver, and any action that changes a record. The Face ID option was not offered; it may be unavailable through mirroring, so check it on the phone itself.
- *Fourth phone test and full UI pass (2026-12-29).* iOS build 9 (0.2.0, `dce23fac`) on the phone, then all 34 sample answers and the main screens in the browser preview, in light and dark, with large text on a selection.
  - *Worked on the phone:* the third test's fixes, account, homes, notifications (top part), the attach and add-a-file sheets, and the maintenance, Home Actions and repair-or-replace answers.
  - *Found and fixed in the app, not yet on a device:* Home's "Start now", "See all" and suggested questions sent only their words, which the server could refuse (they now carry the context the website sends); overlapping chart labels; code-style labels ("REPAIR FOR NOW"); one evidence row repeated per action; typed dates (number pad, dashes added); the add-a-file sheet's old look, with who can see the file now set before choosing it; pages cut off above the bottom edge; and a long home name or large text running into the drawn house.
  - *Found and fixed on the shared server, needs a server deploy:* see inline workspace FRD 1.633.
  - *Open:* a short cream flash from iOS's own launch snapshot in dark mode. The app's launch files are correct, so a cached snapshot is suspected but not proven.
  - *Not tested:* the same items as the third test.
- *Conversation redesign (2026-12-29).* Answers on the phone read as long forms: every item had equal weight, buttons stacked full width, and counts were repeated. App only; no server or website change.
  - *Answer:* a colored panel with the subject's picture when the summary is the answer, plain text when it introduces a list. The producer's supporting line stands in for the long body, as on the web.
  - *Buttons:* one full-width button for the main thing to do; the rest are compact and side by side.
  - *Home actions:* the first is open, the rest are rows, six at a time. Details, review, acknowledge and remind-later are in each row's sheet. Summary counts are dropped when the filters show them.
  - *Tables:* one amount column sits at the right with a bar where values compare; a sorting column becomes a badge (`src/ask/answerLayout.ts`).
  - *About this answer:* sources, assumptions and informational notes are behind one row that names them. Cautions, emergencies and notes with something to do stay in view.
  - *Around it:* a placeholder while Cozy thinks, a short settle-in for new answers (off with Reduce Motion), "Ask next" cards, a weather panel, timeline points and side-by-side comparison values.
  - *Checked:* mobile tests and the browser preview only (light, dark, large text). Then on a phone, below.
- *Fifth phone test (2026-12-29).* iOS build 11 (0.2.0, `168b6f58`), dark mode.
  - *Worked on the phone:* "Start now" and "See all" on Home, the thinking placeholder, answer panels, home action rows and their sheets, cost bars and badges, "About this answer", "Ask next", history and new conversation.
  - *Found and fixed in the app, not yet on a device:* the ranked home actions were listed a second time (the website already hides the repeat); guidance for one action repeated its name in every section (now one card); internal facts ("Execution", "Work state"); summaries whose bullets repeated the body; the panel missing when an optional form followed the answer; warning marks alone on a line; the question box staying tall after sending; and the conversation showing under the question box with a hardware keyboard.
  - *Open:* the cream launch flash in dark mode is still there on a new build; restarting the phone has not been tried. "How is the weather affecting my home?" is not understood by the server. The FRD 1.633 server changes were not live during this test.
  - *Not tested:* saving anything (acknowledge, remind later, forms), light mode and large text on the phone, and the on-screen keyboard.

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
| Signed session continuity | Expo and legacy | Both signed Expo tokens and the persisted row share one ID. | For password, TOTP and recovery, verify signed claims across three consecutive rotations, a lost-response retry and logout. Check stable session ID, preserved MFA, fresh refresh identifiers per rotation, identical retry pair and revoked final state. Compare legacy claim shape and issuance behavior to baseline. |
| Route and limiter isolation | All | Dedicated refresh verification and Expo counters leave existing limits intact. | Test access-token rejection at mobile refresh/logout, refresh-token rejection on protected APIs, malformed Bearer IP limits, account and MFA limits, credential-specific refresh and session logout limits. Trigger Expo throttling and verify legacy auth counters and responses stay unchanged. |
| Credential isolation | All | Preserve token-type validation and legacy refresh parsing. | Reject refresh credentials as API access, access tokens as mobile refresh, mixed mobile refresh sources and cross-family session use. Verify web cookie refresh with empty body and CSRF token, existing body handling and unchanged errors. |
| Claim parsing and CSRF | All | Legacy claims and exemptions remain intact. | Compare parsed legacy access tokens and request context before and after. Verify Expo session propagation, wrong-owner, revoked and malformed session rejection. Assert exactly three added exemptions and no cookie-only mobile refresh or logout. |
| Existing logout | Web, PWA, Swift | Preserve hash-matched revocation, status, response and cookie clearing. | Compare successful, missing-token, mismatched and repeated logout under equivalent authenticated requests. Verify no native retry coordination on legacy sessions. |
| Logout and account closure | Native | Local purge runs even when remote logout fails. Account closure respects ownership. | Check revoked session and retry state, concurrent refresh, offline sign-out, device cleanup failure, unaffected other sessions on ordinary logout, deletion conflict and successful purge. |
| Sign-out without access | Expo | Refresh proof revokes only the bound session. | Test missing or expired access, failed refresh, valid predecessor, repeated logout, reassigned installation, another session on the same account, cancelled biometric unlock and offline cleanup. Verify no new token issuance and no stale response restores credentials. |
| Settings and sequencing | Web, PWA and Expo | Phase 1 email works independently of Phase 0B. | Start Phase 1 without push services. In Phase 3 return web PUSH unavailable alongside granted native consent and denied OS permission. Verify distinct controls, no contradictory web warning on Expo, independent refinance consent and unchanged web settings. |
| **Dedicated native push-consent endpoint (`GET/PUT /api/push/consent`)** (Phase 0B) | Web, PWA | `PILOT_CONFIGURABLE_NOTIFICATION_CHANNELS` stays `['EMAIL']`; `GET /api/ask/notification-settings` and `PUT /api/ask/notification-settings/consents/:category` are untouched; native push consent writes `{ category: 'ALL', channel: 'PUSH' }` via its own `/api/push/consent` endpoint. | Backend integration test asserts web `GET /api/ask/notification-settings` (including `PUSH` in `unavailableChannels`) and `PUT /api/ask/notification-settings/consents/:category` responses are **byte-for-byte unchanged**. |
| Generic consent list | Web | Keep GET /api/notifications/channel-consents multi-channel. | Return ALL/EMAIL and ALL/PUSH in both orders with opposite grant states. Verify web displays and edits only matching email consent and leaves push untouched. |
| PUSH producers and transports | Web, PWA, Swift, Expo | Preserve web eligibility independently. Native delivery requires consent and applicable domain settings. Legacy Swift registrations remain isolated. | Trace radar, refinance and briefing from event to outcome for web-only, native-only and mixed accounts. Include missing category consent, revoked consent after enqueue, Android-only, disabled FCM, invalid tokens, partial success and duplicate retries, and no double sends across Swift and Expo. |
| Web delivery parity | Web and PWA | Existing producer and worker behavior stays intact. | Compare web-only enqueue counts, recipients, payloads, retries and final status with the baseline. Process old jobs. Verify native-only refinance without web configuration or subscription sends zero web pushes. In mixed accounts a failed native send retries without repeating successful web sends and vice versa. |
| Delivery persistence and replay | All | Independent claims and outcomes at both fan-out sites. | Run legacy and Expo replay together for web success/native failure and web failure/native success. Only the failed path retries. Check unchanged successful status, provider call counts and enqueue timestamps. Exercise missing web rows, deferred radar, concurrent fan-out, enqueue failure, stale claims and dry runs. |
| Missed fan-out and app-only alerts | Expo | Reconciliation respects original eligibility and reconstructs safe destinations. | Simulate a crash before insert and partial device coverage. Repeat overlapping scans. Verify only missing pairs are inserted once. Cover lookback boundaries, late consent, revoke/re-grant, ownership changes after due time, reactivation, heartbeat-only updates, token replacement, missing timestamps, dry runs and deferred radar. Send and retry a refinance event without a notification row. Assert generic text, stable destination, suppression for invalid targets and no legacy writes. |
| Device ownership | Swift and Expo | Legacy null-family records remain visible to legacy callers and eligible for legacy APNs only. | Seed null-family iOS plus Expo iOS/Android devices. Check same-account lists, forged family input, registration collisions, token refresh, account reassignment, stale disable responses, logout and explicit cutover. Verify unchanged legacy recipients and no duplicate APNs calls. |
| Refinance opt-in | Web, PWA and Expo | Separate property-level preferences and delivery history. | Enable Expo with no browser subscription or VAPID and verify unchanged EMAIL/PUSH rows. Preserve browser errors WEB_PUSH_NOT_CONFIGURED and WEB_PUSH_SUBSCRIPTION_REQUIRED. Test each direction of opt-in and revocation, missing global consent, revoked property access, cooldowns, quiet hours and confidence suppression. |
| Ask contracts and recovery | Web and native | Keep existing builds usable as contracts evolve. | Compile compatibility fixtures, build web, exercise unknown types and run §4 interruption cases across all six pending kinds. |
| Existing Ask writes | Web | No added locking, revision requirements or validation for ordinary requests. | Compare edits, duplicate submissions and confirmations with and without existing keys and correlation IDs. Assert identical responses, errors and effects and no entry into mobile recovery. |
| Online-first storage | Expo | No persistent Ask content. | Inspect storage after restart, interruption and logout. Verify reconnect rechecks access and resolves outstanding IDs without replaying writes. |
| Links and taps | All | Claim only `/app/ask/*`. Preserve existing browser routes. | Verify both association files return JSON without redirects, signed-in and signed-out navigation through MFA preserves all three IDs, invalid return destinations fail safely and stale or unauthorized taps disclose nothing. |

---

## 6. Recommended decisions and remaining dependencies

| # | Decision | Recommended Default | Alternative / Trade-Off |
|---|---|---|---|
| 1 | **Existing SwiftUI iOS App (`apps/ios/ContractToCozy`)** — **decided 2026-12-29: retired; Expo uses `com.contracttocozy.app`** | **Retire `apps/ios` if unpublished** (per `DEPLOYMENT.md:217-224`, not to be published before MFA — eliminating bundle-ID and duplicate-`PushDevice` concerns); if already published, replace it with Expo iOS and reuse its bundle ID at cutover | Ship as two separate apps with distinct bundle IDs — requires scoping `PushDevice` by `bundleId` to prevent duplicate pushes to the same user. |
| 2 | Expo refresh retries | Return the identical encrypted pair stored transactionally in PostgreSQL for 45 seconds with separately versioned keys. | Re-rotation can invalidate the first response while it is in flight. Separate Redis writes leave a failure interval after database commit. |
| 3 | Expo consent and preferences | Global ALL/PUSH consent plus separate property-level refinance opt-in. Honor category timing rules. | Defer global Expo quiet hours. Keep browser and email settings independent. |
| 4 | **Shared Ask Contracts & Docker Context** | **Staged Option A:** Generate into `apps/mobile` first + CI compatibility check vs `apps/frontend`; mobile lead / Ask contract owner reconciles semantic drift before Stage 2 replaces frontend copy (keeps per-app Docker contexts untouched) | **Option B:** Move Docker build contexts to repo root + root workspaces + `packages/ask-contracts/` replacing both backend and frontend copies. |
| 5 | **Deep-Link Path Prefix & Web Fallback** | **New narrow `/app/ask/*` prefix** + additive web redirect `/app/ask/*` → `/dashboard/ask?propertyId=...&sessionId=...&executionId=...` + optional `/login?returnUrl=...` | Claiming `/dashboard/*` would hijack existing mobile-web / email links for users who install the app. |
| 6 | **Push Transport for Android & Role Scope** | **Direct FCM alongside existing direct APNs** (`FCM_DELIVERY_ENABLED=false` until Expo registers Android tokens); **Homeowner-only, Ask-only surface** | Expo Push + receipt polling; Provider mobile app deferred. |
| 7 | Offline access | Online-first with in-memory queries and protected reconciliation IDs. | Defer offline reading. |
| 8 | Authentication boundary | Dedicated Expo controllers under `/api/auth/mobile` reuse existing policy and services. | Avoid platform-header branching on legacy endpoints. |
| 9 | Session lifecycle | Create the Expo session ID once, preserve it through rotation and use refresh proof for logout. | Legacy rotation correction shipped separately (see §2 Token issuance and rotation). |
| 10 | Delivery schedule | Phase 0A enables Phase 1. Phase 0B runs alongside client development and supplies Phase 3 push. | No dependency on Expo notifications for the core Ask experience. |

---

## 7. Requirements and verification scope

Follow the [sole homeowner interface FRD](../product/ASK_COZY_SOLE_HOMEOWNER_INTERFACE_FRD.md), [inline workspace FRD](../product/ASK_COZY_INLINE_WORKSPACE_FRD.md) and [guided journey continuation design](../product/ASK_COZY_GUIDED_JOURNEY_CONTINUATION_FRD.md). Preserve canonical domain ownership, authorization, confirmation and current-state recovery.

Section 2 retains the v6 audit snapshot and adds code traces for v7 through v8.2. Historical command counts describe that snapshot. Refresh the inventory when generating contracts. The roadmap and matrix describe proposed work and planned verification. No runtime, device or store verification is claimed for v8.2.

- *Live prompt run (2026-12-29).* 63 prompts typed into iOS build 11 (0.2.0, `168b6f58`), mostly in the fuller home, covering every answer layout. Not run: the rest of the prompt library (variations, buyer, attachment, export, voice and viewer cases, delete and monitor prompts). No form was submitted.
  - *Changed in the app, not yet on a device:*
    - Rows: buttons moved into each row's sheet; a row whose only action is to choose or open it does that when pressed; long rows are cut short with the full text in the sheet; repeated and "Unknown" facts dropped; file names shown as words.
    - Summaries: smaller type for long headlines and for later summaries; a body or chip that repeats the headline dropped; text no longer runs under the picture. One heading over a list with one section; label and value lists drawn as figures; numbered steps drawn as steps.
    - Emergencies: a red card with numbered steps in the server's own words and a button that opens the dialer at 911; the advice lines are no longer buttons.
    - Comparisons: every option under each measure, without swiping, then each option's own notes. Ways to order a list moved out of the filter strip into their own control. The environment paragraph is left out when the figures and insights under it say the same.
    - Forms: dates chosen from a calendar (`src/ui/DateField.tsx`) instead of typed; options hold several lines; main button full width with the way out under it; the question asked once.
  - *Server wording, not changed here:* the "For an established home, this guidance emphasizes…" opening on many answers; the technical limitation text on saved results; the weather question that matched nothing; "What's changing around my home?" and its clarification.
  - *Checked:* mobile tests, type check, iOS and Android bundles, and a browser preview (light, dark, large text).
- *Ideas from other apps, first set (2026-12-29).* App only, not yet on a device.
  - *Built:* copy or share an answer from a button under it or by holding it (`src/ask/shareText.ts`; its cautions go with it, and an answer still asking for something is not offered); placeholder shapes instead of spinners on Home, history, room contents and document details (`src/ui/Skeleton.tsx`); pull to refresh on Home and history; buttons and cards that spring under the finger (`src/ui/Tap.tsx`), with haptics for choices and finished changes; a tick that draws itself when a change is completed (`src/ui/DoneMark.tsx`); and a home picture that follows the hour and the season, with snow only in states where it is usual (`src/ui/sceneLook.ts`). All of it is still when Reduce Motion is on.
  - *Next build, needs native parts:* a Home Screen widget, zoom transitions for rooms (Expo still calls them alpha), and shortcuts on the app icon.
  - *Left out on purpose:* a bottom tab bar, actions reachable only by swiping, more glass, icons without labels.
- *Room status on the tiles (2026-12-29).* From a second look at homeowner apps (Tody and Sweepy show the state of each room). Not yet on a device; needs the backend deployed.
  - *Server:* `GET /api/properties/:propertyId/inventory/room-task-status` (`roomTaskStatus.service.ts`), read by the app only, so the website's room cards are unchanged. A task counts in the room it names, otherwise in the room of the item it is for. The due boundaries are those of the maintenance answer, and a test compares the two.
  - *App:* a tile says "1 overdue", "2 due soon", "1 open task" or "Nothing due soon", and its sheet lists those tasks with a way to the maintenance list. It is read when the tiles appear, so a reopened conversation shows today's. A room with no linked task, or a failed read, says nothing.
  - *Known gap:* nothing sets `PropertyMaintenanceTask.roomId`, so the "open tasks" badge the server already sends with rooms (which counts only that field) never appears on the website. Tasks not made for a recorded item (many seasonal ones) belong to no room.
- *Walk-around label scan (2026-12-29).* Several appliance labels photographed in a row, then checked and added together. App only: it uses the single-label intake routes unchanged. Tested with a stand-in server; not yet on a device.
  - *Where:* "Scan appliance labels" in the composer's + sheet, and "Scan labels in this room" in a room's sheet, which starts in that room. The single-label path through "Add a file to my home records" is unchanged.
  - *Queue (`src/intake/labelWalk.ts`):* one request at a time, because the server takes one unsettled upload per home. Each photo is kept in Home Records, then read on our own server. It carries on while the camera is open or the sheet is closed, and waits while offline. Recovery is the same as for a single file: saved to the device before sending, a lost answer is looked up, and nothing is resent unless the person chooses. An upload with an unknown outcome holds back later uploads. Ten labels at a time, matching the limit of 10 uploads a minute.
  - *Review (`WalkSheet.tsx`):* a card per photo with the photo, name, brand, model, serial and room. Nothing reaches the inventory until "Add N items to my inventory"; changes are saved to the draft first, then it is confirmed. One that is refused (already in the inventory) keeps its card and reason while the rest are added. Removing a kept photo moves it to the Home Records trash.
  - *Limits:* the list lives in memory. If the app is closed midway, photos already kept stay in Home Records, and choosing the same photo again picks it up. Changing home ends the walk.
- *Sixth phone test (2026-12-29).* iOS build 14 (`52500827`), Main Home, questions only. The label scan was not in that build. Seen working: seasonal home, placeholders, copy or share, maintenance, insurance, sale readiness, household, risk plan and frozen-pipes answers. Room tiles showed no status, and the open tasks looked at were seasonal or coverage tasks with no room shown, so this home could not show whether the new route is deployed.
  - *Changed in the app, not yet on a device:* what every row of a list says ("Accepted · Home tasks") is left to each row's sheet (`sharedDetails`); lower-case codes are worded and "ok", "Home Item" and "action center" dropped; a room's sheet shows its drawing, and more than three buttons share lines under the main one; the rooms answer says how to use it once; the message box shrinks when a long draft is cleared by a new conversation; household members have a person icon.
  - *Tests:* one test depended on today's date, which failed the Mobile Quality Gates on GitHub; its clock is now fixed.

### Slow answers and small app fixes (2026-12-29)

**Slow answers (server).** Code-traced, not measured in production; see `docs/operations/ASK_TURN_PERFORMANCE_MEASUREMENT.md` §8. An answer waited for a full Home feed build, used only for its optional next-step cards, and that build waited for outside services that were down. A finished answer now waits at most 1.5 seconds for those cards.

**App.**
- Choosing a photo no longer asks for access to the photo library. The system picker does not need it; only the camera asks.
- A refused camera or microphone, a file that could not be shared and an unconfirmed upload each show on a solid card (`src/ui/Notice.tsx`). A refused camera also offers a photo or a PDF. Messages that need no decision can be closed.
- The home buttons say where they lead: "See what to do" and "View full list".
- The "+" sheet says what becomes of each file: used in this conversation, kept with the named home, or kept and checked before an item is added.
- Large text no longer touches the edge of the home buttons.

Checked with tests and a browser preview in light, dark and large text. Not yet checked on a phone.

### Home screen that follows what is going on (2026-12-29)

The screen before the first question now changes with the home, and offers one thing to carry on with.

- **One "Continue" card**, never more than one: labels already photographed, else the active project or guided journey, else an open decision
  (`src/ask/pickUp.ts`). It opens inside Ask (or the scan sheet), never a desktop page, and the same subject is not also offered as a question. A
  part the server could not check is left out.
- **Order.** Something to do now, or a failed check, comes first. When nothing is urgent, what was already started leads.
- **Picture.** Tallest when nothing needs attention, smaller when there is a Continue card, so both cards and the questions fit one screen.
- **Labels survive closing the app.** `GET /api/ask/properties/:propertyId/intake-labels/waiting` (read-only, contributor and above) lists the
  person's own labels that were read but neither added nor removed; `LabelWalk.reopen()` reads each one back. The photo is not kept on the phone, so
  "See the photo" fetches it from Home Records when asked, and that is logged like any other download. A photo that was never uploaded is still lost
  when the app closes.
- The cards wait for both the home and the label lookup (4 seconds at most for the labels), so a card does not change under a finger.
- An app on an older server gets no waiting labels and is otherwise unchanged.

Not run: the new query against a real database, and the screens on a phone.

### "Whole home" and instant filters (2026-12-29)

- **Whole home.** `GET /api/properties/:propertyId/inventory/room-task-status` now also returns `wholeHome`: open tasks that name no room and are not
  for an item in a room (most seasonal ones). Every open task is counted once, in one room or here. The rooms answer shows it as a tile above the
  rooms, with its tasks and the way to the maintenance list. There is no tile when there are no such tasks, the read failed or the server is older:
  it never stands for "all clear". It is not added to answers about empty rooms or the rooms with the fewest items.
- **Instant filters (`src/ask/instantFilters.ts`).** In the unfiltered maintenance list, "Overdue" and "Due soon" show or hide sections already on
  the screen, with counts, and work offline. The server builds those two views from the same boundaries. Urgent, Completed, and every filter of a list
  already narrowed by status or date still ask the server.
- **Known limit.** The server is not told about an instant filter, so a follow-up question covers the full list; the screen says so while one is on.
- The filters now sit above the "First up" card, so choosing one does not move them.

Not run: the server change on real data, and the screens on a phone.

### One card for an appliance (2026-12-29)

- **What it is.** Any recorded item (appliance, system or other) opens one card from an answer's list, or from its room's sheet with a way back to
  the room. In order: open recalls, age against its expected life with the last saved repair-or-replace answer, warranties, open tasks, history,
  documents (opened in place), details and what is not recorded. App: `src/ask/ItemCard.tsx`.
- **Server.** `GET /api/properties/:propertyId/inventory/items/:itemId/card` (`itemCard.service.ts`), read-only, for anyone with access to the home. It
  reuses the rules other answers use: `warrantyStatus`, the room tile's task boundaries, `readItemLifecycle`, `inventoryMissingFacts`, role-aware linked
  records. Private history of other people is left out. No existing route or answer changed.
- **Honest gaps.** Each part is read on its own. One that fails is `null` and the card says it could not be read, never "none". Age needs a purchase date
  (never the install date); an end of life recorded on the item wins over the usual one. Dates recorded to a month or year are shown that way.
- **Advice.** The card shows only this person's saved answer that still matches the item's facts, and computes nothing. Heating and cooling items have
  their own decision, so no general advice is shown for them.
- **Buttons** ask in the conversation: review the recall, repair or replace, add its warranty, documents, edit details. Changes still go through Ask's own
  review. Viewers are offered no changes. A row's button for the same thing is not repeated.
- **Older server.** The sheet stays as it was. A list to choose from still chooses.

Not run: the server route on real data, and the card on a phone.

### Dead ends and small fixes after the experience review (2026-12-29)

- **Long maintenance lists.** The server sends 50 tasks per section. The app now offers "Show the next N" where the server says there is a next page
  (maintenance record, project records), as the web does; the answer that comes back shows only the section that moved on. A filter answered on the screen
  says "Showing the first 50 of 65" instead of claiming all 65. Asking the server for the filter would not help: it sends the same 50.
- **Appliance card.** All open tasks and all history open in place ("Show all 9 entries"). A task offers Complete and Reschedule (reviewed in Ask; not for
  viewers). A history entry shows its cost, note and the invoice or photo kept with it. An app newer than the server keeps the plain sheet.
- **Serviced items no longer read "Nothing recorded yet".** Completing a task records an event that names the task, not the item. The card now finds those
  events through the item's tasks. The write is unchanged. Ask's typed "history of my dishwasher" missed them until 2026-12-30 (see "One history for an appliance").
- **Home.** The main button uses the server's own name for the step when it is a review or check ("Review recall"); otherwise "See what to do", because
  pressing it only asks. "View full list" has no number: that answer lists every action, while Home counts one per group, so the two could disagree.
  Two suggested questions are on the screen with "More questions" for the rest, instead of a sideways strip.
- **Labels left to check.** The limit of 20 is applied after leaving out ones the person can't see, and older scans are no longer cut off at 200.

Not run: the server changes on real data, and the screens on a phone.

### "This week" on Home (2026-12-30)

- A card under what needs attention: tasks due in the next 7 days, warranties ending soon (the Warranties answer's own 60-day window), unread briefing
  updates, and tasks done in the last 7 days. Only lines with something to report show; with none there is no card. Each line asks for its own list.
- **Why not the Home Briefing alone.** The briefing reports each recorded change once. A task that has been due for days, or a warranty with weeks left,
  is no new change, so it would be missing. The dates are read live (`GET /api/properties/:propertyId/home-week`, `homeWeek.service.ts`); the briefing is
  one line, and is read without creating or marking anything.
- **The number on a line is the number in its list.** Both use the same rule, held by a test. For that the maintenance answer now understands "next 7 days"
  and "last 7 days"; before, it ignored them and listed everything. This also applies when they are typed on the web.
- Overdue tasks are left out, because the card above is about those. A part that could not be read is named. An older server has no route: no card.

Not run: on real data, and on a phone.

### Saving for a replacement, from the appliance card (2026-12-30)

- The Age section offers "How much should I save?" once an item is past half of its expected life (or past all of it). It opens the existing item funding
  answer (`CAPITAL_ITEM_FUNDING_GOAL`): cost, what is set aside, months to go, and the monthly amount. Offered from the middle, because near the end there
  is little time left to spread the cost. Not offered when the age is unknown.
- The answer now takes the exact item from the card. It used to find the item by the words of the question, so a home with two refrigerators was asked
  which one, and a name it did not recognise found nothing. Typed questions work as before.
- An item outside the capital timeline is said to be so, with the full plan to open. Asking may bring an out-of-date timeline up to date, as it does when typed.

Not run: on real data, and on a phone.

### Preview, crop and several pages (2026-12-30)

- A photo is now seen before it goes anywhere: turn, crop, undo, retake (or replace), and add pages. Before, choosing a photo saved it at once. Used wherever a
  file is chosen: sharing in a conversation, adding to Home Records, and the upload inside a form (`useFilePick`, `src/media/PageReview.tsx`). An appliance
  label is one photo, so it has no "Add a page". The walk-around label scan keeps its own quick camera. A PDF goes straight on; the app has no PDF viewer.
- **Several pages become one PDF** in the app (`src/media/pdf.ts`), because the server takes one file per upload. The finished file is made before the
  upload starts, so "Check again" and "Try again" still send the same bytes. One photo stays a JPEG. Up to 10 pages in Home Records; 5 in a conversation,
  because the server reads only the first 5 pages of a scan there. Pages are made smaller until the file is under 10 MB.
- **The server's safety check and photos.** `scanBufferForThreats` refuses a PDF containing the bytes `/JS`. Compressed photo data contains them by chance,
  about once in 16 MB, so a 5 MB scan would be refused about one time in four. The app encodes such a page again. The check itself is unchanged, so a
  scanned PDF made elsewhere can still be refused by mistake.
- **No new native component.** It uses what the app already has, so there is no version change. It does not find a page's edges or straighten a page
  photographed at an angle; that needs a native scanner (VisionKit, ML Kit) and a new app version.
- An inspection report made from photographed pages has no text for the server's inspection reader, the same as any scanned PDF.

Not run: on a phone. The camera, real image editing, dragging by touch and the finished PDF's upload are untested there.

### One history for an appliance (2026-12-30)

- **The card and the typed question read the same history** (`apps/backend/src/services/itemHistory.service.ts`): the item's own events, and those of its
  maintenance tasks, which name the task and not the item. The rules are the ones both had: this home only, current and not deleted, and a private event
  only for the person who recorded it. The typed answer is shared with Desktop, so completed maintenance now shows there too; its layout is unchanged.
- The typed answer still lists the latest 50, but now says how many there are. It used to give the number listed as the total.
- **No end to the card's history.** The card comes with the latest 200. If there are more, "Show earlier entries" reads the next 200
  (`GET /api/properties/:propertyId/inventory/items/:itemId/card/history?after=…`). The place is the last entry's date and id, so an entry added or removed
  meanwhile neither repeats nor hides another. A page that fails keeps what is shown and can be tried again. An older server still only gives the number.
- **"How old is my roof?"** is answered from the year on the home profile, with the age. The test that expected an inventory lookup was from before that
  change (2026-11-13) and is corrected. A roof recorded only as an inventory item, with no year on the profile, is still answered "isn't recorded" (open).

Not run: on real data, and on a phone.

### Phone test of the scan, history and "This week" pushes (2026-12-30)

- **Worked on the phone** (Main Home, nothing saved or sent): choosing several photos in order, turn, crop by dragging a corner and a side, add and remove a
  page, the leave question, the Home Records and conversation wording, the page limits; "This week" and where its rows lead; the item card with real data;
  "How much should I save?"; typed item history.
- **Fixed after it.** Undo went back to the original photo; it now goes back one change at a time. Typed item history opened with the item's missing details;
  it now opens with the history. "60 updates in your briefing" counted 51 repeats of one line; the count, in both places, is now of the rows listed.
- **Open then** (dismissed since, see below). The Basement furnace showed a toy recall. The matching rule was corrected on 2026-12-15, but the check never withdraws a match made before.
- Not tested: the camera (not available through iPhone Mirroring), sending or saving a finished scan, history past 200 entries, a maintenance list past 50,
  and a completed task in an item's history (this home has none).

### Uploads never left the phone, and no way back to the home screen (2026-12-30)

- **Found on the phone.** Sending a two-page scan to a conversation failed at once ("We couldn't confirm whether your file was shared"), and again on retry;
  the server had no record of it. Expo installs its own `fetch`, whose FormData code throws on a `{ uri, name, type }` file, so conversation files, Home
  Records files and appliance labels all fail the same way before anything is sent. The tests replaced the network and could not see it.
- **Fixed.** `api/multipart.ts` (`UploadForm`) builds the body itself and `media/formFile.ts` reads the file; the three uploads use them. A file's name goes as
  `filename*`, so spaces and accents arrive as they are. A file that can no longer be read says so. Its output was read back by the server's own parser
  (multer): exact bytes, name and fields. **Not yet sent from a phone**; that needs a new build.
- **Home screen.** From an answer the only ways back were "New conversation" in the history, or picking the same home again. A house button now sits beside
  the history button on every conversation. It is not a tab bar: the home screen is a conversation with nothing asked yet, and the one left stays in the history.
- The toy recall on the Basement furnace was dismissed in the app; the check that made it still never withdraws old matches.

### Explore: what Cozy can help with, in the app (2026-12-30)

The server already sent the app its topics and ideas (`discoveryTopics` and `capabilityGroups` in the home overview); the app ignored them. Now shown, with no server or web change:

- **Home screen:** Home care, DIY & Projects, My Home Record (each with its live status when the server vouches for it) and More ideas. These replace the Rooms, Records and History buttons.
- **Explore screen** (`src/ask/Explore.tsx`, rules in `exploreIdeas.ts`): shortcuts, topics, six groups of ideas and a search that also knows other words for an idea. Looking around sends nothing. A question is sent once, with the operation the server declared and the idea it came from, as on the web.
- **Choosing one:** "Continue a DIY project" and "Add a missing detail" list what can be chosen (`GET /api/ask/target-selectors/:id`, already used by the web). A list that can't be read says so and is never shown as nothing to choose.
- **From any answer:** an Explore row at the top of Conversations; the question starts a new conversation. On iOS the two screens close one after the other, because closing both at once leaves the back one open.
- **When something is missing:** without the overview the shortcuts still work and there is Try again; offline the questions are not buttons; an idea needing more access says so.

Not included: All homes and choosing several conversations at once. Not yet seen on a real phone.

### All 62 Explore questions asked on the phone: first round of fixes (2026-12-30)

The answers themselves were fixed on the server (FRD 1.636). In the app:

- **Emergency first.** Explore opens with Call 911 (opens the dialer; the person still presses call) and Emergency Help. Any caution that says to call 911 has the button too.
- **Real counts.** The home card says how many things need attention now, not how many the server sent (it sends three). An older server still gets the old wording.
- **"Was due"** for a day that has gone by, on the home card and in lists.

Not in this round: internal wording, the empty upgrade drafts, cut-off filters and dates, long introductions, plainer idea names and their grouping. Not yet seen on a phone; needs the server deployed and a new build.

### All 62 Explore questions: second round (2026-12-30)

Server wording and the upgrade list are in FRD 1.637. In the app only (the website's Explore is unchanged):

- **Plain names** (`plainIdeas.ts`): "Check a contractor's quote", not "Service Price Radar". The server's name still finds it in a search, what it asks is unchanged, and an idea the app doesn't know keeps the server's name and place.
- **Where things are:** coverage, warranties and policies are under Protect your home; appliance condition and failure risk under Maintain; sell/keep/rent and break-even under Compare and decide. Three ideas that opened the same thing as another are folded into it.
- **Back** returns to where the page was left.
- **Long introductions** to a list start as two lines with More; a screen reader hears all of it.
- **Filters** open at the start, and move only if the one in use would be out of sight. A row too long for two lines starts with its date. "2026-12-24" reads Dec 24, 2026, "medium confidence" starts with a capital, and a heading with nothing under it is left out.

Not yet seen on a phone.

### All 62 Explore questions: third round, forms and one-tap Done (2026-12-30)

Server fixes are in FRD 1.638. In the app only:

- **Forms** open as a full-height sheet (`ui/FormSheet.tsx`) with one title, Cancel, and the save button always visible above the keyboard. A form that has just arrived opens by itself; a single short question stays in the conversation. Swiping down keeps what was typed; Cancel asks before discarding it.
- **One-tap Done and Snooze** (`ask/quickAction.ts`). A tapped Done or Snooze waits 5 seconds (12 with a screen reader) with Undo, and only then is sent. Undo works by not having sent it, because the server cannot put back a completed task's next due date. Leaving the app or tapping another sends the one waiting. It confirms only a review that is about the same task, with the expected button and nothing to fill in; anything else is shown as an ordinary answer. The row stays in place and says Done.
- **If the app is force-quit within those seconds**, before it reaches the background, the change is not sent.
- **Danger** answers have a red header with Call 911 first.
- **A saved answer that can't be shown** has Try again when the server allows it.
- **Nothing to choose** in Explore explains why and offers something that does lead somewhere.
- "100% complete" reads "Home details 100% filled in": items can still be missing dates.

Not yet seen on a phone.

### Charts, dates and long lists (2026-12-30)

Server wording is in FRD 1.639. In the app only:

- **Budget** (`ask/blocks/Bars.tsx`): what to set aside, the year as columns (tap a month, or show the numbers), and what it goes on as bars. A month whose amount can't be read leaves the plain numbers, never a chart with a gap.
- **Running costs** compare by the yearly amount. **Sell, keep or rent** draws the first measure every option has a plain amount for; losses go left of zero and stay signed.
- **Rows** start with when something is due; "Was due", "Overdue" and "Expired" are red and bold. "Next: ..." is dropped when it is the row's own button.
- **More than 8 choices** (`ask/ChoiceField.tsx`) are one field that opens a searchable list.
- **Dates** (`ui/dateShortcuts.ts`): Today and Yesterday, Tomorrow and In a week, or In a year, going by the question. Dates the form refuses are not offered.
- **Scan instead** is the first thing in the forms that add an appliance, warranty, insurance policy or expense. What was typed is kept.

Not yet seen on a phone.

### Leftovers from the phone test (2026-12-30)

Server side is in FRD 1.640. In the app:

- **Search this list** appears on lists with ten or more rows, documents included. It searches titles, descriptions and facts of the rows already here, and says how many are not here yet. It does not read what is inside a document.
- **Home** fades behind the round buttons once the page has moved up under them, so "This week" no longer runs into the clock.
- **Rows** never cut a title short, and cut other text only where pressing the row shows the rest. A row whose one step is "Start" or "Review" does it at once, unless it changes a record.
- **Chosen options** in forms have a tick and a tint.
- **Money forms** followed by a review ask for agreement there only (`reviewedNext` in `capture.ts`). Forms that save directly keep the switch.
- **Photo location, checked in code:** every photo is redrawn from its pixels before upload on both systems, so location data is not carried over. PDFs are sent as they are.

Not yet seen on a phone.

### Phone review follow-up, trust fixes (2026-12-30, FRD 1.642)

- Reminders on home actions show their time and wait five seconds with Undo (`useHomeActionCommands`); leaving the answer or the app sends the one waiting.
- Long forms scroll to, and focus for a screen reader, the first field that needs attention (`src/ui/jumpTo.ts`).
- A form that says nothing is saved never asks for consent to save.
- Document dates read a day with no time as that day, in the same words as the list.
- Not yet checked on a phone.

### Phone review follow-up, documents and places (2026-12-30, FRD 1.643)

- `FilePreview.tsx` shows PDFs (iPhone) and photos in the app. It adds one native part, `react-native-webview`, so the app version is 0.3.0 and a new build is needed; updates sent for 0.3.0 do not reach 0.2.0 builds.
- Explore resumes where a question was asked from it (`forgetExplorePlace` clears it).
- `EditorCard` resets when its fields change, so a second step never shows the first step's errors.
- Not yet checked on a phone.

### Shorter forms (2026-12-30, FRD 1.644)

- `ask/formLayout.ts` decides what waits behind "Additional details", which dates share a line and which questions become a list; `CaptureForms.tsx` draws it. These rules apply only in a form's own sheet, except the list of same-answer questions.
- `ConfirmationCard` shows one main action at a time.
- Not yet checked on a phone.

### What a form is about, and starting a review in one pick (2026-12-30, FRD 1.645)

- `capture.ts`: `stepOf` (the count in the form header) and `titleWithout` (the title once the item is named above it). `Shell` in `CaptureForms.tsx` draws `request.about`.
- `ChoosingButton` in `Blocks.tsx` asks an action's `choices` in a bottom sheet. An answer from an older server carries neither field and works as before.
- The review card itself does not say "2 of 2".
- Not yet checked on a phone.

### Records that fit the quote, and a live repair-or-replace what-if (2026-12-30, FRD 1.646)

- `capture.ts` `narrowed` reads a list's `narrowing`; `ChoiceField` takes `fitting` and shows those first.
- `ask/WhatIfResult.tsx` asks the server half a second after the last change and stays in view above the fields (`FormSheet` `pinned`). It shows only when the form names its item (`about.itemId`), so an older server gives the plain form.
- Every form in the data-entry review is now built. Not yet checked on a phone.

### No dead ends, no repeated suggestions, plainer words (2026-12-30, FRD 1.647)

- An answer that could not do what was asked now always carries one button to the list it belongs to (server, `support/wayForward.ts`).
- "Ask next" drops a card that repeats a button in the answer or another card (`withoutRepeats` in `src/ask/decode.ts`, and the server's own check), so it may show fewer than four.
- Home's top card says "Review <item>" or "See what to do" instead of "View priority".
- Internal terms removed from answers and confirmations (server wording, shared with the website).
- Not checked on a phone or a live server.

### Filters work in place (2026-12-30, FRD 1.648)

- `useConversation.refine` sends the filter as an Ask message and replaces the turn's answer; `sameList` in `src/ask/refine.ts` decides whether the reply is the same list. The turn keeps its ID, so the scroll position does not move.
- `foldFilters` does the same for a conversation read back.
- `Blocks.tsx` lights the chosen chip through `refining`, and keeps chips of another group ("All items" beside "HVAC") lit.
- Not checked on a phone.

### Documents: search and dates (2026-12-30, FRD 1.649)

- The list's search box matches a document's file name (`fileName` on the row) and says "File: …" when that is why it was found.
- When a type has more documents than were sent (100 each), "Search all N for …" asks the server for documents by that name.
- Rows say "Added", "Expires", "Expires soon" or "Expired" before their dates (server wording, shared with the website).
- Not checked on a phone or a live server.

### One form design (2026-12-30, FRD 1.650)

- `src/ask/FormRows.tsx` holds the shared rows (`FormCard`, `FormRow`, `TextRow`, `EditorRow`); add forms, record editors and the review's own form all use them.
- `tucked` and `editorTucked` in `src/ask/formLayout.ts` decide what waits behind "Additional details".
- `ConfirmationCard` corrects all its editable values in one `FormSheet`; `Thread.tsx` remembers a form's step count so its review can be numbered.
- Not checked on a phone.

### Scanning a label into an existing item (2026-12-30, FRD 1.651)

- `src/ask/LabelFill.tsx` sits at the top of the two item forms; `placeReading` decides what fills in, what is only offered and what is only mentioned.
- `api.intake.readLabel` calls the read-only `intake-labels/read` route. It keeps nothing, so it has no recovery entry and is safe to repeat.
- `useFilePick` has a third purpose, `read`: one photo, with wording that says it is not kept.
- Needs the server deployed first; on an older server the scan says it could not read the label and the form still works.
- Not checked on a phone, or with a real label.

### Picking the HVAC system, and plainer wording (2026-12-30, FRD 1.652)

- "Which HVAC system?" arrives as the list `hvac-system-selection`; `ENTITY_PICKERS` in `Interactions.tsx` shows it in place of the typed-answer box. An older app shows both.
- Homes being considered can only be added on the website, and the answer now says so. Adding one from the app is not built.
- The rest is wording sent by the server, so it needs only the server deployed.
- Not checked on a phone.

### How to approach a routine task (2026-12-30, FRD 1.653)

- `HowToSteps.tsx` shows a task's `howTo` in its sheet and in an item card's "To do". Older servers do not send it and nothing shows.
- The text is the authored general-guidance catalog, whose safety and editorial reviews are still pending; the app says "General guidance", never "reviewed".
- Not checked on a phone.

### Homes I'm considering (2026-12-30, FRD 1.654)

- `ConsideredHomes.tsx` (list and form in one `FormSheet`) and `buyerHomes.ts` (the website's form rules). Opened through `ConsideredContext` and the + menu.
- This replaces the 1.652 note that a home can only be added on the website. Removing one, scenarios, choosing what to compare and "Under contract" came in 1.702; findings on a considered home are still website only.
- Not checked on a phone.

### Looking to buy, and a purchase on the home screen (2027-01-01, FRD 1.701)

- `HomeProvider.shopping` is a place of its own: no home is selected, saved under the same key as a home, and ended by choosing one. `useConversation(null, account, true)` sends `propertyId: null` with `lifecycleMode`.
- `buying.ts` holds the general questions, the purchase tools and `purchaseCard`; `BuyerPorch.tsx` and `PurchaseCard.tsx` show them. The purchase is read from `closing-home` only when the server says the home is being bought or was just bought.
- Deploy the server first: an older one refuses the no-home history and loses the deadline filters.
- Not checked on a phone.

### Considered homes in full, purchase tasks and follow-ups (2027-01-01, FRD 1.702)

- `HomePages.tsx` holds the scenario, comparison and "under contract" pages; the one `FormSheet` in `ConsideredHomes.tsx` draws them, because iOS can drop a sheet that replaces another.
- `PurchaseRecord.tsx` reads a purchase task or an inspection finding when its sheet opens (`ItemSheetBody`), only for the home on screen. It asks for a finding's text only when the person's role is OWNER: the findings route does not hide it from others.
- `taskFollowUp.ts` is the website's reading of a follow-up (`useAskRequest.ts`); keep the two the same. The open task is state in `ask.tsx`, tied to the home and session, and shown by `Composer`.
- `listSearch` and the `urgency-` case of `splitGroups` in `rowText.ts` read the deadline list's own filters; the search is part of the filter message.
- Deploy the server first: an older one has no scenario costs, no report ID on buyer findings, and can lose the next page of a buyer list.
- Not checked on a phone.

### After closing (2027-01-01, FRD 1.703)

- The home card of a new home says how many tasks from before closing are still open. In "What's left to do" they have their own section, and their sheet offers "Not needed" beside "Mark complete"; both are confirmed first.
- The three new-owner answers were refused by the server's stage rule until now, so the server has to be deployed for them to work.

### Adding a home and filling in its details (2026-12-30, FRD 1.655)

- Area forms are recognised by `AREA_FORM` in `capture.ts`: every field is shown, none is required, and at least one is. `sharedChoice` finds the who-handles-what questions for the one-press answer.
- `decode.ts` keeps the form of an open review only when it carries `currentAnswer`; the review then offers "Change these details".
- `YesNoRow`, `LotRow` and the stepper for rooms are in `FormRows.tsx` and `CaptureForms.tsx`. A choice that can be left blank is cleared by pressing it again.
- `src/home/setup.ts` decides when a new home is offered setup (14 days, under 90%, not put off). "Later" is kept on the phone and cleared at sign-out.
- Deploy the server first. An older app shows the new forms, but tucks most details under "Additional details".
- Not checked on a phone.

### Inspection privacy and entering a considered home (2027-01-01, FRD 1.704)

- The app no longer checks the role before reading a finding: the server holds the inspector's text back and says so (`private`). The app shows the text only when `private` is `false`, so with an older server even the owner sees the summary only. Deploy the server first.
- Costs are worked out on the phone while typing. Change `candidateComparison.ts` and `buyerHomes.ts` together; `homeCostCases.json` fails otherwise.
- Files on the buyer's forms use the app's existing document field (`DOCUMENT_MULTI_SELECT`, upload to Home Records), so they needed no app change. They appear once the server is deployed.

### Closing day (2027-01-01, FRD 1.705)

- The three closing-day forms come from the server and need no new app screen. `clockTime` in `capture.ts` turns "2:30 PM" into the `14:30` the server takes; "2:30" alone is asked again, not guessed.
- Deploy the server first. An older app works with the new forms, but its time field takes only 24-hour times.
- Not checked on a phone.

### Closing Disclosure file and appointment times (2027-01-01, FRD 1.706)

- Server forms only; the app's existing document, day and time fields draw them. Deploy the server first.
- `brandCopy` in `Blocks.tsx` now rewrites the old handoff line to the current rule. It matters only for answers saved before 1.703.
- Not checked on a phone.

### Closing and walkthrough checks (2027-01-01, FRD 1.707)

- Server only: the checks behind recording a close and completing a walkthrough now run under the plan lock, and three form instructions are clearer. No app release is needed.
