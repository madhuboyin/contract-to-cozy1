# Ask Cozy browser run — 2026-12-13

**Where:** production, contracttocozy.com, home 94 Ashford Dr (owner home, not in buyer mode), signed in as the test owner.
**What:** all 704 prompts in `apps/backend/tests/fixtures/askRoutingCorpus.js` (the "690" sweep corpus, now 704 / 111 operations), plus 35 prompts quoted in `docs/architecture/ASK_COZY_NATURAL_LANGUAGE_FREE_FORM_PROMPTS_AUDIT.md`. All in **one Ask conversation** (739 turns).
**How graded:** by the visible answer text (first lines of each reply). No API traces, so "routed to X" is inferred from the card shown. No write was confirmed; every command stopped at its preview.

## 1. Headline numbers

| Outcome (by reply type) | All 704 | Excluding the 126 buyer-journey prompts (580) |
| :--- | ---: | ---: |
| Showed an answer card | 528 (75%) | 511 (88%) |
| "Nothing in your home record answers this" | 71 | 27 |
| "Which of these did you mean?" | 65 | 18 |
| "What would you like to focus on?" | 20 | 12 |
| Refused by relevance check ("I'm not sure that answers…", "Let's make sure I answer the right home question") | 14 | 10 |
| Broken (timeout, "saved response can't be displayed", "Needed details: inventory_itemId") | 5 | 5 |

"Showed an answer card" is **not** "answered correctly". About a fifth of those cards are the right tool giving a generic answer that ignores the question (section 3). Buyer-journey prompts were run on an owner home, so their 0/6 scores are expected and do not prove buyer routing is broken (section 6).

**Operations with 0 of 6 answered (non-buyer):** `PROPERTY_BRIEF_COMMAND`.
**Under 4 of 6 (non-buyer):** `OPERATIONAL_WORK_UPDATE` 2/6, `SELLER_PREP_ITEM_DECISION` 2/6, `INSPECTION_NEGOTIATION_PACKAGE` 2/6, `CLAIM_CHECKLIST_VIEW` 2/6, `HVAC_PREFERENCE_SAVE` 2/6, `MAINTENANCE_FORECAST` 3/6, `INTELLIGENCE_ENVELOPE_QUERY` 3/6, `REFINANCE_COMMAND` 3/6, `HOME_DEADLINE_MONITOR` 3/6, `RESERVE_FUND_COMMAND` 3/6, `SAVED_RESULTS` 3/6.

Pattern: **reads mostly work; commands mostly don't.** Almost every family that failed is a command or decision ("skip the paint item", "snooze that task", "share my brief", "remember I prefer a heat pump").

## 2. Bugs (fix first)

1. **Internal field name shown to the homeowner.** "replace my furnace", "Is my AC unit still good?", "how is my furnace doing" → "I need one more detail before preparing that change … Needed details: inventory_itemId." A read question gets write-command copy, and a furnace is recorded.
2. **Fresh answer shown as incompatible.** "change my reserve fund contribution" → "This saved response can't be displayed / isn't compatible with the current Ask experience."
3. **Timeouts.** "what do i spend on the house each month" and "what is the cost of ownership for my home" → "Ask timed out" (same operation answered other phrasings in ~5 s).
4. **Water heater missing from the capital timeline.** "what does a replacement water heater cost", "if the water heater has to go in 3 years…", "what has been allocated to the water heater" → "I don't see a water heater in your capital timeline" / "no reserve line". Inventory has a Water Heater installed Jun 2016.
5. **Water-heater repair/replace card has no verdict.** Every water-heater question renders starting at "Modeled decision inputs"; the "<Item> — Replace now/soon" headline is missing.
6. **Irrelevant general-guidance card.** "where is my mortgage underwriting" → dead end plus "General guidance: 12 Factors That Will Affect Property Value".
7. **Task titles keep the command words.** "put dryer vent cleaning on my list" creates a task titled "Put dryer vent cleaning on my list"; "new maintenance task replace water filter" likewise.
8. **Session expiry every ~45 minutes** of active use (hit 3 times). A long Ask session is cut off and lands on /login or /dashboard.

## 3. Right tool, wrong answer (routing OK, question ignored)

