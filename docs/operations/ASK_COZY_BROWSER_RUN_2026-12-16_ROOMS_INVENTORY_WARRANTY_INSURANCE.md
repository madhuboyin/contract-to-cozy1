# Ask Cozy browser run — rooms, inventory, warranties, insurance (prod, 94 Ashford Dr)

All 46 prompts typed into one Ask Cozy conversation (owner request). Every write review was cancelled; nothing was changed.
FRD 1.607 (c4969648) is live: room-first meta, "No warranty linked" fact, "Not recorded yet:" body, room-delete refusal.

## Defects (wrong answer or broken flow)
| # | Prompt | Result |
|---|---|---|
| D1 | How old is my refrigerator? | "installed Jan 1, 2016, about 10 years old" — inventory list says Purchased Jan 1, 2018 (purchase date is canonical) |
| D2 | Delete the test wine cooler | "That item is no longer available" — item still exists. "Delete Test wine cooler RI-10 from my inventory" → "I need one more detail" with no picker |
| D3 | Cancel on a room DELETE review | receipt says "Room not renamed" |
| D4 | Which rooms have no items? | returns the 4 items with no room ("4 matching appliances") instead of empty rooms |
| D5 | Show my warranties from Acme | provider filter ignored, both warranties shown |
| D6 | Show items near end of life / Which appliances will need replacing soon? | "nothing answers" / "can't match replacing soon" although an end-of-life op exists (it appears as a disambiguation option elsewhere) |
| D7 | Where is my water heater? | disambiguation between replacement cost / reserve ops |
| D8 | What's in the Home Office? | disambiguation: city events vs inspection findings |
| D9 | Show my HVAC equipment | refused |
| D10 | Do I have a manual for my furnace? | "nothing answers" — Basement furnace has 1 linked document |
| D11 | When does my homeowners policy expire? | refused on "homeowners" |
| D12 | Which policies expire soon? | disambiguation: warranties vs Property Briefs |
| D13 | Does my policy cover flood? / Is my home underinsured? | disambiguation to warranties / hazard / habits |
| D14 | Update my State Farm premium to $2,100 | "nothing answers" (no typed policy edit for premium) |
| D15 | My dishwasher broke, is it covered? | disambiguation: replacement price vs warranties |
| D16 | What is the total value of my inventory? | "nothing answers" + general-guidance disclaimer |
| D17 | Scan an appliance label (typed) | disambiguation; should point to + → "Scan an appliance label" |
| D18 | Scan my kitchen to add items | tells user to use "Save a file to Home Records" — stale since the + menu has "Scan an appliance label" |

## Enrichment (answer correct but thin)
**Rooms**
- What rooms do I have? — add item count per room and flag empty rooms; add "Add a room".
- How many items are in my kitchen? — count only; list the 3 items (names, link to each).
- Delete Basement refusal — add per-item "Move to another room" / "Delete item" actions instead of plain text.
- Room delete review (empty room) — drop "Dependent coverage analysis is marked for refresh" (nothing to refresh) and "shared-home record" jargon.
- Add a room called Garage — form opens blank; prefill name "Garage" and type Garage. Stray "Ask one at a time" link above single-request forms.
- Move wine cooler to Laundry — "Use the governed correction flow" jargon, no button; offer "Correct the recorded room" directly (RI-24 ruling still open).

**Inventory**
- Item detail (basement furnace) — "Unknown fields remain unknown and are not inferred by a model" reads as engineering copy; replace with "Add these to get warranty and age answers." Show installed date / age if known.
- When did I buy my dishwasher? — lead with the fact ("You bought it Jan 1, 2018, about 9 years ago") before the card.
- Missing serial numbers — lists all 11 items but no row says "Serial number not recorded"; say "None of your 11 items has a serial number recorded" and show the fact in meta. Category labels raw ("Category: SAFETY", "roof exterior").
- Appliances without warranties — Washer Dryer is past expected life (Jan 2025) but row doesn't say so; "Verified record" badge on rows with most fields missing is misleading; freshness "as of 9/24/2026" while records changed 12/14.
- Counts disagree: "appliances without warranties" = 6, coverage gap review = 5 items / 4 gaps.

**Warranties**
- Is my furnace under warranty? — says none, but an active Acme Home Warranty plan exists; should say "No furnace-specific warranty; your Acme home warranty plan (active to Dec 31, 2027) may cover it — coverage details aren't recorded" with "Add coverage details".
- What does my home warranty cover? — returns full list; focus on Acme plan and say coverage text isn't recorded, offer upload/add details.
- Which warranties expire this year? — add the next expiry (Owens Corning, Jan 31, 2027, 46 days).
- "Editing available" row label is noise.
- Record a warranty for my dishwasher — preselect coverage type Appliance.
- How do I file a claim on my home warranty? — opens an insurance claim draft, prefills the question as "What happened", says "draft canonical claim" and "insurer"; a warranty claim needs the provider's contact/claim steps.

**Insurance**
- What is my deductible? — add "Add deductible" action.
- How much do I pay for insurance? — add monthly equivalent (~$154/mo) and renewal date.
- Am I covered for water damage? — answers with item-level gap audit; should start from the State Farm policy (coverage text not recorded) then the item gaps.
- Add an auto insurance policy from Geico — form not prefilled with Geico; auto policy is outside home record, should say so.

## Passed
Delete Basement (refused, names items); Delete Home Office review; Rename Nursery review; Add a microwave (prefilled); Record warranty for dishwasher (titled for item); Delete Acme warranty review; Owens Corning expiry edit (prefilled, CHANGED); What warranties do I have; roof warranty expiry; policy list; premium; Delete State Farm review.

## Re-run on prod after the 1.608 deploy (same day, one conversation)
Nothing was saved or deleted: every review and form was cancelled.

**Fixed on prod:** D1, D2, D3, D5, D6 (replacing soon), D7, D8, D9, D10, D11, D12, D13, D14, D15, D16, D17, D18, and the enrichment items for rooms list, kitchen count, Garage form (prefilled name and type, no "Ask one at a time"), move ("Update recorded room to Laundry" opens a prefilled review), item detail copy, when-bought lead, furnace/dishwasher home-plan mention, next expiry, warranty claim steps, coverage type preselected, monthly premium, water damage from the policy, auto policy refused.

**Still failing, fixed in 1.609:**
| Prompt | Prod result | Cause |
|---|---|---|
| What is my deductible? | "This saved response can't be displayed" | "Add the deductible" answer action used MUTATE_RECORD (answer actions allow START_WORKFLOW only) |
| Delete the Basement room | "This saved response can't be displayed" | room refusal's "Move to another room" row action used START_WORKFLOW (row actions allow MUTATE_RECORD only) |
| Delete Basement | "I couldn't find an item called Basement" | partial-name item delete did not check room names |
| Which rooms have no items? (D4) | items with no room | semantic item query planned a question about rooms |
| Show items near end of life (D6) | "could not find items…" | lifecycle words were searched as item names first |
| Which appliances do not have warranties? | "could not find an item with a warranty linked" | "do not have" read as "have" (pre-existing) |
| Cancel a warranty / policy delete | "Warranty not changed" / "Coverage not changed" | cancel copy only covered rooms and items |
| Copy | "Acme Home Warranty home warranty plan"; "not their coverage terms" for one policy | |
