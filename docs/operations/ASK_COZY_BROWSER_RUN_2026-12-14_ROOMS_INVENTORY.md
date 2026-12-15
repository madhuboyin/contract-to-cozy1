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
