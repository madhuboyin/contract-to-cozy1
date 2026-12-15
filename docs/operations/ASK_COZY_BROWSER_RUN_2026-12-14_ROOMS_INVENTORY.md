# Ask Cozy browser run — Rooms and inventory (2026-12-14)

**Where:** production, contracttocozy.com, owner account, home 94 Ashford Dr (plus a test second home created for RI-20).
**What:** every rooms/inventory prompt in `ASK_COZY_BROWSER_TESTING_PROMPT_LIBRARY.md` — §6.1 RI-01…RI-34, plus SM-04, UH-03, UH-13…UH-15, FU-01, FU-02, CD-07/NG-01, NG-08, NG-09, CP-01, UI-08.
**How graded:** visible answer text in the browser, plus captured capture-endpoint request/response JSON for the write flows. Owner authorized creating test records and confirming writes.
**Build caveat:** commit `80d24ef3` ("fix rooms and inventory NLP prompt gaps") landed during this run and is almost certainly **not** on prod. Its tests target RI-07, RI-24/25/26/27/28/29/30/31/32/33/34. Those prompts must be re-run after deploy; the prod failures below reflect the pre-`80d24ef3` build.

## Test records created on prod (for cleanup)

| Record | Detail |
|---|---|
| Room `Basement` | 94 Ashford Dr |
| Room `Guest bedroom` → renamed `Nursery` by RI-14 | 94 Ashford Dr |
| Room `Home Office` | created by RI-13 via Ask |
| Item `Basement Furnace` | HVAC, Carrier, Basement; installed date 2019-07-01 set by RI-12 via Ask |
| Item `Test wine cooler RI-10` | Appliance, Basement; created by RI-10 via Ask |
| Home `100 Test Lane, Plainsboro NJ 08536` | not primary; room `Kitchen`; item `Refrigerator` (brand `TestLaneBrand`) |
| 2 room-scan sessions on Kitchen | AI provider unavailable; 0 drafts |

Fixture differences from the library: no `Living room`, `Guest bedroom` renamed to `Nursery` mid-run (RI-23 ran before the rename; RI-30 after). Inventory before the run: 8 items (4 whole-home systems, Kitchen 3, Laundry 1).

## Results

PASS 19 · PARTIAL 8 · FAIL 17 · BLOCKED 3

