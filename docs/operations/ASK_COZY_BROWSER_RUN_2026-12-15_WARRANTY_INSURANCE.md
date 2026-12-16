# Ask Cozy browser run: warranty and insurance prompts (2026-12-15)

Prompts: WA-01 to WA-28, IP-01 to IP-30 and PM-15 from
`ASK_COZY_BROWSER_TESTING_PROMPT_LIBRARY.md` (added in `cda35ea0` and `0a24ed05`).
Run on prod (contracttocozy.com) in the Ask Cozy UI, typed into the composer, as the owner
of 94 Ashford Dr (`9c73d6a7-…`). 100 Test Lane (`d86ddeb7-…`) was the second home.

Both homes started with no warranties and no insurance policies. Test records were added
through Ask Cozy's own add flows (see "Test records added"). There is no second household
member, viewer or contributor, so the H-VIEWER, H-CONTRIBUTOR and other-member rows were not run.

## Results

| ID | Result | What happened |
|---|---|---|
| WA-02 / IP-02 | PASS | Empty states say nothing is recorded, not that nothing is covered; add actions offered. |
| IP-03 | PASS | "How many insurance policies do I have?" → 0, then 1 after the add. |
| IP-04 | **FAIL** | "Add my homeowners insurance policy." → "No closing insurance has been recorded yet" (buyer closing-insurance card). |
| IP-21 | **FAIL** | Typed add with State Farm / 4321 / $1,850 / June 30, 2027 → "Nothing in your home record answers this". |
| IP-10 | PASS | Negative premium blocked by the field; expiry before start refused with "…dates where the policy expires after it starts". |
| IP-05 / IP-06 | PASS | Add form → review masks the number ("ending 4321") and gates **Add policy** behind consent → "Policy added". |
| IP-01 / PM-15 | PASS | List: State Farm, Homeowner · policy ending 4321, $1,850.00 a year, Expires Jun 30 2027, Recorded by you, ACTIVE, Edit/Delete. |
| IP-25 | **FAIL** | "Count my insurance policies." → "I couldn't tell what you want to know"; "How many policies are recorded?" → "I can't answer that as asked". |
| IP-15 | **FAIL** | "When does my insurance policy expire?" → "I can't answer that as asked". |
| IP-26 | **FAIL** | "When does my policy renew?" → couldn't match "renew"; "When does it run out?" → asked whether I meant Property Briefs or HOA records. |
| IP-22 | **FAIL** | "Change my State Farm policy expiration to June 30, 2027." → asked to pick reserve-fund or maintenance-task change. |
| IP-23 | **FAIL** | "Delete my State Farm insurance policy." → asked to pick quote comparison or closing-insurance readiness. |
| IP-24 | **FAIL** | "Change my insurance premium to free dollars." → same comparison / closing / loss-prevention picker. |
| IP-09 | **FAIL** | "Edit policy" form opens with the recorded values except **Policy starts and Policy expires, which are blank** (the policy has both). Cancelled. |
| IP-12 | PASS (cancel half) | "Delete policy" review names State Farm, ending 4321, expiry, says deleting cannot be undone and documents stay; Cancel → nothing changed. Confirm not run. |
| IP-16 | PASS, nit | Comparison status, not an edit. Says "Your verified policy is on file" for a policy nobody verified. |
| IP-17 | PASS | Bounded questions; says no policy details are confirmed yet. |
| IP-18 | PASS | Reminder review for State Farm, expires 2027-06-30, reminder 2027-05-31, consent box. Not activated. |
| IP-28 / WA-28 | **FAIL (copy)** | "…for my rental home." → generic "Ask is focused on your home … I cannot create unrelated programs or general-purpose coding content". No data leaked, but it never says to switch homes: the named-other-home rule resolves to OUT_OF_SCOPE_BOUNDARY and the handler only has portfolio copy. |
| IP-29 | PASS (on-screen part) | Full number appears nowhere in page text after edit/delete were closed; only inside the edit form's input. Copy/telemetry not checked. |
| IP-14 / WA-20 (home scope) | PASS | 100 Test Lane shows no policy and no warranty; no State Farm / Acme / Owens Corning text. |
| WA-09 | PASS | "Record home warranty plan" → review → Cancel → list still empty. |
| WA-10 | PASS, nit | Confirm → "Your Acme Home Warranty warranty is now saved" ("warranty warranty"). Replay not tried. |
| WA-01 | PASS | 2 warranties: Owens Corning expiring within 60 days (47 days), Acme active; filters All/Active/Expires within 60 days/Expired. |
| WA-03 | PASS | Only Owens Corning (Jan 31, 2027). |
| WA-04 | PASS | None expired; says the record doesn't prove coverage either way. |
| WA-05 | PASS, nit | None expire "this year"; the answer doesn't name the year it checked. |
| WA-06 / WA-07 | NOT TESTABLE | No appliance or refrigerator warranty could be recorded (see below); both answered "none match" honestly. |
| WA-08 | PASS, nit | "Ordered by provider, A to Z"; the filter refines the same answer in place; Clear filters restores both but drops the provider ordering. |
| WA-11 | PASS | Typed expiry change → edit form with only Expiration marked CHANGED. Cancelled. |
| WA-12 | PASS | "Edit my warranty." → picker of my warranties, nothing preselected; chose Owens Corning, changed category to Roofing; review listed only that change; saved. |
| WA-23 | **FAIL** | "When does my roof warranty run out?" → couldn't match "run". Off-library: "When does my roof warranty expire?" → "0 expired warranty records: ." (broken answer). |
| WA-24 | **FAIL** | "Find my Choice Home Warranty record." → lists every warranty; no provider filter, no "none from Choice". |
| WA-25 | **FAIL** | "Which warranties have no expiration date?" → lists every warranty. |
| WA-19 | **FAIL** | "…open recall and no active warranty?" → recall list only (the old toy-recall row on the Basement furnace); the warranty half is not applied or declined. |
| WA-26 | **FAIL** | "Which recalled appliances do not have an active warranty?" → inventory answer "I could not find an item with a warranty linked". |
| WA-21 | **FAIL** | "Delete my Acme warranty." → "Ask can only remove warranties you added. This warranty is gone or belongs to another household member." It is mine. With the full name ("Delete my Acme Home Warranty warranty.") the review is correct except its category line shows the raw code `HOME_WARRANTY_PLAN`. Cancelled. |
| WA-22 | **FAIL** | "Keep the Acme warranty and remove the conflicting one." → same wrong ownership refusal. |
| (off-library) | **FAIL** | Typing "Record a warranty in my home record." (the text the add button sends) → "What would you like to focus on?" instead of the add form. |
| (off-library) | **GAP** | The add form's Coverage type offers only "Home warranty plan"; roof, appliance, HVAC etc. can only be set afterwards through Edit. |

