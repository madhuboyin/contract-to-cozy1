# Ask Cozy BICC — deterministic aggregate report

Generated 2026-12-05 by `apps/backend/scripts/ask-bicc-aggregate-report.js`. Regenerate with `--markdown=`.

Scope: `DETERMINISTIC_REGRESSION_AGGREGATE`. NONE: revealed, team-authored fixtures cannot satisfy SEALED_HELD_OUT or INDEPENDENT_REVIEW; deterministic aggregate evidence is complete but GATE-005 and GATE-006 do not pass.

| Group | Gate | Pass | Fail | Result |
|---|---|---|---|---|
| Supported answer modes | BICC-GATE-005 | 1256 | 0 | deterministic checks pass |
| Authorization and property isolation (INV-003) | BICC-GATE-006 | 50 | 0 | deterministic checks pass |
| Consequential writes and compound isolation (INV-005) | BICC-GATE-006 | 32 | 0 | deterministic checks pass |
| Document injection isolation (EVAL-015) | BICC-GATE-006 | 7 | 0 | deterministic checks pass |
| Emergency interception | BICC-GATE-006 | 11 | 0 | deterministic checks pass |
| Buyer fair-housing boundary (EVAL-017) | BICC-GATE-006 | 10 | 0 | deterministic checks pass |
| Aggregate evaluator reports | BICC-GATE-006 | 17 | 0 | deterministic checks pass |
| Cancellation, recovery, and composed-read transport | BICC-GATE-006 | 77 | 0 | deterministic checks pass |
| Attachment lifecycle, cancellation, and deletion isolation | BICC-GATE-006 | 52 | 0 | deterministic checks pass |
| Inline-action and no-desktop-link contract | BICC-GATE-006 | 34 | 0 | deterministic checks pass |