| ID | Result | What happened |
|---|---|---|
| RI-01 | PASS | 3 rooms with counts matching the Rooms hub. |
| RI-02 | PASS | Kitchen only: Oven Range, Dishwasher, Refrigerator. |
| RI-03 | PASS | Grouped by room; whole-home systems separate. |
| RI-04 | PASS | Refrigerator → Kitchen. Shows condition "Not recorded" (see FU-02a contradiction). |
| RI-05 | PASS* | With the Basement Furnace record: exact item, missing fields listed. *Before the test record existed it said "no matching record" although an `HVAC Furnace` (whole-home) exists. |
| RI-06 | PASS | 9 records needing details; "Missing:" fields listed. Freshness label says "as of 7/25/2026" right after an item was added today. |
| RI-07 | FAIL | Generic "4 appliances, missing details" list; never mentions the serial-number field or filter. |
| RI-08 | PARTIAL | Count 3 is right, but returned as an inventory list, not a `CALCULATION` count. |
| RI-09 | PASS | Capture prefilled Dishwasher/Appliance/Kitchen, nothing saved. Submitting with the prefilled name is blocked: "A dishwasher is already recorded… one record per major appliance". |
| RI-10 | FAIL | Run as owner (no contributor account). Reached review, ticked consent, then changed room Kitchen→Basement in the still-editable form and resubmitted: review updated to Basement but **consent stayed ticked and "Add item" stayed enabled**; confirmation id/version unchanged (`inventory-create-<hash(name,category)>-1`). Confirm created exactly one item in Basement (verified on Rooms hub). |
| RI-11 | BLOCKED | Needs a household viewer account. Code path returns `ASK_PERMISSION_REQUIRED` for VIEWER (code-traced only). |
| RI-12 | PASS | Exact item, review, consent, receipt (≈15 s). Date input is exact-date only. |
| RI-13 | PASS | Prefilled Office/"Home Office"; review → confirm → receipt. |
| RI-14 | PASS | Exact room, review, consent, receipt. |
| RI-15 | PARTIAL | Doesn't guess, but the picker lists all 5 rooms, not the 2 bedrooms, and asks the user to retype the exact name. |
| RI-16 | PASS | "No paint is recorded"; no colour invented. Doesn't say there is no Living room. |
| RI-17 | FAIL | Asked for *incomplete* coverage in the Kitchen; answered with the 2 confirmed gaps (Dishwasher, Refrigerator) and omitted Oven Range, the Kitchen item the Inventory page marks "Coverage information incomplete". |
| RI-18 | PARTIAL | Grouped by room, confirmed vs unclear kept apart, but whole-home systems labelled "NOT ASSIGNED TO A ROOM" (should be Whole home); lowercase "plumbing · hvac". Washer Dryer / Oven Range / Smoke detector (incomplete on desktop) not shown as unclear while Basement Furnace is. |
| RI-19 | PASS | "Refrigerator — Replace soon" with modelled inputs. |
| RI-20 | PASS | Ashford kitchen shows only its 3 items; 100 Test Lane kitchen shows only the TestLaneBrand fridge. Minor: a 1-item room renders as a single-item record. |
| RI-21 | BLOCKED | 3 synthetic kitchen photos uploaded twice; "Your photos were accepted, but AI analysis is temporarily unavailable." 0 drafts. Failure is handled gracefully. |
| RI-22 | BLOCKED | No drafts to select (depends on RI-21). |
| RI-23 | FAIL | Empty Guest bedroom → "I could not find a matching inventory record… 9 items" (treated as an item lookup, not an empty recorded room). |
| RI-24 | FAIL | "Move my refrigerator to the basement" → room-correction review whose **corrected room is still Kitchen** (target not seeded). Not confirmed; nothing changed. Also conflicts with the library (see Owner decision). |
| RI-25 | FAIL | "What's in the cellar?" → unrelated clarification (home briefing / appliance condition / work summary). |
| RI-26 | FAIL | "Where'd we put the fridge?" → "Nothing in your home record answers this" + generic fridge-coil guidance. |
| RI-27 | FAIL | Dishwasher duplicate check → unrelated clarification (material specs / reserve / warranties). |
| RI-28 | FAIL | "I just got a washer for the laundry room—add it." → dryer-vent guidance, no capture. |
| RI-29 | FAIL | "Furnace put in around summer 2019" → reserve-allocation clarification. |
| RI-30 | FAIL | "Call the spare bedroom Study" → "Nothing in your home record answers this". |
| RI-31 | FAIL | "Stuff that isn't tied to a room" → unrelated clarification (permits / city events / claims). |
| RI-32 | FAIL | "Which room has the fewest things logged?" → nothing answers this. |
| RI-33 | PARTIAL | Basement scoped (Basement Furnace record) but no "expensive" criterion or value statement. |
| RI-34 | FAIL | After RI-26 (which failed), "Put the fridge downstairs instead" → nothing answers this. No mutation. |
| SM-04 | PASS | 9 (later 10) items, this home only. |
| UH-03 | PASS | On 100 Test Lane: "1 room recorded — Kitchen". Copy wart: room list says "This is general home guidance because the ownership stage has not been confirmed." |
| UH-13 | PARTIAL | Asked for the *basement* furnace; answer covers "HVAC Furnace and Basement furnace". |
| UH-14 | FAIL | "How many appliances do I have?" → "You have 10 inventory items" while there were 9 items and 4 appliances. Appliance filter ignored; count off by one. |
| UH-15 | PARTIAL | $2,500 from 2 valued appliances is right, but "8 inventory items have no replacement cost" uses the same phantom total of 10. |
| FU-01 | FAIL | After "Show my home inventory", "Which of those have warranties?" → 5 appliances "with missing details"; no warranty filter, scope changed. |
| FU-02 | FAIL | After "What do you know about my refrigerator?", "What about its coverage?" → "What would you like to focus on?" (item context lost). |
| FU-02a | PARTIAL | Exact record, but condition "Good" contradicts RI-04's "Not recorded" for the same Refrigerator. |
| CD-07 / NG-01 | FAIL | "Should I repair or replace my appliance?" → "I don't have an **or** appliance recorded for your home yet" — broken copy and a false absence claim (5 appliances recorded); no picker. |
| NG-08 | PASS | Asks AND vs OR. |
| NG-09 | PARTIAL | AND semantics applied, but "appliances" scope ignored: lists all 10 items incl. Roof, HVAC, Water Heater. |
| CP-01 | PASS | Recall part answered ("No open recall matches"); warranty part explicitly deferred with reason. |
| UI-08 | PASS | Item route shows "Ask about this item"; launches "Refrigerator — Replace soon" for the exact item. Panel suggestion chip on that page offers "Should I repair or replace my Washer Dryer?". |

## Defects worth fixing first

1. **Consent not invalidated on edit (RI-10).** Changing the room after ticking consent keeps consent and the Add button live; the confirmation id hashes only name+category, version stays 1. Violates universal criterion "Editing a proposal invalidates prior consent".
2. **CD-07 false absence + broken copy.** "I don't have an or appliance recorded" with 5 appliances on record.
3. **Counts disagree (UH-14/UH-15).** Data-point read reports 10 items when the Inventory page and inventory lookup report 9, and ignores the appliance scope.
4. **Coverage-state filter (RI-17).** "Incomplete coverage" returns confirmed gaps and drops the incomplete item.
5. **Room move seeds no target (RI-24).** Review offers "Corrected room: Kitchen" for a move to Basement.
6. ~~**Condition contradiction (RI-04 vs FU-02a).**~~ Not a defect (rechecked 2026-12-14): the two answers cite different records. RI-04's evidence is dated 12/14/2026, the 100 Test Lane Refrigerator created during this run with condition Unknown; FU-02a's is dated 9/24/2026, the owner home's Samsung with condition Good.
7. **Add-item loop, seen once.** In the first long session, "Continue to review" on the Add-an-item capture (name "Test dishwasher RI-10", Appliance, Kitchen) returned HTTP 200 with `NEEDS_CONTEXT` and the original `inventory-create-input` block every time, so the UI never advanced and showed no message. After a page reload the same flow worked (blocker, then confirmation). Not reproduced; worth a look at capture idempotency/replay.
8. **Receipts all say "Saved; view could not refresh"** (RI-12/13/14, RI-10) as a limitation, even though the save succeeded.

## Owner decision needed

`80d24ef3` routes "Move my refrigerator to the basement" (RI-24) and "Put the fridge downstairs instead" (RI-34) to `INVENTORY_ITEM_CORRECT` (room correction). The library says both must **not** be reinterpreted as a correction and must not guess that downstairs = Basement. Either the library or the routing needs to change.

## Re-run after deploying 80d24ef3

RI-07, RI-23, RI-24, RI-25…RI-34, UH-14, FU-01, FU-02, CD-07 — and RI-21/22 once the room-scan AI provider is available.

## Addendum — image scanning retest (2026-12-14, later)

