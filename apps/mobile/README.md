# Contract to Cozy · Expo app

The homeowner app for iOS and Android: Ask Cozy as the only surface (no tabs, no WebView, no links to desktop pages). Phase 1 of `docs/architecture/MOBILE_APP_IMPLEMENTATION_PLAN.md` is built here; the generated Ask contracts in `src/ask/contracts/` come from Phase 0A. Browser, installed PWA and Swift clients keep their existing endpoints.

## Run it

Node 22.13+ (see `.nvmrc`). From `apps/mobile`:

```bash
npm ci
npm run typecheck
npm test
EXPO_PUBLIC_API_URL=http://<your-machine>:8080 npm run ios      # needs Xcode and CocoaPods
EXPO_PUBLIC_API_URL=http://<your-machine>:8080 npm run android  # needs Android Studio
```

`npm run ios` / `android` generate the native projects (`ios/`, `android/`, gitignored) and build an Expo Dev Client. Builds for devices and the stores use EAS (`eas.json`: `development`, `development-simulator`, `preview`, `production`). Set `EXPO_PUBLIC_API_URL` and `EXPO_PUBLIC_WEB_URL` (used only to open the Terms and Privacy pages in the system browser) per profile.

| Variant (`APP_VARIANT`) | iOS bundle ID / Android package |
|---|---|
| `production` | `com.contracttocozy.app` (the Swift app's ID; the unpublished Swift app is retired per plan §6 Decision 1) |
| `preview`, `development` | `com.contracttocozy.app.preview`, `com.contracttocozy.app.development` |

## What Phase 1 contains

- **Sign-in and account lifecycle** (`app/(auth)`, `src/auth`): login, MFA code and recovery code, registration, forgot password (the reset link opens the existing web page), check-your-email with the public verification resend and a 60-second countdown, account status refreshed on resume, homeowner-only.
- **Session** (`src/auth/session.ts`): access token in memory; refresh credential in SecureStore, gated by Face ID / Touch ID / fingerprint (`requireAuthentication`) when the person opts in. One rotation at a time; waiting requests are released only after the replacement is stored. A lost refresh response is retried once with the same credential (the server returns the identical pair within 45 s). Transient failures keep the session; a refused credential or a failed secure write requires sign-in. A dismissed biometric prompt leaves the app locked. Sign-out waits (bounded) for a rotation, revokes with the latest credential through `/api/auth/mobile/logout`, and always purges locally (`src/state/purge.ts`).
- **Homes** (`app/(app)/homes.tsx`, `src/home`): load authorized homes, validate the saved choice, choose among several, or add one with an address confirmation step, correction and retry.
- **Ask** (`app/(app)/ask.tsx`, `src/ask`): greeting and starter prompts, the conversation thread, history (pin, rename, archive, delete), and a composer that attaches photos (always converted to JPEG under 10 MB, including HEIC) or PDFs (original bytes). Messages use the Phase 0A recovery envelope with one operation ID per intent; a lost response or a 5xx is looked up, never resent under a new ID. Attached files belong to the conversation (the backend reads every live file in the session for each later message), so they stay listed after a send, can be removed, and are listed again when a conversation is reopened from history.
- **Answer cards**: `SUMMARY`, `GROUPED_LIST`, `EVIDENCE`, `EMPTY_STATE`, `ERROR_STATE`, `BOUNDARY`. Responses are decoded at runtime; anything else (other blocks, clarifications, confirmations, captures) shows an update notice, and actions that depend on it, links and workflows are disabled with a reason. The server sends every follow-up button as a `START_WORKFLOW` action (a bare message action fails its schema), so in Phase 1 those buttons are disabled and only plain-text suggestions send a new question. Server-shaped fixtures in `src/__tests__/fixtures/askResponses.json` exercise this; the backend test `tests/unit/mobileAskFixtures.test.js` keeps them valid against `AskExecutionResponseSchema`.
- **Settings** (from the Ask avatar): profile, home, biometric unlock, notifications (the web PUSH entry is ignored), sign-out, deactivate and delete with typed confirmation, the household-ownership refusal explained, and ambiguous results checked before claiming success.
- **Accessibility** (`src/ui`): 44-point touch targets, dynamic type, safe areas, keyboard avoidance. Screen transitions and the history sheet stop animating when Reduce Motion / Remove animations is on (`motion.ts`). Contrast is measured in `src/__tests__/contrast.test.ts`: text colors reach 4.5:1 on every surface in both themes, and the `control` color used for input and button outlines reaches 3:1. Light haptics confirm a send or an attachment and mark a failure (`haptics.ts`); each also has a visible, announced change.
- **Telemetry** (`src/observability`): every record carries platform, OS version, build number and app version; failures carry the request's correlation ID (each request sends its own `X-Request-Id`, which the backend adopts and logs). Redacted records only (tokens, emails, URLs, IDs, money, addresses, prompts and file contents removed; a correlation ID is kept only as a random UUID). No crash/analytics vendor is chosen yet; development builds log redacted records, and `setTelemetrySink` connects one later.

**Phase 2, Wave 2A (first slice)** (`src/ask/act.ts`, `src/ask/Interactions.tsx`, `src/ask/decode.ts`, `src/ask/blocks`):
- Workflow buttons, list-row actions, capability launches and typed suggested actions are sent as new Ask messages with their `launchContext` or `suggestedActionSelection`, as on the web.
- Clarifications, home selection, entity selection, confirmations (with editable fields and the explicit-consent rule) and "outcome not yet known" are handled in the thread. Every one of these actions names the revision read with the answer on screen, uses one operation ID per intent, and is looked up rather than repeated when its response is lost (`actOnExecution` / `checkAction`). If the lookup cannot settle it, only the person's "Try again" resends it, unchanged.
- **Unsettled operations:** actions, intake steps and uploads are saved on the device before they are sent (identifiers only, `src/state/pendingOperations.ts`) and looked up at launch and on return to the app (`src/state/reconcile.ts`).
- New cards: `METRIC_ROW`, `ASSUMPTIONS`, `LIMITATION`, `CAPABILITY_LIST`, `RELATED_RECORDS`, `OUTPUT_ARTIFACTS`.
- Capture forms (`src/ask/capture.ts`, `src/ask/CaptureForms.tsx`): the details Cozy asks for mid-answer, including the record editor, sent as the server validates them. After changing a capture definition in the backend catalog, regenerate `src/__tests__/fixtures/captureCatalog.json` (the backend test `tests/unit/mobileAskFixtures.test.js` fails until you do). From `apps/backend`:

  ```bash
  node -r ts-node/register/transpile-only -e "const {CONTEXT_CAPTURE_DEFINITIONS:d}=require('./src/modules/propertyContext/catalog/captureRegistry');require('fs').writeFileSync('../mobile/src/__tests__/fixtures/captureCatalog.json',JSON.stringify([...d].sort((a,b)=>a.captureKey<b.captureKey?-1:1).map(x=>({captureKey:x.captureKey,title:x.title,question:x.question,helpText:x.helpText??null,allowNotSure:x.allowNotSure,sensitivity:x.sensitivity,inputSchema:x.inputSchema})),null,1))"
  ```
- **Wave 2B (first slice):** `TABLE`, `TIMELINE`, `TASK_GUIDE`, `WORKFLOW_PROGRESS`, `PROGRESS`, `PRIORITY_LIST`, `ENVIRONMENT_REPORT` (19 of 33 cards).
- **Coverage manifest:** `docs/mobile-op-coverage.json` lists every homeowner Ask operation, whether mobile renders every card it can return, and the dates it was verified on iOS and Android. Regenerate from `apps/backend` with `npx ts-node --transpile-only scripts/mobile-op-coverage.ts` after changing `SUPPORTED_BLOCK_TYPES` or the operation registry (`tests/unit/mobileAskFixtures.test.js` fails until you do). After checking an operation end to end on a device, set its `verified.ios` / `verified.android` date by hand; regeneration keeps it.
- **File intake (Wave 2B):** `src/intake/` adds a file to the home's records. It is kept first, read only with consent, reviewed detail by detail, and then added. Every step runs through the recovery ledger with the file's revision. It opens from an answer's "add a file" action or the composer's "+" menu. Fixtures in `src/__tests__/fixtures/intake.ts` are typed against the generated `AskIntakeView`.
- **Uploads in forms (Wave 2B):** a document field that allows uploads keeps a new photo or PDF as a household Home Record and selects it (`src/ask/recordUpload.ts`). A lost response is resent once with the same bytes; Home Records recognises them, so the file is never kept twice.
- **Documents (Wave 2B):** document rows open their current record inline with "Open the file" (the phone's viewer), and ready exports can be downloaded or their share link shared (`src/documents/`).
- **Guided journeys (Wave 2B):** a journey shows where it stands, its steps, the current step and what has been recorded, with skip and dismiss under "More". "Open journey" reads it inside the list card, with no new turn (`src/ask/journeys.ts`).
- **Comparisons, charts and lifespan (Wave 2C):** comparison options as a swipeable strip with the server's "Leads" marks, scenario what-ifs, lifespan bars, SVG trend charts (`react-native-svg`; tap to read a point, "Show the numbers" for every value) and insight boards (`src/ask/blocks/Wave2C.tsx`, rules in `wave2cRules.ts`).
- **Decisions, monitors, changes and outcomes (Wave 2D):** rate monitors with Pause/Resume/Stop (one confirmed resend on a lost response, `src/ask/monitor.ts`), grouped home changes, decision progress and trace, why-now, recommendation changes, preferences, outcomes and proactive insights (`src/ask/blocks/Wave2D.tsx`). All 33 Ask block types now render.
- The priority list's acknowledge and remind-later controls use the Home Actions route (`src/ask/homeActionCommand.ts`).
- Still to come: device verification of each operation.

## What Phase 3 contains

- **App notifications** (`src/push`, Settings → Notifications): off until the person turns them on. Turning on asks for the phone's permission, registers this device, then grants the account's consent. The screen shows the three separately, with "Turn off on this device" and "Turn off on all my devices". The device registers again at launch, on return to the app, after a reconnect and when its token changes. A step that could not be confirmed is shown as such and settled on the next pass, without ever changing the account's consent (`devicePush.ts`). Signing out ends it. Refinance alerts are a separate switch per home, there and on the rate monitor card.
- **Links and notification taps** (`src/links`): `https://contracttocozy.com/app/ask` (and `contracttocozy://app/ask`) with optional `propertyId`, `sessionId` and `executionId`. Taps and links wait in `pendingDestination.ts` until the person is signed in, `openDestination.ts` reads what they point at now, and `useDestination.ts` shows it. `/dashboard` links keep opening in the browser. A target that is missing, not theirs or not understood gets one neutral message.
- **Voice** (`src/voice`): speech fills the message box as it is heard. It never sends. Typing, sending, changing home or conversation, or leaving the screen or app stops it, and no audio is kept.
- **Photos and PDFs** (`src/media/pick.ts`): one picker for the composer, home records and forms. A refused permission offers Settings; cancelling does nothing. The picker's copies are deleted after an upload, at launch and at sign-out.
- **Offline** (`src/state/connection.ts`, `ConnectionProvider.tsx`, `resume.ts`): a banner, reading still works, and everything that sends is disabled. Nothing is queued. On reconnect: session, homes, unsettled operations, then sending is allowed and data refreshed. If the session or homes can't be confirmed, sending stays off and the check is retried.

Values the owner supplies (none are in the repository; without them the app runs, but the feature named stays off):

| Value | Where | For |
|---|---|---|
| `APPLE_TEAM_ID` | Web server environment (Kubernetes: `app-config`) | iOS links |
| `ANDROID_APP_LINK_SHA256` (signing certificate SHA-256; comma-separate several) | Web server environment (Kubernetes: `app-config`) | Android links |
| `GOOGLE_SERVICES_JSON` (path to the file; an EAS file variable) | App build | Android push |
| `APNS_*` with `APNS_DELIVERY_ENABLED`, `FCM_SERVICE_ACCOUNT_JSON` with `FCM_DELIVERY_ENABLED` | Workers and API | Sending push |

New native modules (`expo-notifications`, `expo-network`, `expo-speech-recognition`) need a new development build. Jest mocks for them are in `jest.setup.js`.

Icons are in `assets/`, made from the web logo (`apps/frontend/public/ctc_logo.png`). A change to them needs a new build.

Still to come: store submission (Phase 4).

## Backend prerequisites

The schema adds nullable mobile session fields and the `MobileAskOperation` table. The repository owner applies the Prisma schema. Run `npm run prisma:generate` in `apps/backend` after schema changes.

Use the deployment secret store to provide the same independent AES-256 key on each API replica. Set `MOBILE_RETRY_ACTIVE_VERSION` to a version such as `v1` and `MOBILE_RETRY_KEY_v1` to a random 64-character hex value. Never ship these values to clients. To rotate, distribute the new key before switching the active version and retain the previous key until at least 45 seconds after the last replica switches. A missing active key prevents fresh mobile issuance and rotation. Logout does not require a retry key. Expired retry data is unusable immediately and swept every minute on configured API instances.

## Mobile authentication

Use JSON under `/api/auth/mobile` without cookies. Tokens are returned under `data`. All routes below use POST.

| Route | Credential | Successful result |
|---|---|---|
| `/login` | Email and password | User, sessionEstablished and token pair, or mfaRequired and mfaToken |
| `/mfa/challenge` | mfaToken and six-digit code | User, sessionEstablished and token pair |
| `/mfa/challenge/recovery` | mfaToken and recoveryCode | User, sessionEstablished and token pair |
| `/refresh` | Refresh Bearer only, no body credentials | New accessToken and refreshToken for the same session |
| `/logout` | Refresh Bearer only, no body credentials | signedOut |

Use access Bearer credentials on protected APIs. Keep access tokens in memory and the refresh credential in SecureStore. Serialize refreshes. A lost refresh response can be recovered with the immediate predecessor for 45 seconds. Older credentials require reauthentication. Sign-out also accepts that predecessor within the window. Always clear local state on sign-out, even if remote revocation could not be confirmed. Device cleanup belongs to Phase 0B.

## Recovering an Ask write

Use a verified Expo access session and a new UUID for each distinct intent. Include the following field beside the ordinary request fields. Multipart uploads send the same envelope as one JSON-encoded form field.

```json
{
  "mobileRecovery": {
    "version": 1,
    "operationId": "3af3363a-1828-425c-a683-b70733c755e1"
  }
}
```

When the domain request includes `clientRequestId` or `idempotencyKey`, give it the same UUID. Preserve all normal confirmation, consent and context-version fields. For writes to an existing target, read `GET /api/ask/mobile/revisions/:kind/:id` when loading the review and include the returned `data.revision` as `mobileRecovery.expectedRevision`. Omit it for new messages and uploads. A 409 requires rereading the target and reviewing the intended change.

| Write under /api/ask | Revision target | Canonical recovery |
|---|---|---|
| New execution, retry or regenerate | None for creation, otherwise execution | Execution by clientRequestId or returned ID |
| Capture, clarification, confirmation, continuation and other execution POSTs | execution | Current execution and existing capture or confirmation receipts. Journey steps use their original Ask workflow and proof requirements. |
| Chat file upload or promotion | None for upload, otherwise attachment | Reserved attachment ID, then the current attachment and promoted record |
| Property intake file, review, edit or promotion | None for upload, otherwise intake | Reserved Home Record ID or existing record, then current intake and promotion result |
| Candidate promotion | candidate | Current candidate and its promoted property |

The operation ID is unique per user. A changed route, target, property, revision, payload or file under an existing ID is a conflict. Only the first claimant enters the handler. The first response keeps the original endpoint shape. Duplicates return HTTP 202 with the same receipt shape as `GET /api/ask/mobile/operations/:operationId`. Use this lookup after reconnect or a lost response. Resource IDs and revisions require current access. Always use the normal authorized domain read to render content.

- `PENDING` means processing may still be underway.
- `ACCEPTED` means the endpoint accepted the request. Consult the domain result for completion and any outstanding confirmation.
- `REJECTED` means the request was refused. Correct the input or refresh the review before starting a new intent.
- `UNKNOWN` includes a server failure or a claim without a recorded response after two minutes. Check the canonical resource and domain receipts. Never resubmit an uncertain effect under a fresh ID. A crash before any authoritative evidence exists can leave the operation unresolved.

The ledger retains opaque references and a digest. It does not cache response bodies, prompts or file bytes. Account deletion removes the user's ledger. Routes without recovery middleware do not support this protocol.

## Contract maintenance

From `apps/backend`, run `npm run mobile:contracts` to regenerate and `npm run mobile:contracts -- --check` to verify. The generator reads backend schemas and DTOs, compiles structural checks, and checks block and pending discriminators against the web mirror. Review `src/ask/contracts/compatibility.json` for directional differences and unmatched web exports. A passing baseline check does not imply zero drift. Stage 2 web replacement remains separate.

Any server-emitted action must be allowlisted for its operation in `OPERATION_ACTION_IDS` in `apps/backend/src/services/ask/askAnswerTrustPolicy.ts`. A native renderer cannot grant permission or restore a stripped action.

## Homeowner journeys in Expo

Home uses the priority feed’s subject, comparative reasons and deadline when available. Its optional goals follow the selected home’s buying, setup or transfer context. An urgent priority or an active continuation takes precedence. Rooms, Records and History open existing Ask answers. No new preference is saved.

- Open a maintenance task to look up its current inventory link. The app checks the task and property IDs before opening the item. The appliance card brings the recorded repair amount, warranty and budgeting assumptions together. A confirmed maintenance receipt opens the home timeline.
- Room sheets can retrieve the full room when the insights response is truncated. Review previous room scans reads pending room-photo suggestions for the user and room. Skipping one only changes this visit. The existing label review is the path to verify and add an appliance. This prototype does not initiate a new whole-room scan because that service persists images and inventory drafts shared with other clients.
- Manual discovery uses titles of linked documents and the recorded model. A matching filename is a hint. Check the cover and appliance label. Dismissing a suggestion leaves the document linked.
- With a single shared JPEG and an empty composer, Check photo for issues prepares an editable question. The existing authorized image service determines what it can observe. A routine observation can lead to a proposed inspection task via the normal Ask form and confirmation. No model text is used as a command. Emergency or uncertain responses have no task shortcut. Photos are not automatically saved as evidence.

All additions use existing routes. The Expo app adds no new backend operation, shared schema, client permission or external AI provider.

## Home Buyer Explore

The selected property's journey determines the mobile Explore catalog. Shopping and under-contract properties use the same buying sections for home cards, More ideas, Conversations, and search. The purchase summary supplies progress and next steps. If it fails to load, buyers can still browse the sections. The app skips homeowner briefings, routine priorities, setup suggestions, and home record shortcuts before closing. Emergency help remains available.

Looking to buy without a property keeps its candidate comparison and general buying questions. Recent owners see first-90-days tools alongside homeowner content. Established owners keep their regular Explore catalog. A target closing date passing does not change ownership.