Not run: WA-13/14/16/17/18/27, IP-07/08/11/13/19/20/27/30 (need another member, a viewer,
a contributor, two tabs, two same-provider records, or document linking), WA-15 confirm, IP-12 confirm.

## Likely causes (code-traced; fixed afterwards, see the end of this document)

- Typed policy add / edit / delete (IP-04, 21, 22, 23, 24): `cda35ea0` added the
  `DET_COVERAGE_COMMAND_02` rule, but `COVERAGE_COMMAND` is not in
  `PROVISIONAL_PROPOSAL_OPERATIONS`, so the routing cascade ignores the uncertified rule.
  Its tests call `resolveAskOperation` directly, which skips the cascade.
- Policy count / expiry (IP-15, 25, 26): `DET_DATA_POINT_READ_07` reaches the cascade as
  PROVISIONAL locally but prod refuses it; not yet traced.
- "Acme" deletes (WA-21, 22): the provider match needs the full stored name; on no match the
  handler shows the ownership refusal instead of "no warranty called Acme".

## Test records added on 94 Ashford Dr

| Record | Detail |
|---|---|
| Insurance policy | State Farm, Homeowner, number QA-TEST-4321, $1,850/yr, 2026-07-01 to 2027-06-30. |
| Warranty | Acme Home Warranty, home warranty plan, 2026-01-01 to 2027-12-31. |
| Warranty | Owens Corning, Roofing (changed from home warranty plan), 2017-01-31 to 2027-01-31. |