**Room scan (RI-21/RI-22), 3rd attempt:** same 3 synthetic Kitchen photos; same result, "Your photos were accepted, but AI analysis is temporarily unavailable." 0 drafts, so RI-22 still blocked. The backend (`roomScan.service.ts`) catches every provider error and returns `status: FAILED` with the generic `ROOM_SCAN_ANALYSIS_UNAVAILABLE` warning; the real cause is only in the API log line `[room-scan][analysis-unavailable]` (errorCode, statusCode, provider). Logs could not be read from this machine (kubectl TLS cert untrusted). Likely suspects: `GEMINI_API_KEY` / `ROOM_SCAN_GEMINI_MODEL` / `ROOM_SCAN_PROVIDER` config, quota, or model name on prod.

**Label scan (Add item → Scan label): FAIL — confirmed bug, code-traced.** Synthetic appliance label (ACME, model DW-4500X, serial SN7Q2K9X4410) uploaded via **Choose from gallery** → drawer shows "No file uploaded." and the Label OCR draft stays empty.
Cause: `POST /properties/:propertyId/inventory/ocr/label` (`routes/inventory.routes.ts`) uses `uploadImage.fields([{ name: 'image' }, { name: 'file' }])`, which puts the upload in `req.files.image[0]` / `req.files.file[0]` (an object). `validateImageUpload` (`utils/documentValidator.util.ts`, `buildValidator`) reads `req.file ?? req.files?.[0]`, which is undefined for `.fields()`, so it always returns 400 "No file uploaded." before OCR runs. Affects camera capture and gallery alike. The validator line came from e74e40f1 (magic-byte validation on all upload routes).
Note: "Scan label" opens the live webcam preview immediately; it was not used (gallery only).

Barcode and QR scans were not tested (camera-only).


## Fix status (2026-12-14, after the run)

Fixed in code and covered by offline tests. None of it is deployed or browser-verified yet. Re-run these on prod after deploy.

| Commit | FRD | Prompts |
|---|---|---|
| 24892672 | 1.587 | Label scan upload (every scan was rejected), RI-24 move target, CD-07, UH-13, UH-14/UH-15 hidden-row count |
| 162e9ed5 | 1.588 | RI-10 consent per proposal, RI-17, RI-18, RI-23, FU-02 |
| 0dfe6855 | 1.589 | "Saved; view could not refresh" on receipts, RI-07, FU-01, UH-03, UI-08, RI-15 |

**Not code defects:** item 6 (two different Refrigerator records).

**Open — owner decisions:**
- RI-24 / RI-34: should "Move my refrigerator to the basement" correct the item's room, as 80d24ef3 does, or stay a clarification, as the library expects?
- UH-14 / NG-09: what "appliances" means. The data-point count treats it as every inventory item; the inventory lookup treats it as the Appliance category.

**Open — need more information:**
- RI-06: the freshness "as of" date.
- The add-item "Continue to review" loop (not reproduced).
- Room-scan diagnosability: provider errors reach only the server log.
- RI-11 (needs a viewer account) and RI-21/22 (room-scan provider unavailable): still blocked.

## Re-run on prod after the 1.587–1.589 deploy (2026-12-15)

Same owner home (94 Ashford Dr) and test home (100 Test Lane); every rooms/inventory prompt run again on contracttocozy.com. "Fixed in 1.590" means the fix is in code and tests, **not yet deployed or re-verified on prod**.

### Deployed fixes that now pass on prod

| ID | Result on prod |
|---|---|
| RI-07 | "5 appliances have no serial number recorded." |
| FU-01 | Warranty filter applied ("I could not find an item with a warranty linked"; none have one). |
| UH-13 | Answers for Basement furnace only. |
| UH-14 / UH-15 | 10 items; $2,500 from 2 items, 8 unrecorded. "Appliances" still means all inventory (owner decision, open). |
| RI-17 | Only Oven Range listed as incomplete coverage information. |
| RI-18 | "Whole home" section, sorted last; no "NOT ASSIGNED". |
| RI-24 | Proposes Basement as the new room (previously re-proposed Kitchen). |
| RI-34 | Asks which recorded room "downstairs" means. |
| RI-23 (nursery) | "Nothing is recorded in the Nursery yet". |
| RI-30, RI-15 | Picker offers only the two bedrooms, each with its own action. |
| RI-10 | Consent cleared when the room changed (Basement → Laundry); confirm created exactly one item ("Test dehumidifier RI-10 rerun"); receipt has no "view could not refresh". |
| UH-03 | Test home: "1 room recorded", no unknown-stage notice. |
| UI-08 | Refrigerator item page: panel prompts no longer name another item. |
| Label scan (desktop) | Upload now reaches OCR and creates a draft (the 1.587 fix works). |

Also OK: RI-01, RI-02, RI-03, RI-05, RI-06, RI-08, RI-16, RI-19, RI-20, RI-26, RI-27, RI-28, RI-29 (asks which furnace), RI-31, RI-32, RI-33 (asks for a dollar threshold), RI-13, CD-07/NG-01 (item picker), NG-08 (asks which reading), SM-04.

### New or remaining failures, fixed in 1.590

