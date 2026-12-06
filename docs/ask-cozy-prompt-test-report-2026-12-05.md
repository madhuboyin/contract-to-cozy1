# Ask Cozy Prompt Test Report

- **Date:** December 5, 2026
- **Environment:** production, `https://contracttocozy.com/dashboard/ask`, driven in Chrome
- **Home / account:** 94 Ashford Dr, Test User1
- **Scope:** 71 distinct prompts: 57 "More ideas" entries, 4 home-screen chips, 2 Explore pickers, 8 further tool-card sentences. 9 other Explore topic starters repeat "More ideas" prompts and were also clicked.

## Fix status (December 5, 2026)

Fix commits: `f3988f4a`, `64da6b8c`, `45ed9d80`, the follow-up commit that added this table, plus `297412d0` (F3) and `e35ff58f` (F4, F10, F12 and part of F11), which were made separately. Checked by unit tests, typecheck and a frontend build only: nothing was run in a browser or against a database after fixing, and production changes only on the next deploy.

| Status | Findings |
|---|---|
| Fixed | F3, F4, F5, F6, F7, F8, F9, F10, F11, F12, F14, F15, W1, W2, W4, W5, W6, W7, W9, W10, W11, W12 |
| Partly fixed | W3 (the message now names the missing fact), W8 (task drawer footer size open), W13 (rename prefill kept: it is deliberate) |
| Open, needs production logs or a live look | F1, F2, F13 |
| Not changed | F16 ("Main" is the home's saved name), F17 (tools are offered and say they have no data), F18 (monitoring source health, not application code) |

## Summary

| "More ideas" prompts (57) | Clicked | Same sentence typed |
|---|---|---|
| Answered | 37 | 12 |
| Answered with limitations | 5 | 8 |
| Needs input / not applicable | 3 | 2 |
| Asked what you meant | 0 | 29 |
| Failed or timed out | 10 | 2 |
| "Can't be displayed" | 2 | 4 |

Clicked results were identical across three runs. The typed pass was run once.

Writes (details under "Write flows"): 27 actions saved and reported correctly, 5 did not save (W1-W4), and 2 saved while the reply said otherwise or answered something else (W9, W10).

## Findings

Severity: **P1** no answer, **P2** wrong or misleading, **P3** polish.

### P1

**F1. Twelve "More ideas" prompts never return an answer.**
- Failed ("Ask could not complete this request"): What maintenance should I expect soon; Where could I save money; Biggest ownership costs; Track my expenses; Mortgage Refinance Radar; Property Tax Center; Home Upgrade Planner; Reserve fund; Sale Readiness.
- Timed out after about 16 s: Break-Even.
- "This saved response can't be displayed", on a brand-new answer: Claims, Emergency Help.
- Also failing: the washer dryer home chip, and typed "Review my contractor quote comparison". Typed "Show this home’s records" can't be displayed.
- Clue: ownership costs and property tax appeal returned an answer when typed but failed when clicked, with the same operation. Check the click path (operation hint) first.

**F2. Typing the app's own sentences often does not work.**
- 29 of 57 asked "what did you mean" and 4 could not be displayed when typed, including "What needs my attention at home?", "Show my home inventory" and "Show my home timeline".
- "What needs my attention at home?" and "What questions should I ask my insurer?" were confirmed with real keystrokes.
- Caveat: the typed pass was run once, after several hundred requests from this test. If routing depends on a rate-limited model service, rerun it alone to confirm the count.

**F3. The answer is hidden when Explore with Cozy is open.**
- Open an Explore topic, then pick a "More ideas" prompt: the answer loads behind Explore. "Not now" then went to the home screen. Reproduced on a fresh page.
- Likely cause (read in code, not tested with a fix): `apps/frontend/src/components/ask/AskWorkspace.tsx` line 399 does not close Explore on selection; line 507 hides the conversation while it is open.

**F4. Cozy does not understand its own suggestions.**
- The "needs attention" answer says to ask "What else needs my attention?". Asking it returns "Which of these did you mean?".
- The home chip "Which home actions should I plan for next?" does the same.

### P2

**F5. "Needs attention" counts do not agree.** Home headline: 3 items. Explore badge: 17. Answer: 28 Home Actions (4 now, 13 soon, 8 plan, 3 consider). 17 equals now plus soon, but nothing says so.

**F6. Change count does not match.** Chip says "2 important changes"; the answer lists 3.

**F7. Appliance condition messages conflict.** Status Board: 0 need action. Appliance Oracle: 1 critical, 1 high risk. Home screen: consider replacing the refrigerator and dishwasher. These may use different methods; the screens do not explain the difference.

**F8. Record completeness reads as contradictory.** "100% complete, nothing needs review" versus inventory "8 items recorded, 8 with missing details". The completeness answer explains its narrower scope; the browse answer's headline does not.

**F9. Insurance answers conflict.**
- "Show my insurance policies": no policy recorded.
- "Review my policy questions": lists a question and says each rests on a fact confirmed on your policy (prepared Oct 26, marked out of date). Needs a data check.
- "Compare my coverage choices": says adding and verifying a policy is not available in Ask, while the policies answer offers "Add an insurance policy".

**F10. Internal wording appears in answers.** Clarification options read like operation descriptions, for example "accept, defer, snooze, complete, verify, or reopen tracked home work". One insurer-question clarification offered an unrelated pre-purchase inspection option.

**F11. Ambiguous question answered without asking.** "Should I repair or replace my appliance?" picked the HVAC Furnace.

**F12. Unanswered clarifications pile up.** "Unfinished" banners for questions Cozy did not understand appear above later new conversations.

**F13. One request returned 401.** The screen still showed "Checking your home record…" when captured a few seconds later. Seen once. The session also expired repeatedly during testing ("Your session expired").

### P3

- **F14.** Do-Nothing Simulator: "Focus first on complete one critical overdue maintenance task" is ungrammatical, and "2833-8864 USD" is unformatted.
- **F15.** Chip text "washer Dryer" has mixed capitalization.
- **F16.** Answers call the home "Main" while the header says "94 Ashford Dr".
- **F17.** Community events, city alerts, trash pickup and Around Your Home are offered although this town has no data or coverage for them (events were checked and none found).
- **F18.** Home Event Radar reports "Monitoring is degraded"; check the monitoring sources.

## Write flows

Confirmed on the test account, records prefixed "QA". Deletions, share links, invitations, messages and notification or coach settings were not exercised.

| Flow | Result |
|---|---|
| Add a maintenance task | Saved (after changing the date format, see W7) |
| Edit that task's priority | Saved |
| Complete that task | Saved |
| Add a room | Saved |
| Add an inventory item, no dates | Saved |
| Add an inventory item with a purchase date | **Not saved** (W1) |
| Add a material | **Blocked** (W2), 2 attempts |
| Log a timeline event | Saved |
| Record a warranty | Saved |
| Add a plant | Saved |
| Prepare a property brief | Saved, not shared |
| Add an insurance policy | Saved (see W6) |
| Run the do-nothing simulation | Saved |
| Check a quote | Saved |
| Start a negotiation review | Saved |
| Start a renovation case | Saved |
| Record an accepted price | **Not saved** (W3), 2 attempts |
| Start a project | **Not saved** (W3), 1 attempt |
| Update HOA details (notes only) | **Not saved** (W4), 2 attempts |
| Add an emergency instruction | Saved |
| Add a trusted contact | Saved |
| Edit continuity plan details | **Saved, but reported as failed** (W9), 3 attempts |
| Refresh the status board | Saved |
| Correct a status board item | Saved |
| Add a seasonal task to maintenance | Saved |
| Set up the seasonal checklist | Already set up, no change |
| Habit: add to routine, mark done, snooze, skip | Saved |
| Habit: open "Test Carbon Monoxide Detectors" | **Blocked by emergency warning** (W11) |
| Edit a timeline event | Saved |
| Add missing item details | Saved |
| Edit a warranty | Saved |
| Rename a room | Saved |
| Add coverage for an item | **Saved without review, wrong reply** (W10), 3 items |
| Add coverage using a whole-home warranty | Rejected (W13) |
| Is coverage worth it? | **Empty answer** (W12), 2 items |

Not tested: "Add entry" under other continuity sections, room type and floor changes, "Keep this one" on a warranty, "Explore upgrade ideas", habit "Stop suggesting" and coach settings.

Test data left in the account: the "QA" records above, coverage choices on Microwave, Oven Range and Water Heater, and the habit and status board changes. The continuity plan title was restored to "Home Digital Will".

### Write findings

**W1 (P1). An item with a purchase date or last-serviced date cannot be saved.**
- The review looks correct; confirming shows "This changed before it could be confirmed. The item to add is invalid."
- Cause (reproduced locally): `InventoryCreateInputSchema` (`apps/backend/src/services/ask/support/commandInputs.ts`) turns each date object into a string at capture. `confirmInventoryItemCreate` (`handlers/recordConfirm.handler.ts:719`) parses the stored string with the same schema, which expects the object. A script parsing twice passed with no date and failed with either date.

**W2 (P1). Adding a material is blocked at the second step.**
- "Continue to review" returns 409 "The idempotency key was already used for a different inline answer."
- Likely cause (read in code, not tested with a fix): `CaptureCards.tsx:461` creates one key per card, and the type step and details step both submit with it. Other multi-step forms on the same card may be affected.

**W3 (P1). Accepted price and new project fail only at confirm.**
- "Complete the required property context before starting this work." The record shows 100% complete, and nothing says what is missing or where to add it.
- The message comes from `services/projectCompliance/context.ts:132`. Which fact is missing was not determined.

**W4 (P1). HOA update fails and shows the raw database error.**
- The screen shows the whole `prisma.hoaAssociation.upsert()` call, including the property id. "Argument `name` is missing."
- A change to one field sends no name, which the upsert's create branch requires.

**W5 (P2). Any confirm error is shown verbatim under the wrong headline.**
- `execution/askConfirm.ts:342` uses `error.message` as the description for every failure, and the headline is always "This changed before it could be confirmed". This is why W1, W3 and W4 read as they do.

**W6 (P2). A newly added policy does not satisfy the insurer-questions review.** It still asks for the current declarations page and offers "Add an insurance policy". "Run a new analysis", offered earlier, was no longer there.

**W7 (P2). The new-task due date is a free text box with no format hint.** `12/20/2026` is rejected with "Enter a task name and valid priority, schedule, recurrence, and estimate." `2026-12-20` is accepted. The edit form uses a date picker.

**W8 (P3). Smaller points.**
- After "Continue to review" the form stays on screen and the review card can be below the fold.
- The task review omits the notes; the receipt omits the estimated cost.
- Review text uses internal wording ("canonical Maintenance service and preserves downstream reconciliation").
- At 1568×777 the task drawer's footer buttons leave little room for the edit form.

**W9 (P1). Editing continuity plan details says "Nothing was changed" after changing it.**
- Confirming returns FAILED_RETRYABLE: "I couldn't verify this answer: The response did not safely match your question and the selected home workflow. Nothing was changed."
- Reopening the plan shows the new title. Seen changing the title to "QA Continuity Plan" and back.

**W10 (P1). "Add coverage" saves immediately and replies with something unrelated.**
- The form says "Nothing is saved until you review and confirm". "Continue to review" shows no review. The reply is "Nothing in your home record answers this", or for Water Heater, "What should change for Water Heater? Specify a new priority, recurrence, or service category."
- The choice is saved anyway: confirmed gaps went from 2 to 0.
- Likely cause (read in code): the `COVERAGE_GAPS` capture branch (`execution/askCapture.ts:716`) saves, then picks the next operation again from the message text ("Update the coverage information for ...") with `resolveAskOperation` instead of staying on the current one. The same call appears in 10 other places in that file, not tested for this.

**W11 (P1). A routine habit is treated as an emergency.**
- "Review" on the suggested habit "Test Carbon Monoxide Detectors" sends `Review the home habit "Test Carbon Monoxide Detectors".` and the reply tells you to leave the home and call 911.
- The habit cannot be opened, so it cannot be done, snoozed or skipped. It is ranked first in the habit list.

**W12 (P1). "Is coverage worth it?" returns a blank answer.** Status NOT_APPLICABLE with no content blocks. Tried on two items.

**W13 (P2). Smaller problems found in these flows.**
- The coverage source list offers whole-home warranty plans, then rejects them: "Whole-home plans require an explicit applicability record and cannot be linked directly to an item."
- A single-item coverage answer says "1 item matches" and also "2 confirmed missing or expired, 4 unclear".
- The room detail has "Open full room record", a link to the desktop page (`RoomResultList.tsx:173`).
- "Rename room" opens a review where the new name equals the current name; you have to press "Edit" to type one.

## Timing

Most answers arrived in about 3 s (median 3.0 s, 90th percentile 3.5 s, including up to 0.5 s of measurement delay). Break-Even was the outlier at about 16 s.

## Not covered

- Accuracy against the database: contradictions between screens were noted, individual figures were not verified.
- Follow-up buttons inside answers, except the one in F4.
- Write flows not listed above, attachments, voice, other homes, other roles, mobile layout.
- The freeform prompts in `docs/ask-cozy-live-evaluation-results.md`.
- Server logs: causes of F1 and F2 are not diagnosed.

## Appendix A: "More ideas" prompts

| # | Label | Sentence sent | Clicked | Typed |
|---|---|---|---|---|
| 1 | Browse my home record | Browse my home record | Answered | Answered |
| 2 | Summarize my home record | Give me a summary of my home record | Answered | Answered |
| 3 | How complete is my home record? | How complete is my home record? | Answered | Answered (limits) |
| 4 | Browse and update my home inventory | Show my home inventory | Answered | Asked what you meant |
| 5 | Review and update my rooms | Show my rooms | Answered | Answered |
| 6 | Review my Home Continuity Plan | Show my home continuity plan | Answered | Asked what you meant |
| 7 | Review my Material Specs | Show my material specs | Answered | Answered |
| 8 | Past Hazard Exposure | Show my home risk replay | Answered | Asked what you meant |
| 9 | Home Timeline | Show my home timeline | Answered | Asked what you meant |
| 10 | Property Brief | Show my property briefs | Answered | Asked what you meant |
| 11 | What needs attention? | What needs my attention at home? | Answered (limits) | Asked what you meant |
| 12 | What maintenance is coming due? | What maintenance tasks are due this month? | Answered | Answered (limits) |
| 13 | What maintenance should I expect soon? | What maintenance is coming up for my home? | **Failed** | Asked what you meant |
| 14 | Home care for this season | What home care should I do this season? | Answered | Asked what you meant |
| 15 | Get ready for next season | What should I do to get ready for next season? | Answered | Asked what you meant |
| 16 | Add a maintenance task | Create a maintenance task | Needs input | Needs input |
| 17 | Maintenance | Show maintenance tasks for this home | Answered | Answered |
| 18 | Home Habit Coach | Show my home habits | Answered | Asked what you meant |
| 19 | Plant Advisor | Show my plant care outlook | Answered | Answered |
| 20 | Find community events near me | Show community events near my home | Answered | Asked what you meant |
| 21 | Check city alerts for my area | Show city alerts for my area | Answered | Asked what you meant |
| 22 | Check trash and recycling pickup | Show trash and recycling pickup for my home | Answered | Asked what you meant |
| 23 | What changed recently for this home? | What changed recently for this home? | Answered | Asked what you meant |
| 24 | Home Event Radar | Show my home event radar feed | Answered | Asked what you meant |
| 25 | Claims | What is the status of my insurance claims? | **Can't display** | Answered (limits) |
| 26 | Around Your Home | What's changing around my home? | Answered (limits) | Asked what you meant |
| 27 | Guidance Overview | Show my guided journeys | Answered | Asked what you meant |
| 28 | Environment Report | Show my environment report | Answered | **Can't display** |
| 29 | Where could I save money? | Where could I save money on this home? | **Failed** | Asked what you meant |
| 30 | What are my biggest ownership costs? | What are my biggest ownership costs? | **Failed** | Answered (limits) |
| 31 | Track my expenses | Show my expenses | **Failed** | Asked what you meant |
| 32 | Mortgage Refinance Radar | Is refinancing worth reviewing now? | **Failed** | Asked what you meant |
| 33 | Break-Even | Show my home break-even analysis | **Timed out** | **Timed out** |
| 34 | Property Tax Center | Is a property tax appeal worth it for my home? | **Failed** | Answered (limits) |
| 35 | Sell / Hold / Rent | Should I sell, hold or rent my home? | Answered | Asked what you meant |
| 36 | Which items are missing coverage? | Which items are missing coverage? | Answered (limits) | Answered (limits) |
| 37 | Review my policy questions | What questions should I ask my insurer? | Answered (limits) | Asked what you meant |
| 38 | Review and manage my warranties | Show my warranties | Answered | Answered |
| 39 | Review and manage my insurance policies | Show my insurance policies | Answered | Answered |
| 40 | Compare my coverage choices | Compare my current insurance policy against alternatives | Not applicable | Asked what you meant |
| 41 | Negotiation Shield | Show my negotiation shield cases | Answered | Answered |
| 42 | Home Upgrade Planner | Show my upgrade planner options | **Failed** | Asked what you meant |
| 43 | Service Price Radar | Show my service price radar | Answered | Answered |
| 44 | Price Finalization | Show my price finalizations | Answered | Answered |
| 45 | Do-Nothing Simulator | Show my do-nothing simulation | Answered | Asked what you meant |
| 46 | Show my DIY projects | Show my DIY projects | Answered | **Can't display** |
| 47 | Find a project I can start | Show the DIY projects I can start. | Answered | **Can't display** |
| 48 | How is my reserve fund doing? | How is my reserve fund doing? | **Failed** | Asked what you meant |
| 49 | Inspection Hub | Show my open inspection findings | Answered | Asked what you meant |
| 50 | Sale Readiness & Handoff | Check my sale readiness | **Failed** | **Failed** |
| 51 | Renovations | Is my renovation ready to start? | Needs input | Needs input |
| 52 | Status Board | Show my status board | Answered (limits) | Answered (limits) |
| 53 | Project Tracker | Show my project tracker | Answered | **Can't display** |
| 54 | Emergency Help | Follow up on a home emergency | **Can't display** | Asked what you meant |
| 55 | HOA Compliance | Show my HOA records | Answered | Asked what you meant |
| 56 | Appliance Oracle | Show my appliance oracle | Answered | Answered |
| 57 | Budget Planner | Show my budget planner | Answered | Answered (limits) |

## Appendix B: other prompts

| # | Prompt | How | Result |
|---|---|---|---|
| 58 | Home chip: 2 important changes | Click | Answered, but lists 3 changes |
| 59 | Home chip: Should I repair or replace my washer Dryer? | Click | **Failed** (2 attempts) |
| 60 | Home chip: What maintenance tasks are coming due? | Click | Answered |
| 61 | Home chip: Which home actions should I plan for next? | Click | Asked what you meant |
| 62 | Continue a project | Explore picker | Empty state: no active project has a reviewed guide |
| 63 | Add a missing detail | Explore picker | Empty state: nothing is missing |
| 64 | What is due before closing? | Typed | General guidance: nothing in the record answers it |
| 65 | Show documents for this home | Typed | Asked what you meant |
| 66 | Show this home’s records | Typed | **Can't display** |
| 67 | Show my claims | Typed | Answered (2 claims) |
| 68 | Show my permits | Typed | Asked what you meant |
| 69 | Show my financing overview | Typed | Asked what you meant |
| 70 | Review my contractor quote comparison | Typed | **Failed** |
| 71 | Should I repair or replace my appliance? | Typed | Answered, picked HVAC Furnace without asking |