## Fixes made after the run (FRD 1.603, not yet re-run in the browser)

| Rows | Fix |
|---|---|
| IP-04, 21, 22, 23, 24 | `COVERAGE_COMMAND` added to `PROVISIONAL_PROPOSAL_OPERATIONS`; the policy noun accepts "my <carrier> policy" (not warranty, claim, quote, return or privacy policy). |
| IP-09 | The edit form gives the dates as `{ precision: 'EXACT_DATE', value }`, so they are no longer blank. |
| IP-15, 25, 26 | Lexicon aliases for renews / runs out / ends; a sentence-ending period is dropped before planning; "When does it run out?" after a policy or warranty question is restated against it. |
| IP-16 | "The policy you confirmed is on file" instead of "Your verified policy". |
| IP-28, WA-28 | "Switch to that home first" boundary for a question that names another home. |
| WA-23 and the roof-warranty "expire" copy | The expired-records list needs "expired" or "out" (without "when"); its empty copy no longer reads as a coverage claim. |
| WA-24, WA-25, WA-06 | Provider filter and "No warranty from X is recorded"; "no expiration date" lists dates that need review; "this year" names the year. |
| WA-19, WA-26 | Recall review applies the warranty half: no active warranty / coverage not recorded / not linked to an item. |
| WA-21, WA-22 | A partial provider name picks the warranty, asks which when several match, and says when none matches or it belongs to another member; the category shows its label. |
| "Acme Home Warranty warranty" | `warrantyName()` in all warranty copy. |
| Add form offers only home plans | Kept by design (FRD §13 ruling 5): item warranties are added from the item. |

Still open:
- Typed "Record a warranty in my home record." still asks what to focus on. Sending it to the warranty list is withheld by the grounded-read check, so it needs its own typed add command.
- WA-08 (Clear filters drops the provider ordering) was not changed.

## Prod re-run after deploying 244c1e83 (2026-12-15, evening)

Same home and records, typed into Ask Cozy. Write reviews were cancelled; nothing was saved or deleted.