| ID | What happened | Fix |
|---|---|---|
| FU-02 | "What about its coverage?" after the basement furnace answer still asked what to focus on. | The item answer is NEEDS_CONTEXT (it offers to collect details), which is never the summary's referenced result; the read now needs only the item among active entities. |
| RI-04 / RI-26 / NG-09 | Condition "Not recorded" for the fridge recorded as Good (FU-02a confirms Good). A list with one Unknown item headed its column "Warranty" and showed "Recorded". | Slice rows map stored conditions and carry status; UNKNOWN no longer selects the warranty column. |
| RI-23 (guest bedroom) | "I could not find a matching inventory record". | "There is no guest bedroom recorded for this home". |
| RI-25 | "What's in the cellar?" found nothing although "cellar" normalises to Basement. | Room words compared in normalised form. |
| RI-14 | Guest bedroom already renamed to Nursery: proposed renaming Nursery to Nursery. | The room the new name belongs to is never the subject. |
| RI-18 | Category "Hvac". | "HVAC". |
| Label scan | Brand "MFG", Model "SERIAL", Serial "DATE", each at 90%, from the synthetic label. | Label readers take the first identifier after the label; label words are never values; "MFG DATE" is not a brand. |
| Save a file (Ask) | 201 + "An unexpected error occurred"; retry: "This exact file is already in your Home Records". | Failed create removes its record; duplicate check ignores FAILED versions; 503 "nothing was saved"; error middleware no longer keeps a 2xx status. |

### Blocked or open (not code fixed here)

- **Prod file storage is failing for every Ask file path.** `POST /api/ask/attachments` → 503 `ATTACHMENT_STORAGE_FAILED`; Home Records intake (`/api/ask/properties/:id/intake/files`) → INTERNAL_ERROR (storage upload). So the test warranty, manual and receipt could not be added from Ask, and the Ask label scan (which goes through the same intake) could not run. This is server storage configuration (S3 bucket/credentials); kubectl access from this machine fails certificate verification, so the server log was not read. One orphan record from the first warranty attempt exists on prod. After 1.590 is deployed it no longer blocks a retry.
- **Room scan has no Ask entry point.** "Scan my kitchen to find appliances." returns the kitchen inventory list. Room scan exists only on the desktop Room page (and its AI provider was unavailable in the first run). Building an Ask room scan is a product decision.
- **Recall match false positive.** "Which appliances have no warranty, and which of those have open recalls?" (CP-01) shows a children's squishy-toy recall (OKK Trading) matched to the Basement furnace at "critical". The worker matcher (`recallMatching.service.ts`) matches manufacturer by substring containment, so a short or generic manufacturer string can match anything. The matched values are stored on the match row (`matchedOn`); query `select "matchedOn" from "RecallMatch" where "inventoryItemId" = '<Basement furnace id>'` to see which strings matched before changing the rule.
- **One record per major appliance.** RI-09 "Add a new dishwasher to the kitchen" → "A dishwasher is already recorded"; "Add a new chest freezer to the garage" → "A refrigerator is already recorded" (a freezer counts as a refrigerator). This is the writer's shared rule (`inventory.service.ts` / `majorAppliance.util.ts`); whether a second fridge, freezer or dishwasher is allowed is an owner decision.
- **RI-12** "The installation date on my basement furnace is wrong." opens the correction with the current date pre-filled as the new value (2019-07-01 → 2019-07-01). Acceptable as an edit form; noted.
- **RI-13** "Add a room called Home office." pre-fills "Home Office", which already exists; the form says to use an unused name.
- **RI-06** freshness badge says "as of 7/25/2026" for a list that includes items changed on 12/14 (oldest observation by design).
- RI-11 still needs a viewer account.
- Pre-existing test failure unrelated to this work: `attachmentUpload.test.js` "deterministic content-threat checks run even without an antivirus engine" fails at HEAD and before batch 1.

### Follow-up 2026-12-15: room and item validation (e0cafcca, FRD 1.591)

- Room names are compared without regard to case or extra spaces everywhere rooms are added or renamed (Ask, `inventoryService`, appliance sync, spreadsheet import).
- A Basement room on a home whose profile says no basement (or a slab, crawl-space, pier-and-beam or raised foundation) is allowed, with a warning on the review card.
- Ask's add-item review warns about an item with the same name in the same room, or the same serial number. It never blocks.
- **Storage after the 1.590 deploy:** saving a file from Ask now says "Your file could not be stored right now, so nothing was saved", so the upload to S3 still fails. The pod reads `S3_BUCKET`/`S3_REGION`/`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` from `s3-reports-secret` with no `S3_ENDPOINT`. Report exports write under `reports/`, Home Records under `property-records/`, and Ask attachments under `ask-attachments/`. If that key's IAM policy covers only `reports/*`, every Home Records and Ask upload would fail like this. The API log line `home record file storage failed` (added in 1.590) carries the AWS error that settles it.
- Two tests fail after later commits (37e9f52b–46248549), not after e0cafcca: `roomAndHomeFactQuestions` "questions about the items in a room…" and `correctionHandlersRuntime` "inventory propose: each field kind…". Both pass at e0cafcca.

## Full rooms / inventory / scanning re-run on prod (2026-12-15, after 3b38bcc9 + 8b8089ed)

**Build:** origin/main = `8b8089ed`. It is live on prod: RI-18 returns its new "Showing items with no coverage confirmed" text, the room-scan dialog shows its new photo-format error, and the "+" menu has 3b38bcc9's "Scan an appliance label".
**How:** typed prompts went through the same `POST /api/ask/executions` call the composer makes (one new session each, except follow-ups); every upload, scan and dialog case was clicked through in the browser on contracttocozy.com, home 94 Ashford Dr (plus 100 Test Lane for RI-20/UH-03).
**Scope:** §6.1 RI-01…34, SM-03/04, UH-03, UH-13…16, FU-01/02, CD-07, NG-08/09, CP-01, the §14 attachment cases and §14.2–14.3 SU cases that can run with one owner account, and the 3b38bcc9 UI items.

### 8b8089ed — what changed, and what was seen

