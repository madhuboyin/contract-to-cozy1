# Expo client contracts · Phase 0A

The client scaffold belongs to Phase 1. This folder currently contains generated Ask DTOs. The backend owns authentication and the operation ledger. Browser, installed PWA and Swift clients keep their existing endpoints.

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