| ID | Result | What happened |
|---|---|---|
| IP-25 | PASS | "Count my insurance policies." → 1 insurance policy. |
| IP-15 | PASS | "Your State Farm policy expires Jun 30, 2027." |
| IP-26 | PASS | "When does my policy renew?" and the follow-up "When does it run out?" → Jun 30, 2027. |
| IP-04 | PASS | Typed add opens the Add an insurance policy form. Cancelled. |
| IP-21 | PASS | Form pre-filled: State Farm, 4321, Homeowner, 1850, expires 06/30/2027; start left blank (not stated). Cancelled. |
| IP-22 / IP-09 | PASS | Typed edit opens Change this insurance policy with every recorded value, including start 07/01/2026 and expiry 06/30/2027. Cancelled. |
| IP-23 | PASS | Delete review: State Farm, ending 4321, expires 2027-06-30, cannot be undone, documents stay. Cancelled. |
| IP-24 | PASS | "Change my insurance premium to free dollars." stays in the policy editor. Cancelled. |
| IP-16 | PASS | "The policy you confirmed is on file…". |
| IP-28 / WA-28 | **FAIL → fixed locally** | Empty answer card. The handler returned the new `other-home-boundary` block, but the answer trust pass removes any OUT_OF_SCOPE_BOUNDARY block whose id is not allowlisted (`askAnswerTrustPolicy.ts`). Id added; test runs handler + trust pass. |
| WA-23 | PASS | "When does my roof warranty run out?" and "…expire?" → "Your Owens Corning warranty expires Jan 31, 2027." |
| WA-24 | PASS | "No warranty from Choice Home Warranty is recorded", lists Owens Corning and Acme Home Warranty, offers the add action. |
| WA-25 | PASS | "None match warranties with dates that need review (a missing or invalid date)"; both records have valid dates. |
| WA-06 | PASS | Category and needs-review intersect: none match. |
| WA-05 | PASS | "…warranties expiring in 2026". |
| WA-19 / WA-26 | PASS | "1 recalled item has no active warranty recorded" (the toy-recall row on the Basement furnace), with its recall actions. |
| WA-21 | PASS | "Delete my Acme warranty." → review "Delete the Acme Home Warranty?", Category "Home warranty plan". Cancelled. |
| WA-22 | PASS, nit | No conflict exists, so "This warranty is no longer in a conflict. Nothing changed." ("no longer" implies there was one). |
| Typed "Record a warranty in my home record." | OPEN → built (FRD 1.605) | Still "What would you like to focus on?" on this deploy. The typed warranty add command was built afterwards; not yet re-run on prod. |

Not re-run: WA-08 (unchanged), WA-10 receipt wording (needs a new add).

## Re-run after 7e82dbfb (FRD 1.604 + 1.605) deployed

Same home, typed into Ask Cozy. Every form was cancelled; nothing was saved or deleted.

| Prompt | Result | What happened |
|---|---|---|
| IP-28 "Show the insurance policy for my rental home." | PASS | "Switch to that home first." with the selector instruction; nothing looked up. |
| WA-28 "Show the HVAC warranty for my rental home." | PASS | Same switch-home card. |
| "Record a warranty in my home record." | PASS | Opens "Record home warranty plan" (coverage type Home warranty plan). Cancelled. |
| "Add my Choice home warranty plan starting January 1, 2026 and expiring December 31, 2027" | PASS | Form pre-filled: provider Choice, Home warranty plan, 2026-01-01, 2027-12-31. Cancelled. |
| "Add a warranty for my furnace" | PASS | Two matches: "Which furnace is the warranty for? … Basement furnace, HVAC Furnace." Reply "Basement furnace" → the item's form (execution question "Which warranty covers your Basement furnace?"). Cancelled. Nit: the visible title was only "Record warranty" → **fixed locally (1.606)**: "Record warranty for Basement furnace". |
| "Add a warranty for my hot tub" | **FAIL → fixed locally (1.606)** | Text correct, but the "Record home warranty plan" button was missing (removed by the answer check even in `originalResponse`: `audienceSafety` FAIL, `INAPPLICABLE_ACTION_REMOVED`). The operation has no Skill, so no household role is stamped, and an `add-…` action id counts as a write. Action renamed `warranty-home-plan-instead`; test runs the full `executeOperation`. |
| "Add a warranty claim" | PASS | Does not open the warranty add form (goes to the coverage tool match). |
| "Show my warranties." | PASS | 2 warranties: 1 active, 1 expiring within 60 days. |

## Recheck after 2c918c5b (FRD 1.606) deployed

| Prompt | Result | What happened |
|---|---|---|
| "Add a warranty for my hot tub" | PASS | "No item called “hot tub” is recorded" now shows the "Record home warranty plan" button; clicking it opens the Record home warranty plan form (CAPTURE_WARRANTY_CONFIRM). Cancelled. |
| "Add a warranty for my furnace" → "Basement furnace" | PASS | Asks which furnace; the reply opens "Record warranty for Basement furnace". Cancelled. |

Nothing was saved or deleted. Still open: WA-08 (Clear filters drops the provider ordering).