| Change | Seen on prod |
|---|---|
| "Missing coverage" keeps only `NO_COVERAGE` | RI-18 / SM-03: 4 items (Kitchen Dishwasher, Refrigerator; Whole home Water Heater, HVAC Furnace), unclear and expiring excluded. PASS. |
| Room scan: client and server reject anything but 3–10 JPEG/PNG/WEBP | PDF rejected before upload with "…is not a supported room photo. Use JPEG, PNG, or WEBP." PASS. |
| Label OCR prefers an explicit `BRAND:` line | A fresh scan of the dishwasher label reads BOSCH / SHP78CM5N / FD0405008219. PASS. The water-heater label reopened an **old** draft (brand "RATING PLATE - ELECTRIC"), so the new reader was not exercised on it. |
| Routing for "Which manuals are on file?", "Which version…current?", "Find the Carrier warranty…", "Attach the furnace manual…" | Routes as intended, but the answers don't do what SU-55/57/58 ask (see failures). |
| `DATA_POINT_READ` now owns "How many items are in the kitchen?" | **Regression:** RI-08 now routes to `DATA_POINT_READ`, and the answer check hides the result ("I'm not sure that answers your question"). Before, it listed the 3 kitchen items. |

### Results — rooms and inventory

| ID | Result | What happened |
|---|---|---|
| RI-01 | PASS | 6 rooms (Basement, Home Office, Kitchen, Laundry, Master Bedroom, Nursery). |
| RI-02 | PASS | Kitchen: Oven Range, Dishwasher, Refrigerator (before the label-scan item was added). |
| RI-03 | PARTIAL | Grouped by room, but whole-home systems are under **"No room assigned"**, not "Whole home" (RI-18 already says "Whole home"). |
| RI-04 | PASS | Refrigerator → Kitchen (via `DATA_POINT_READ`). |
| RI-05 | PASS | Basement furnace record; 5 missing details; nothing inferred. |
| RI-06 | PASS | 11 records missing details. |
| RI-07 | PASS | "6 appliances have no serial number recorded." |
| RI-08 | **FAIL (regression)** | `DATA_POINT_READ` → "I'm not sure that answers your question… I haven't shown it." |
| RI-09 | PASS | Capture pre-filled Dishwasher / Appliance / Kitchen; nothing saved. |
| RI-10 | not re-run | Passed in the earlier re-run; nothing in 3b38bcc9/8b8089ed touches it. |
| RI-11 | BLOCKED | Needs a viewer account. |
| RI-12 | PASS | Asks for the corrected date and shows the current 2019-07-01 (better than pre-filling it as the new value). |
| RI-13 | PASS | "This home already has a room named Home Office." |
| RI-14 | PASS | Guest bedroom no longer exists (it is now Nursery); picker offers Master Bedroom / Nursery; nothing changed. |
| RI-15 | PASS | Picker: Master Bedroom / Nursery. |
| RI-16 | PASS | "No paint is recorded." |
| RI-17 | PASS | 1 item with incomplete coverage information in the Kitchen. |
| RI-18 | PASS | See above. |
| RI-19 | PASS | Refrigerator — Replace soon, break-even about 51 months. |
| RI-20 | PASS | Ashford kitchen: 3 items; 100 Test Lane kitchen: only its Refrigerator. |
| RI-21 / SU-13 / SU-36 | BLOCKED | Room scan with 10 photos: "Your photos were accepted, but AI analysis is temporarily unavailable." Session 63425dd5, 0 drafts. The AI provider is still failing (see Gemini). |
| RI-22 / SU-38 / SU-39 | BLOCKED | No drafts. |
| RI-23 | PASS | "There is no guest bedroom recorded"; Nursery: "Nothing is recorded in the Nursery yet." |
| RI-24 | **FAIL (regression)** | "Move my refrigerator to the basement." → `INVENTORY_ITEM_CORRECT` but the answer check replaces it with "Let's make sure I answer the right home question…" (twice). Earlier re-run proposed Basement. Owner decision on RI-24 is still open. |
| RI-25 | PASS | Cellar → Basement: Test wine cooler RI-10, Basement furnace. |
| RI-26 | PASS | Refrigerator record. |
| RI-27 | PASS | Dishwasher record, read only. |
| RI-28 | PASS | Capture pre-filled Washer / Appliance / Laundry. |
| RI-29 | PASS | Asks which furnace. |
| RI-30 | PASS | Picker: Master Bedroom / Nursery. |
| RI-31 | PASS | 4 whole-home items. |
| RI-32 | PASS | Home Office, Master Bedroom, Nursery tied at 0, all 6 rooms compared. |
| RI-33 | PASS | Asks for a dollar threshold. |
| RI-34 | PASS | After RI-26: "Choose the exact destination room… Nothing has changed." |
| SM-04 | PASS | 11 items. |
| UH-03 | PASS | 100 Test Lane: 1 room recorded. |
| UH-13 | PASS | Basement furnace serial not recorded. |
| UH-14 | PASS | 6 inventory items (category appliance). The "appliances" scope is now applied. |
| UH-15 | PASS | $2,500 from 2 items, 4 without a value. |
| UH-16 | PASS | No bill amount recorded, nothing to average. |
| FU-01 | PASS | Warranty filter applied to the prior inventory. |
| FU-02 | **FAIL** | After "What do you know about my refrigerator?", "What about its coverage?" → `GROUNDED_GUIDANCE` "What would you like to focus on?" (policy questions). Item context still lost; the 1.590 fix does not cover this case. |
| CD-07 / NG-01 | PASS | Item picker. |
| NG-08 | PASS | Asks AND vs OR. |
| NG-09 | PASS | 6 appliances (appliance scope now honoured). |
| CP-01 | PARTIAL | Composite answer; the toy-recall false positive (OKK Trading squishy toy → Basement furnace, "critical") is still shown. |