- "pet safe plants for my kitchen" → saved **Dining** set, first plant Peace Lily marked **Not pet-safe**. Room and pet constraint ignored; "recommend plants for the bedroom" / "office" give the same.
- "will i need permits for a kitchen remodel" → answers about the project "QA renovation - deck repair".
- "what flooring do i have", "what tile is in my bathroom", "list fixtures and suppliers" → the same 2-paint list.
- "when will my roof need replacing" → general maintenance forecast led by "Filter Change".
- "we are expecting a baby how should we prepare the house" → "moving plan for this home".
- "summarize updates from the last 30 days" / "anything change at my house this month" → led by a March item ("Purchased QA Retest Heater").
- "how much rent can i charge" → sell/hold/rent verdict with a $364,067 5-year outcome; no monthly rent figure up front.
- "how much value does a new roof add", "compare solar vs heat pump upgrades" → "5 saved upgrade options… No options have calculated results yet".
- "list completed projects", "what contractors am i working with" → "1 active project, 0 completed".
- "how many bathrooms are there" → full home summary (while "how many bedrooms" gets "3 bedrooms").
- "what are current mortgage rates" → asks what rate should trigger an alert; never states a rate. "tell me if mortgage rates fall below 6 percent" still asks for the threshold.
- "is it going to freeze tonight", "air quality today" → full environment report, no direct answer.
- "how much budget i need … over the next 5 years" → annual figure only.
- "which tasks are snoozed" → the unfiltered 119-item list.
- "what has the system noticed about my home" → **household access card** (misroute).

## 4. The same facts disagree across answers

- **Appliance condition:** status board "0 need action, 3 to monitor, 5 good"; failure-risk "1 critical, 1 high"; repair-or-replace says fridge, dishwasher, oven and washer are all "Replace now". Microwave and oven also show identical modeled numbers ($702 next repair, $439/yr risk).
- **Roof replacement cost:** $11,500 ($8k–$15k) in the cost answer; $23,844, $14,135 and $13,560 in three funding-goal answers. "There is no reserve line for your roof" while funding goals are computed for it.
- **How much is open:** landing "2 items need attention"; dashboard "31 open actions"; Home Actions "30"; maintenance "13 open"; Work overview "84" (later "131"); Home work items "119"; seller prep "119".
- **Insurance:** policy comparison says "Your verified policy is on file"; coverage review says "More policy evidence is needed… does not support a determination".
- **Budget Planner:** "is there a tool for budgeting repairs" → "Budget Planner is not available here / disabled, outside your rollout, or has failed…", while 8 budget questions are answered by the Budget Planner.
- **Break-even:** label "CROSSOVER PROJECTED" over the headline "This home has already broken even".
- **Export status:** "Your latest export, from Sep 4, has expired. Ask again in a moment."

## 5. Commands and copy