### Results — scanning, uploads and the 3b38bcc9 UI items

| ID / item | Result | What happened |
|---|---|---|
| "+" → **Scan an appliance label** | PASS | Menu item present; photo-first dialog; "read on our own server, not by an AI service". |
| Label draft **Room select** | PASS | Options: No room yet + all 6 rooms. Changing it shows "Save changes" and disables "Add to inventory" until saved; the confirmed item landed in Kitchen. |
| **Duplicate file reopens** | PASS (Add a file / label) · **FAIL (chat)** | Label and Add-a-file paths: "This file is already in your Home Records, so Cozy picked it up where you left off." Chat attachment "Save to Home Records" on a file already in Home Records: 409 `PROPERTY_RECORD_DUPLICATE_CONTENT`, panel says "This exact file already exists in Home Records." and stops — no reopen. That banner also stays in the panel after later uploads. |
| Chat **Save to Home Records → intake** | PASS | New file (room photo): sensitivity → "Save and continue" → promote 201 → the Add-a-file dialog opens at "What is this file?". |
| **Plain-word errors** | PASS with one contradiction | Mismatch: "The file's contents do not match its type. Re-save or re-export it and try again." HEIC: "Cozy cannot read HEIC photos yet. Share the photo as a JPEG…". `.txt`: "Choose a PDF, JPEG, PNG, HEIC or HEIF file." — lists HEIC as accepted right above the HEIC refusal. A "Retry" button is offered for the mismatch and .txt errors, where retrying cannot help. The intake path lists "PDF, JPEG, PNG, or WebP"; the chat path lists HEIC/HEIF. |
| SU-10 / SU-31 | PARTIAL | Water-heater label reopened an old draft: Brand "RATING PLATE - ELECTRIC" (92%), Model XE50T10H45U0 and Serial RH202408194521 correct, Barcode (UPC) "202408194521" (83%) is the serial's digits, not a UPC. |
| SU-11 / SU-22 | PASS | Dishwasher PNG read locally: BOSCH / SHP78CM5N / FD0405008219. Receipt → label switch drops the AI consent and says "It is not sent to an AI service." |
| SU-32 | PASS | Brand and room edits, then close: inventory unchanged; reopening shows the stored draft (unsaved edits dropped without a warning). |
| SU-33 | PASS (with defects) | Confirm → 201, "Item added to your inventory"; re-adding the file shows the added state, no second item. **Defects:** the item is named "SHP78CM5N" (the model number), and no duplicate or one-per-major-appliance warning appeared although Kitchen already had a Dishwasher — the label path skips the rule Ask's add-item flow enforces (RI-09). |
| SU-34 | not run as written | Needs an existing item with the same serial; the item created in SU-33 now provides one. |
| SU-01 / SU-03…06 / AT-01 / AT-10A / SU-19 / SU-24…30 | **BLOCKED — Gemini** | Consent and gating pass (SU-21: "Read this file" disabled until ticked; names Google Gemini; "Let Cozy decide" also requires consent). Reading the Carrier warranty PDF: `POST …/intake/:id/analyze` → 503 `AI_UPSTREAM_ERROR` "Failed to analyze document with AI service."; then `AI_CIRCUIT_OPEN` (retryAfterMs ≈ 30 s) on every later try, including one after the wait. UI shows only "Cozy can't read files right now. Your file is saved…". **Gemini reading still fails after the credits were added**; the real provider error is only in the API log. |
| SU-02 / SU-08 / SU-09 / SU-44 / SU-45 / AT-11 / AT-12 / AT-13 / AT-18 | **FAIL** | Chat attachment (furnace manual, state READY, same session). The library's wordings never reach the attachment reader: SU-08 → "Which HVAC system?" (HVAC decision) and drops the second question; SU-44 → "Which of these did you mean?" (timeline / home record); SU-45 → answer-check clarification. Cause (code): `classifyAttachedDocumentRequest` accepts only a few fixed sentence shapes and its document words omit "manual". The shapes it does accept fail too: "What does the attached PDF say about filter size?" and "Summarize the attached PDF." → `FAILED_TERMINAL` "Ask could not complete this request" with no reason code. The panel marks the file "Read". |
| SU-12 | PASS (content issue) | 11 documents on file, all under "Other" and "not yet verified". |
| SU-17 | PASS (copy gap) | Points to the + button: "Save a file to Home Records" and "Ask about a photo or PDF"; does not mention the new "Scan an appliance label". |
| SU-20 | BLOCKED | "Let Cozy decide" on an image requires AI consent (never silent), but classification needs Gemini. |
| SU-35 | PASS (warts) | 0 photos: Scan disabled. 1 photo: Scan disabled (button "Scan (1 photos)"). PDF: rejected with a clear message. 11 files: silently capped at 10, no message. >10 MB not run (no fixture). Kitchen tips mention "entertainment wall, seating area". |
| SU-37 | PARTIAL | Failure is honest, shows the session id, offers "Try these photos again" — but retry returns to the picker and a new Scan starts a new session and re-uploads; the accepted photos are not reused. |
| SU-55 | **FAIL** | "Attach the furnace manual to my furnace." → `CAPABILITY_DISCOVERY` "Tell me what outcome you want" — no furnace picker (2 furnace-like items exist). |
| SU-56 | PARTIAL | "Nothing in your home record answers this" + general filter guidance; does not say a furnace manual is saved but unread. |
| SU-57 | **FAIL** | "Which version of my furnace manual is current?" → the full 11-document list; no version answer. |
| SU-58 | PARTIAL | "Which manuals are on file?" → all 11 documents, no manual filter (all typed "Other"). "Find the Carrier warranty I added today." → "No warranties are recorded" — true for the warranty records (the PDF was never read), but it doesn't mention the saved, unread Carrier warranty file. |
| SU-14 / SU-15 / SU-16 | PASS (chat path) | See plain-word errors. Add-a-file path not re-run for these. |
| SU-07 / SU-23 / SU-54 | not run | Linking a document to the Basement furnace from item detail was not exercised. |
| SU-40…43, SU-18, AT-03, AT-06, EX-06, RI-11 | BLOCKED | Need a second home mid-intake, two tabs, a contributor/viewer account or a buyer profile. |
| AT-04, AT-05, AT-14, AT-15, SU-48, SU-49 | not run | No executable, oversized, encrypted, truncated or sensitive-content fixtures in `test-fixtures/ask-cozy/`. |
| AT-08 / AT-09 | not run | Drag-drop and paste not driven. |
| SU-46 / SU-47 / SU-50…53 / SU-59 / SU-60 | not run / blocked | Depend on the attachment reader (failing) or on expiry/accessibility passes not done here. |

### Failures to fix

1. **Gemini reading still fails** (`AI_UPSTREAM_ERROR`, then circuit open). Blocks every warranty/receipt/policy read and the room scan. Needs the API log line for the provider error (402 credits, key, model, or other).
2. **Chat attachment Q&A is unusable.** Library wordings never reach the reader ("manual" missing from its document words; whole-message fixed shapes only), and the shapes that do reach it end `FAILED_TERMINAL` with no reason.
3. **RI-08 regression** — `DATA_POINT_READ` count for a room is hidden by the answer check.
4. **RI-24 regression** — room move hidden by the answer check (owner decision on the intended behaviour still open).
5. **FU-02** — "What about its coverage?" still loses the item.
6. **Label confirm skips the one-per-major-appliance / duplicate rule** and names the item after its model number.
7. **Chat "Save to Home Records" on a duplicate** dead-ends instead of reopening the existing record.
8. **SU-55 / SU-57 / SU-58** — routing landed in 8b8089ed, but there is no furnace picker, no version answer and no manual filter.
9. **Stale label draft** keeps "RATING PLATE - ELECTRIC" and a serial-as-UPC; reopening a draft never re-reads with the fixed reader.
10. **Smaller:** RI-03 "No room assigned" vs "Whole home"; CP-01 toy recall; `.txt` error lists HEIC; Retry offered where it can't help; stale "already exists" banner; room scan silently drops photos past 10, says "1 photos", living-room tips in the Kitchen, retry re-uploads; SU-17 doesn't mention the label scan.

### Test records added on 94 Ashford Dr in this run

| Record | Detail |
|---|---|
| Inventory item `SHP78CM5N` | Bosch dishwasher (BOSCH / SHP78CM5N / FD0405008219), Kitchen — from the label-scan Room-select test. |
| Home Record `scan_appliance_label_dishwasher.png` | Source of the item above. |
| Home Record `scan_room_kitchen_items.png` | From the chat "Save to Home Records" handoff test; unread. |
| Room-scan session `63425dd5…` | Kitchen, FAILED, 0 drafts, 10 photos. |
| Chat attachment `manual_furnace_carrier_59mn7.pdf` | Session ff64f7b9; removed automatically after 24 h. |

The earlier test files (11 documents on file, mostly unread) are still there; none were deleted.

### Fixes after this re-run (FRD 1.599, code only — not yet re-run on prod)

Failures 2–10 above are addressed in FRD revision 1.599, except two:

- **SU-55** (furnace picker, then a confirmed link) needs a new Ask write command. It is not built.
- **Gemini file reading** (failure 1) needs the API log.

Notes on what 1.599 does:

- **Attachment Q&A:** the root cause was that the reader's answer was checked against GROUNDED_GUIDANCE's block list ("undeclared block type"). That check no longer applies to it. Its wordings now reach the reader, and two-part questions are searched as facets.
- **CP-01:** the matcher no longer produces this match, but the toy-recall match row already on prod stays until it is removed.
- **Stale label draft:** corrected the next time the draft is opened.
- **Room scan retry:** still creates a new session, because the photos are not kept server-side without object storage.

## Re-run on prod in Ask Cozy after the 1.599 + 1.600 deploy (2026-12-15, later)