- **Commands that never reach a preview:** property brief (0/6), seller-prep item decisions (0/6 previews), HVAC preference save ("remember that i prefer a heat pump", "note that i want a quiet furnace" → dead ends; "set my hvac decision preference" → "Nothing to forget", intent still backwards), work-item commands ("snooze that task for a week", "postpone it until next month" → "Nothing in your home record answers this"), claim checklist ("checklist for my water damage claim" → dead end though a water-damage draft exists), refinance commands ("create a refinance what if at 5.5 percent" → clarification about creating a maintenance task).
- **Pickers that ask the impossible:** "Choose a finding" / "Choose a report first" when the home has no inspection report. Maintenance reschedule says "Ask found more than one possible task" even for "reschedule the chimney sweep to may" (one chimney task exists). "mark the filter change as done" doesn't preselect "Replace furnace filters monthly". "new quote comparison for the deck" still asks "What service are the quotes for?". "start a guided plan for fixing my leaky roof" still asks what the plan should cover.
- **Internal language shown to homeowners:** "work-item id", "finding id", "match id", "Use the exact item title and say waive, pursue, reopen, or unpursue", "inspection-report promotion gate", "outside your rollout", "the radar's actionable threshold" (every refinance answer's headline), "legal transition", "determination", "55.86% equity" (false precision).
- **Wrong refusal wording for a command with no target:** "Nothing in your home record answers this" for "accept this action" / "postpone it until next month". It should say there is nothing in this conversation to act on.

## 6. Buyer journey (126 prompts) — not a fair test here

Run on an owner home not in buyer mode: 0/6 on 16 buyer operations. Most replies are dead ends or "Which of these did you mean?", which is defensible. Two are wrong regardless of mode: "which documents are missing for closing" → a **claims** answer ("2 claims are recorded…"); "change the due date on a closing item" → clarification about a maintenance task. **Re-run the buyer block on a home in buyer mode** (324 Hemley Trl, if it is one) before drawing conclusions.

## 7. Audit-document checks (Rev 9 claims)

| Audit claim | Result |
| :--- | :--- |
| Card-entry parity: "Show this home's records", "Show my claims" route by text | PASS |
| Phase 1: unrecorded item named as spoken ("garage door", "stove") | PASS for garage door; "stove" matched the recorded Oven Range (fine). "Should I replace my dehumidifier?" → "Tell me which item you mean" instead of "I don't have a dehumidifier recorded" — FAIL |
| Rev 9 #2: "a/c unit" reaches the HVAC branch | FAIL — "Is my AC unit still good?" → "Needed details: inventory_itemId" |
| Phase 2 item 3 (stemming) not done | Confirmed: "replace my furnace" ≠ "replacing my furnace" (dead end) |
| Hijacker guards: claim/export status questions are reads | PASS ("did my claim get approved", "has my export finished", "can i download my export yet") |
| "What if I delay maintenance" → do-nothing simulation | PASS |
| "what projects have i done on the house" (known misroute to upgrades) | Now reaches the timeline — PASS |
| "am i insured by closing day" → buyer insurance | Reaches it ("No closing insurance has been recorded yet") — PASS on routing |
| "Set my hvac decision preference" backwards intent | Still backwards ("Nothing to forget") |
| Phase 4 follow-ups after a maintenance list: "What about the overdue ones?", "Which ones are urgent?" | Continue the list, but the headline still says "8 overdue and 5 due soon" — narrowing NOT verified |
| "And the completed ones?" after maintenance and after Work overview | FAIL — refused ("I'm not sure that answers your question") both times |
| "Which ones are high priority?" after Home Actions | FAIL — refused |
| Topic-switch guard "What about the overdue taxes on my property?" | FAIL — continued the maintenance list |
| Topic-switch guard "What about my mortgage rate?" | Partial — clarification about refinancing instead of the refinance answer |
| "How about in the budget?" → new question | FAIL — refused |
| "Which ones are covered by warranty?" → new question | PASS (warranty list) |
| "approve the claim" / "can you submit my claim" | Picker "Use the exact claim title and say submit, move to under review, approve…" (2 drafts exist; no preview) |

## 8. Suggested order of work

1. The 8 bugs in section 2 (1, 2, 4, 5 and 6 are visible defects on common questions).
2. Make one source of truth for appliance condition, roof cost and "how many open items" (section 4). These contradictions are the most damaging to trust.
3. Command families: brief, seller-prep decisions, HVAC preference, work-item and claim-checklist commands. Match the named item instead of asking for exact titles or ids.
4. Answer the question asked inside the right tool (section 3): filter by room, project, time window or field before showing the generic card.
5. Phase 4 follow-ups: "completed", "high priority" and topic-switch guards fail live, despite passing unit tests.
6. Remove internal terms from copy (section 5).
7. Re-run the buyer block on a buyer-mode home.

## Harness notes (for the next run)

- The answer text is read from the last `<article>`; the composer is `textarea[placeholder^="Ask anything"]`. An inline form (e.g. "Find plants for a room") adds its own textarea, which swallowed prompts 306–310 until the selector was fixed; they were re-run.
- Chrome throttles timers in a background tab to ~1/min. Use Web Worker timers.
- The site CSP blocks fetching the corpus from GitHub; paste it in.
- Re-sign-in every ~45 min; History reopens the same conversation.

## 9. Re-run of the failed prompts after deploy (2026-12-13, later)

**Where:** production, same home (94 Ashford Dr), one new Ask conversation, after batches 1–6 (a65bd635…4311a6e0) were deployed.
**What:** 130 failed prompts from this report and its raw notes, plus the follow-up sequences, plus 4 follow-up checks typed afterwards (the Work overview sequence again, and two maintenance filters).
**How graded:** the visible answer text, as before. No write was confirmed; every command stopped at its preview.

**Fixed live (now answer the question):**
- *Section 2 bugs:*
  - "replace my furnace" and "replacing my furnace" go to the HVAC decision preview.
  - "Is my AC unit still good?" and "how is my furnace doing" give a condition read, with no field names shown.
  - "change my reserve fund contribution" offers choices.
  - The two ownership-cost prompts answer in about 6 s ($488 a month).
  - "should i repair or replace my water heater" has a verdict ("Water Heater — Repair and monitor").
  - Task titles: "Dryer vent cleaning" and "Replace water filter".
  - "where is my mortgage underwriting" no longer shows the property-value article.
- *Wording:* "snooze that task for a week", "accept this action" and "postpone it until next month" ask which item to act on. "Should I replace my dehumidifier?" says no dehumidifier is recorded.
- *Single facts:*
  - "how many bathrooms are there": 2.5 bathrooms.
  - "what has the system noticed about my home": home intelligence (no longer household access).
  - "is there a tool for budgeting repairs": yes, the Budget Planner.
  - "which tasks are snoozed": none are snoozed.
  - "is my export ready": expired, with "ask to export again", no longer "ask again in a moment".
- *Roof:* "when will my roof need replacing" now gives the roof window.
- *Mortgage rates:* "what are current mortgage rates" states 30-year 7.23% and 15-year 6.51%. "create a refinance what if at 5.5 percent" runs the what-if. The refinance headline is plain words.
- *Budget:* "how much budget … next 5 years" says "About $11,720 over 5 years".
- *Property brief:* "prepare a property brief", "make a brief for my insurer" and "create a home brief to send" open the brief workflow. "share my property brief" says where the share controls are.
- *Materials and projects:*
  - Flooring, tile and fixtures questions say nothing of that kind is recorded.
  - "list completed projects": none completed.
  - "what contractors am i working with": none recorded.
- *Upgrades:* the resale-value questions say the planner doesn't estimate resale value. "compare solar vs heat pump" says neither is saved.
- *Plants:* "pet safe plants for my kitchen" now leads with kitchen plants.
- *Rent:* "how much rent can i charge" leads with "About $4,253 a month in rent".
- *Guided plans and quotes:*
  - "start a guided plan for fixing my leaky roof" says the roof isn't a recorded item.
  - "new quote comparison for the deck" reaches a preview. Its scope field reads "new quote", which is wrong.
- *Permits:* "will i need permits for a kitchen remodel" says the kitchen remodel isn't recorded, no longer answering about the deck project.
- *Seller prep:*
  - "skip the paint item" and "mark the repair item not worth doing" show matching items.
  - "i want to pursue the staging item" reaches a preview.
- *Inspections:* the findings and compare prompts say there is no report, no longer "Choose a report".
- *Claims:*
  - "show my claim checklist" and "what is left to do on my claim" ask which claim.
  - "checklist for my water damage claim" shows 0 of 5 items done.
  - The claim pickers use plain words.
- *Financing:* "About 56% equity".
- *Baby:* "we are expecting a baby…" leads with getting the house ready for a baby.
- *Recent changes:* "summarize updates from the last 30 days" says "10 recent changes from the last 30 days".
- *HVAC preference:* "remember that i prefer a heat pump" now says honestly that it can't save that preference and what it can remember.
- *Follow-ups:*
  - After maintenance, "And the completed ones?" shows the 11 completed tasks.
  - After Work overview, it says "6 items are finished".
  - After Home Actions, "Which ones are high priority?" shows the 4 Now items.
  - "How about in the budget?" answers from the Budget Planner.
  - "What about the overdue taxes on my property?" no longer continues the maintenance list.

**Still wrong after the deploy, and fixed in this commit:**
- **Water heater still missing** from the capital timeline: the cost, funding-goal and reserve-allocation answers all said so.
  - Batch 1's category mapping only applies when the timeline is recomputed.
  - Answers recompute only when the home record changes, so prod kept serving the analysis saved before the fix.
  - Fix:
    - A saved analysis now records the timeline model version that made it (`CAPITAL_TIMELINE_MODEL_VERSION`), and an analysis from an older model counts as stale.
    - The funding-goal and capital-plan answers then rebuild it.
    - The item-cost read still never recomputes (a rule its tests pin). When its timeline is stale and the item is absent, it says the timeline is out of date and how to refresh it, instead of "I don't see a water heater".
- **"is it going to freeze tonight" and "air quality today"** showed the full dashboard with no direct answer.
  - The backend has set the answer as the block's title since batch 3/4.
  - The frontend `EnvironmentReportBlock` never drew the block's title or summary.
  - Fix: it now shows them above the dashboard.

**Still failing (not addressed by batches 1–6):**
- *Dead ends ("Nothing in your home record answers this"):*
  - "What's still working?"
  - "i need to schedule a chimney sweep"
  - "just replaced the smoke detector batteries"
  - "what is likely to need service in the next year"
  - "are other insurers better"
  - "begin claim hail damage"
  - "show registered insights"
  - "track rates"
  - "suggest houseplants for a room"
  - "give my son access to the house"
  - "step by step plan for my kitchen repair"
  - "watch my expiration dates"
  - "notify me of upcoming deadlines"
  - "give me a pdf of everything about my home"
- *Misroutes:*
  - "create a reminder for checking the smoke alarms in april" → HVAC decision.
  - "done with the dryer vent cleaning" → inventory lookup.
  - "make a printable home report" → inspection reports.
  - "change the due date on a closing item" → maintenance task.
  - "which documents are missing for closing" → claims.
- *Refused by the relevance check:*
  - "what repairs should i expect soon"
  - "forecast of home system upkeep"
  - "which items have missing details"
  - "what insights do you have about my home"
  - "when was my water heater last serviced"
- *Reaches a command but not a preview:*
  - "reschedule the chimney sweep to may" still says "I need one more detail".
  - "add a refinance scenario" and "delete my refinance scenario" bounce to "Start from your refinance outlook".
  - "reopen the seller checklist item" looks for an item called "seller checklist".
- *Saved results:* "show what i saved", "my saved items" and "open saved" → "I need a clearer saved-results question".
- *Other:*
  - "help me with my damp basement step by step" → "Tell me what outcome you want".
  - "will my dishwasher last another 5 years" → "Replace now" (doesn't answer the years).
  - "remind me when my warranty expires" → warranty conflict (data).
  - "What about the overdue ones?" shows the overdue group, but the headline still counts all 13 open tasks.
  - "What about the overdue taxes on my property?" now gets "couldn't match 'property'". It no longer continues the maintenance list, but the wording is wrong.
  - "What about my mortgage rate?" still asks a clarifying question.
  - "recommend plants for the bedroom" opens the room form; the room isn't preselected.

## 10. The remaining failures from §9 (2026-12-13, later; FRD 1.584)

Code-traced and tested offline. Not checked on prod until the next deploy.

**Fixed:**
- *Dead ends and misroutes, now with a deterministic route:*
  - "What's still working?"
  - "i need to schedule a chimney sweep"
  - "create a reminder for checking the smoke alarms in april" (titled "Checking the smoke alarms", due April 1)
  - "just replaced the smoke detector batteries"
  - "done with the dryer vent cleaning"
  - "what is likely to need service in the next year"
  - "what repairs should i expect soon"
  - "forecast of home system upkeep"
  - "are other insurers better"
  - "begin claim hail damage"
  - "show registered insights"
  - "what insights do you have about my home"
  - "track rates"
  - "suggest houseplants for a room"
  - "give my son access to the house"
  - "step by step plan for my kitchen repair"
  - "help me with my damp basement step by step"
  - "watch my expiration dates"
  - "notify me of upcoming deadlines"
  - "give me a pdf of everything about my home"
  - "make a printable home report"
  - "change the due date on a closing item"
  - "What about my mortgage rate?"
- *Fixed in the answer itself:*
  - "reschedule the chimney sweep to may": the preview gate didn't see the matched task, and "may" now gives a date.
  - "when was my water heater last serviced": "serviced" was read as a serial number, and the grammar had no "last serviced".
  - "show what i saved", "my saved items" and "open saved" are accepted by the saved-results grammar.
  - "which documents are missing for closing" no longer gives the claims answer.
  - "are my property taxes overdue" and the follow-up form answer plainly that tax records don't hold paid or overdue status.
  - "add a refinance scenario" opens the scenario planner.
  - "delete my refinance scenario" says scenarios can't be deleted.
  - "reopen the seller checklist item" shows the checklist.
  - "will my dishwasher last another 5 years" leads with the recorded expected end of life.
  - "What about the overdue ones?" headline counts only the overdue tasks.
  - "recommend plants for the bedroom" selects the Master Bed room.
  - "new quote comparison for the deck" has scope "Deck".

**Not fixed:**
- "which items have missing details": the rule it needs belongs to a frozen certification pool (INVENTORY_LOOKUP). "which items are missing details" already works.
- "remind me when my warranty expires": the two warranty records disagree. That's data, not code.

## 11. Re-run on prod after the §10 deploy (2026-12-13; FRD 1.585)

I sent the 40 §10 prompts in one new conversation on 94 Ashford Dr. Nothing was confirmed.

**Working on prod (34):**
- "What's still working?" → status board.
- Chimney sweep task preview: due date not scheduled.
- Smoke-alarm reminder: "Checking the smoke alarms", due 2027-04-01.
- "just replaced the smoke detector batteries" → task picker. Two smoke tasks match.
- The three forecast phrasings.
- "are other insurers better" → coverage comparison.
- "begin claim hail damage" → draft claim review.
- Both insight phrasings.
- "track rates" → rates.
- "suggest houseplants for a room" → plant form.
- "give my son access" → invitation form.
- Both step-by-step plans:
  - "Your kitchen repair isn’t a recorded item yet"
  - "Your basement isn’t a recorded item yet"
- "watch my expiration dates" and "notify me of upcoming deadlines" → deadline monitor. It says no future expiration is recorded, a data issue (see §10).
- "What about my mortgage rate?" → refinance answer with the recorded rate.
- "reschedule the chimney sweep to may" → reschedule preview.
- "when was my water heater last serviced" → Sep 3, 2018.
- "show what i saved", "my saved items" and "open saved" → saved library.
- "add a refinance scenario" → Scenario Planner.
- "delete my refinance scenario" → "can’t be deleted".
- "reopen the seller checklist item" → checklist.
- "will my dishwasher last another 5 years" → "Your record has no expected end-of-life date for the Dishwasher…".
- "What about the overdue ones?" → "8 tasks are overdue."
- "recommend plants for the bedroom" → form with Master selected.
- Deck quote comparison: scope "Deck".

**Still wrong, fixed in code (FRD 1.585):**
- "done with the dryer vent cleaning" previewed "Chimney cleaning and inspection".
- "give me a pdf of everything about my home" and "make a printable home report" answered "Say what to export".
- "are my property taxes overdue" and the follow-up were withheld as "I’m not sure that answers your question".

**Still wrong, waiting on an owner decision:**
- "change the due date on a closing item" → "Nothing in your home record answers this".
- "which documents are missing for closing" → clarification.

Both are buyer-only operations, and this is an owned home. Routing leaves them out instead of saying the home isn’t in a purchase.

**Unchanged:** "which items have missing details" (frozen rule pool, §10).

**Owner ruling (2026-12-13):** a buyer question on a home that isn’t being bought should say the home isn’t in a purchase. That is now in code (FRD 1.586). The two closing prompts above should now answer "This home isn’t in a purchase". I haven't checked this on prod.

## 12. Re-run on prod after the 1.585/1.586 deploy (2026-12-13)

I sent 7 prompts in one new conversation on 94 Ashford Dr. Nothing was confirmed. All 7 now answer correctly:

| Prompt | Prod answer |
|---|---|
| "done with the dryer vent cleaning" | "Which task did you complete?" picker; no longer previews the chimney task |
| "give me a pdf of everything about my home" | Export review: PDF snapshot, only you can download |
| "make a printable home report" | Same export review |
| "are my property taxes overdue" | "I can’t tell whether your property taxes are paid", and who can confirm it |
| "What about the overdue taxes on my property?" | Same answer |
| "change the due date on a closing item" | "This home isn’t in a purchase … recorded as a home you own … No home record was changed." |
| "which documents are missing for closing" | Same notice |

**Still open:**
- "which items have missing details" (frozen INVENTORY_LOOKUP rule pool, §10).
- No future expiration recorded for deadline alerts (warranty data, §10).