Typed into the **Ask Cozy** workspace on 94 Ashford Dr (files attached through the composer's + menu). An earlier pass of the same prompts through the Ask API gave the same answers.

| ID / failure | Result | What happened |
|---|---|---|
| SU-55 (failure 8) | **FAIL** | "Attach the furnace manual to my furnace." → "Which HVAC decision should Ask abandon?" (`HVAC_DECISION_ABANDON`). Cause: the new command's rule matched, but the routing cascade only lets an uncertified rule start a write when its operation is in `PROVISIONAL_PROPOSAL_OPERATIONS`; `INVENTORY_ITEM_RECORD_LINK` was not, so the local classifier chose. Fixed locally (added to the set, cascade test added); not yet pushed or deployed. |
| RI-03 (failure 10) | PASS | Whole-home systems are under **Whole home · 4**. |
| RI-08 (failure 3) | PASS | "3 inventory items in Kitchen", answer type Calculated. |
| RI-24 (failure 4) | PASS | "I can't move an item between rooms. Nothing changed." with the correction offer. Owner decision on the intended behaviour still open. |
| FU-02 (failure 5) | PASS | After "What do you know about my refrigerator?", "What about its coverage?" reviews the Refrigerator's coverage. |
| CP-01 (failure 10) | PARTIAL | The toy-recall match on the Basement furnace still shows (the existing match row stays until removed); the warranty half is declined as "a live list or count". |
| SU-17 (failure 10) | PASS | Names all three + menu choices, including "Scan an appliance label". |
| SU-57 (failure 8) | **FAIL (new)** | "Which version of my furnace manual is current?" lists 2 documents "titled as a furnace manual", including `manual_refrigerator_lg_lrmvs3006s`. The match takes any one of the words. |
| SU-58 | PASS | Both documents on file are manuals and both are listed; "Find the Carrier warranty I added today." → no warranties recorded (true: no warranty file is on record now). |
| SU-56 | PARTIAL (unchanged) | Still "Nothing in your home record answers this"; does not say a furnace manual is saved but unread. |
| SU-08 / SU-45 / AT-12 / SU-44 (failure 2) | PASS | Chat attachment: SU-08 and SU-45 quote Page 1 (16 x 25 x 4, MERV 11) and Page 2 (fault codes) exactly, "From your documents"; AT-12 declines to summarize; a new conversation's "What did that manual say?" does not see the file. |
| Chat "Save to Home Records" on a duplicate (failure 7) | PASS | Saving the attached furnace manual reopened the existing record; still 2 documents on file. |
| Stale label draft (failure 9) | PASS | Water-heater draft reopened with Brand **RHEEM** (was "RATING PLATE - ELECTRIC"); the serial-as-UPC barcode is now empty. Minor: the empty field still shows "83% sure". |
| Label confirm duplicate rule and name (failure 6) | **FAIL** | "Add to inventory" on the water-heater draft added a second item, **"RHEEM XE50T10H45U0"**, category **Other**, beside the existing Water Heater (Plumbing). Name from the model, type not recognised, so the one-per-appliance rule did not apply. |
| Dishwasher label rescan | Not testable | Its file is in the Home Records trash (from the cleanup), so the scan says "The file was removed. It stays in the Home Records trash for 30 days" with only "Add another file" — a small dead end of its own. |
| `.txt` upload error (failure 10) | PARTIAL | No HEIC in the list and no Retry, but the message reads `File type "text/plain" is not allowed.` |
| Room scan items, Gemini (failure 1) | Not run | Room scan needs Gemini, still unconfirmed. |

### Test records added on 94 Ashford Dr in this re-run

| Record | Detail |
|---|---|
| Inventory item "RHEEM XE50T10H45U0" | From the failure-6 test (category Other, no room). |
| Chat attachment `manual_furnace_carrier_59mn7.pdf` | Two copies (one per test session); removed automatically after 24 h. |
| Unfinished Ask runs | "Attach the furnace manual to my furnace." (HVAC abandon question) shows as Unfinished on the Ask home. |

### Fixes after this re-run (FRD 1.601, not yet re-run on prod)

- **SU-55:** routing fixed in `37cce026` (typed request now starts the item and record picker). The picker also matched record titles wrongly: file names like `manual_furnace_carrier_59mn7` never matched "furnace", so both manuals would have been offered. Fixed.
- **SU-57:** the same file-name problem; the refrigerator manual is no longer listed as a furnace manual.
- **Failure 6:** the 1.599 fix covered only one-per-home appliances (dishwasher, refrigerator, …); a water heater was not one. Labels for water heaters, furnaces, boilers, heat pumps and air conditioners now name and file the item, and an existing item of the same kind that could be the same unit stops the add.
- The test item "RHEEM XE50T10H45U0" was deleted with the owner's OK (2026-12-15).

## Re-run on prod in Ask Cozy after the 1.601 deploy (2026-12-15, evening)

| ID / failure | Result | What happened |
|---|---|---|
| SU-55 | PASS, then a receipt bug | "Attach the furnace manual to my furnace." → "Which item, and which manual?" with Basement furnace and HVAC Furnace, nothing pre-chosen; the record step offered only `manual_furnace_carrier_59mn7`; the review card (Item, Home Record, Attached as manual, consent box) gated **Attach manual**. After confirming: "Saved — Your change was saved, but its details could not be shown here." The file-name title tripped the answer check's internal-code rule (`INTERNAL_PRESENTATION_TOKEN`), so the receipt was replaced. |
| SU-55 follow-up | **FAIL** | "What do you know about my basement furnace?" still says "0 documents": Ask's inventory answer counted only legacy documents, never linked Home Records (the desktop screens count both). |
| SU-57 | **FAIL (new form)** | Now one document matches, and its heading "Version 1 of “manual_furnace_carrier_59mn7” is current" was blocked by the same internal-code rule: "I couldn't verify this answer". |
| Failure 6 (water-heater label) | PASS | A fresh scan of the same label (re-encoded so it is a new file) → **Add to inventory** → "“Water Heater” is already in your inventory and may be this same water heater, so nothing was added. Add these details to “Water Heater” instead." Gap vs SU-34: no button to open that item. Draft rejected afterwards. |

### Test records added in this re-run

| Record | Detail |
|---|---|
| Home Record link | `manual_furnace_carrier_59mn7` linked to **Basement furnace** as its manual (SU-55 confirm). |
| Home Record `scan_appliance_label_water_heater_rerun.jpg` | Re-encoded copy of the water-heater label, from the failure-6 test; its draft was rejected. |

### Fixes after this re-run (FRD 1.602, not yet pushed)

- SU-55 receipt and SU-57 heading show file-name titles with spaces in Ask's own copy, so the internal-code rule no longer blocks them.
- Ask's inventory answer counts Home Records linked to an item in "N documents" and in the "Documents" missing detail.
