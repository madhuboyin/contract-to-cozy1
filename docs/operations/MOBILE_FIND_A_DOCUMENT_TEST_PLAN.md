# Find a document | Mobile regression test plan

Version 1.0 · Contract to Cozy · Explore → Find a document · Reference build source ff228ff7

**Objective** — Can a homeowner save a file with the intended audience, find it again, read it, and understand exactly what changed? Test the installed mobile app on iPhone and Android. Exercise the conversational answer, file picker, saved records and related prompts. A passing upload alone does not establish successful extraction.

## How to run

1. Record build, backend revision if known, device, OS, language, text size, theme, role, home alias, network, tester and date. Use fictional files on a designated test home. Capture starting counts by type, status and pending extraction. Use a second home and separate authorized member account for isolation checks.
2. **Quick regression** — Run E01–E04, U01–U04, X01, X03, Q01, Q06, F01–F03, V01–V03, R01–R03 and A01. Run the full matrix after changes to search, intake, document storage, AI processing, permissions or rendering.
3. Start empty when possible. Otherwise run E04 on an empty home and use count deltas elsewhere. For the repeatable three-record baseline, save Oakbridge as a PDF, the six images together as a scan and Pinecrest as an individual photo. Choose Only owners for each. Record the actual filenames. Reuse existing fixtures when present. Test classification separately using individual files.
4. Run each row independently unless it names a previous step. **Search** means Explore's search field. **Ask** means enter the text in the composer. **Tap** means use the actual control. **Chip** and **Row** mean tap on an existing answer or selected document. The prompt column shows the underlying message where known. Typing it alone can omit essential context. For suggested prompts, swipe through the entire carousel and record which are offered. If absent, test the typed equivalent separately.
5. **Core** checks cover expected behavior. **UX** rows describe desired improvements and known usability gaps. **Probe** rows explore alternate wording, optional capabilities or device-specific outcomes. Record actual behavior separately from product commitments. Priority 1 covers blocked tasks, misleading state and privacy. Priority 2 covers significant friction. Priority 3 covers polish.
6. Mark each case Pass, Fail, Blocked, N/A or Not run. For a failure, record exact input, expected and actual result, screenshot/video, timestamp, reproduction rate and defect link. Redact personal data. A skipped case is never a pass. Record storage, classification, extraction and confirmed writes separately.
7. Use only synthetic files for AI testing. Review the processing disclosure. Do not confirm invented expenses, inspection findings or policies on a shared home. Use disposable records for write tests. Cancel where authorization is missing and mark the write portion blocked. Never permanently delete files or put a real record on legal hold.

## Sample library and expected values

Unzip FindDocumentsQA.zip. Copy the folder to Files or Drive and import the six images into Photos. Verify the teal SAMPLE ONLY banner before selecting. Photos may rename or transcode files. Record the resulting filename, MIME type where visible and page count. Keep the originals for repeat runs.

| File | Content to verify |
|---|---|
| QA-Oakbridge.pdf | Two pages, 12 Dec 2026. Loose kitchen cabinet door, chipped hallway paint, torn bedroom window screen on page two. |
| QA-Pinecrest.jpg | Pinecrest Hardware, HVAC filter, USD 27.50, 5 Sep 2026. |
| QA-Cedarwell.png | Cedarwell dishwasher DW-842, parts only, 1 Jan 2026 to 31 Dec 2028. |
| QA-Birchbay.webp | Birchbay Insurance, QA-8407, dwelling limit USD 250,000, 1 Jan through 31 Dec 2026. |
| QA-Harborlight.heic | Harborlight dryer HX-054, serial CTC-QA-9912. |
| QA-Aspen.heif | Aspen refrigerator AR-311, serial CTC-QA-9923. |
| QA-Mapleton.gif | Static Mapleton invoice, dryer service USD 84.25, paid 3 Aug 2026. |

**Additional setup for edge cases** — Use copies with long, accented and duplicate names, a rotated image, a blurry photo, a password-protected PDF, a zero-byte file, a damaged PDF, a DOCX, and valid PDFs of 10,485,760 and 10,485,761 bytes. These are test recipes outside the seven-file pack. For scale tests use an existing synthetic library with 9, 10 and over 100 records in one type. For conditional filters prepare known statuses, dates, an archive, a recoverable trash item and a document with two versions. Mark unavailable prerequisites Blocked.

**Format expectations** — Ask intake accepts PDF, JPEG, PNG and WebP at the service boundary. Mobile normally prepares a single photo as JPEG and multiple pages as a PDF. HEIC, HEIF and static GIF exercise photo conversion. Test actual device decoding separately from server acceptance. The reference build allows 10 saved pages, 5 chat attachment pages and one appliance-label image. The upload cap is 10 MiB after processing. Record any deliberate changes in later builds.

## Scenario matrix

Each row has a stable ID. In the workbook filter by area, priority or intent. Re-run failed cases with the same home state and file. The last column maps to the original iPhone review.

| ID | Priority | Intent | Route | Prompt or action | Expected observation | Finding |
|---|---|---|---|---|---|---|
| E01 | P1 | UX | Search | Find a document | Exact shortcut ranks first. Appliances and paint cannot displace it. | FD-01 |
| E02 | P1 | UX | Search | documents | Relevant saved-document shortcut appears first. | FD-01 |
| E03 | P1 | Core | Tap | Explore → Find a document | Sends “Show my documents” for the selected home once. Check loading and return navigation. | FD-01 |
| E04 | P1 | Core | Tap | Empty home → Add your first document | Clear empty state, audience, storage and optional reading explained. Upload sheet opens. | FD-05 |
| E05 | P2 | UX | Search | document / files / PDF / upload / receipt / warranty / policy / manual / inspection report | Try each separately. Relevant actions appear. Clear search restores the shortcut. | FD-01 |
| E06 | P2 | UX | Tap | Empty library → Ask next | Prioritize first upload. Avoid an empty review loop. Check every horizontally hidden suggestion. | FD-18 |
| E07 | P2 | Core | Tap | Back to Explore → reopen shortcut | Same home, usable scroll position, fresh count and no duplicate submission. |  |
| U01 | P1 | Core | Tap | Add your first document → Who can see this file → Only owners → PDF → QA-Oakbridge.pdf | Show 10 MB guidance, selected audience, progress and saved filename. No automatic AI read. | FD-03 |
| U02 | P1 | Core | Tap | Keep without reading → Show it in my documents | One new file. No derived record or read request. Open it and verify page two. | FD-03 |
| U03 | P1 | UX | Tap | Populated library → Add document | A visible permanent upload action remains available. Record any detour via +. | FD-05 |
| U04 | P1 | Core | Tap | + → Add a file to my home records → Photos → Pinecrest → Save this photo | Correct home and audience. Preview matches receipt. One saved image, no expense until confirmed. | FD-05 |
| U05 | P2 | Core | Tap | + → Ask about a file → attach a sample → cancel | Temporary attachment purpose is clear. Cancel leaves document count unchanged. | FD-05 |
| U06 | P2 | UX | Tap | Browse Files → try all six image samples separately | Record disabled selections. Desired flow accepts supported images without a Photos detour. | FD-06 |
| U07 | P2 | Core | Tap | Camera → allow → photograph printed QA page → retake | Correct preview and orientation. No unintended upload. Use a physical phone for camera tests. |  |
| U08 | P2 | Core | Tap | Deny camera access, cancel picker, retry with Photos and limited access | Useful recovery and Settings guidance. No unrelated photo access, blank sheet or lost context. |  |
| U09 | P2 | Core | Tap | Photos → Mapleton, Harborlight, Cedarwell, Birchbay, Aspen, Pinecrest in that order | All six previews readable in selection order. No unrelated photos selected. | FD-07 |
| U10 | P2 | Core | Tap | Page 2 → Turn → Undo. Page 3 → Crop → Cancel. Test crop, replace, remove and add on a copy | Only selected page changes. Restore original order before saving. No clipping or missing text. |  |
| U11 | P1 | Core | Tap | Save 6 pages → Keep without reading | One PDF stored. Reopen, confirm 6 of 6 and Pinecrest last. No unrelated expenses created. | FD-07 |
| U12 | P2 | UX | Tap | Select six independent documents | Offer separate files or one PDF, show resulting count and permit reordering before saving. | FD-07 |
| U13 | P2 | Core | Tap | Save each image individually in separate runs | Repeat for JPEG, PNG, WebP, HEIC, HEIF and GIF. Verify preview, saved result and reopening per source. Log device conversions. |  |
| U14 | P1 | UX | Tap | Only owners → save → Add another file | Check audience before second selection. Keep choice within batch or explicitly call out reset before upload. | FD-11 |
| U15 | P2 | UX | Tap | Save two scans on the same day | Titles distinguish scans. User can edit titles. Search returns the intended one. | FD-09 |
| U16 | P2 | Core | Tap | How storage and security work → Where this came from | Copy explains retention, access and processing accurately. Provenance matches selected file. |  |
| X01 | P1 | Core | Tap | Oakbridge → An inspection report → General → Dec 12, 2026 → acknowledge → Read this file | Three proposed findings including page two. No report created before confirmation. | FD-02 |
| X02 | P2 | UX | Tap | Inspection type → change type → select date → reopen picker | No large blank gap. Date stays visible and selected. Required fields and disabled action explained. | FD-08 |
| X03 | P1 | Core | Tap | Pinecrest → A receipt or invoice → acknowledge → Read this file | Compare merchant, item, date and 27.50. Distinguish classification from successful extraction. | FD-02 |
| X04 | P2 | Core | Tap | Cedarwell → A warranty → Read this file | Verify provider, coverage, model and dates against sample. Flag invented terms. |  |
| X05 | P2 | Core | Tap | Birchbay → An insurance policy → Read this file | Verify carrier, number, limit and dates. No policy written before review. |  |
| X06 | P2 | Core | Tap | Harborlight and Aspen individually → An appliance or product label | Check local reading disclosure, exact serial/model and appropriate inventory proposal for each. |  |
| X07 | P2 | Core | Tap | Mapleton → A receipt or invoice | Validate paid status, date and 84.25. No duplicate expense. |  |
| X08 | P2 | Core | Tap | Let Cozy decide → use one clear file, then one ambiguous scan | Correct suggestion or clarification. Do not silently combine unrelated records. User can correct type. |  |
| X09 | P1 | Core | Tap | Select AI-read type → leave acknowledgment off → switch type → toggle consent | AI read requires acknowledgment. Save-only remains available. Disclosure matches processing route. | FD-12 |
| X10 | P2 | UX | Tap | Inspection upload → single photograph | Offer a one-page PDF or explain conversion before saving. Compare with two-photo PDF. | FD-13 |
| X11 | P2 | Core | Tap | Inspection → Choose one already saved → select eligible Oakbridge PDF | Reuse one original. Verify unavailable PDFs excluded and older eligible files discoverable. |  |
| X12 | P1 | Core | Tap | Review proposed details → edit → reject one → leave one undecided → cancel | No unconfirmed changes. Verify corrected values persist through review and the original remains accessible. |  |
| X13 | P1 | Core | Tap | Disposable home only → accept selected candidates → confirm once → reopen | Exactly one intended write per accepted item. Source link correct. Rejected and undecided items absent. |  |
| X14 | P2 | Core | Tap | Read blurry or blank sample | Explain low confidence or no results. Offer retry or manual entry. Never fabricate values. |  |
| Q01 | P1 | Core | Ask | Show my documents | Current accessible files only. Compare totals with starting count and successful saves. |  |
| Q02 | P2 | Core | Ask | Show my home documents | Same current library and correct home. |  |
| Q03 | P2 | Core | Ask | Show my home records | Verify document destination and distinguish broader home overview. |  |
| Q04 | P2 | Core | Ask | List my documents by type | Correct groups, readable dates and matching counts. | FD-14 |
| Q05 | P2 | Core | Ask | How many documents have I uploaded? | Count matches defined scope. Explain shared-home versus personal scope. |  |
| Q06 | P1 | Core | Ask | Show documents named Oakbridge | Find QA-Oakbridge. Verify the exact file opens. No unexplained warning on success. | FD-19 |
| Q07 | P2 | Core | Ask | Show files called QA-Oakbridge.pdf | Match filename including extension. Compare with title search. |  |
| Q08 | P2 | Core | Ask | Show documents named ZZZ-QA-NO-MATCH | No false matches. Explain scope and provide a way to clear or broaden search. |  |
| Q09 | P2 | Core | Ask | Which invoices, permits, and contracts have I uploaded? | Return only available evidence. Do not invent missing types. |  |
| Q10 | P2 | Core | Ask | Show the documents I've uploaded | Check accessible list and wording against Q01. |  |
| Q11 | P2 | Probe | Ask | Find my Pinecrest Hardware receipt | Record whether visible metadata or extracted content was searched. Avoid unsupported claims. |  |
| Q12 | P2 | Probe | Ask | Do I have a manual for my furnace? | Use an existing synthetic manual or expect a useful no-match answer. |  |
| Q13 | P2 | Probe | Ask | Show the previous version of my furnace manual | Use a versioned manual. Distinguish current and previous files or explain absence. |  |
| Q14 | P2 | UX | Tap | Search the document list with 1, 3, 9 and 10 records | Search stays discoverable at each size. Note the reference threshold of 10. | FD-10 |
| Q15 | P2 | Core | Tap | Search this list → unique term outside first 100 → Search all | Explain partial results. Full lookup returns the older match, no unauthorized records. |  |
| Q16 | P2 | Core | Tap | Search accented, mixed-case, hyphenated and duplicate filenames | Verify normalization and disambiguation by date, preview or filename. | FD-09 |
| F01 | P1 | Core | Chip | Only show verified documents | Verified rows only. If none, show a helpful empty state with a clear reset. | FD-16 |
| F02 | P1 | Core | Chip | Only show unverified documents | Recover unverified records. Preserve active type and display accurate counts. | FD-15 |
| F03 | P1 | Core | Chip | Now show all documents with no filters | Clear filters restores all current results, no duplicate controls. | FD-16 |
| F04 | P2 | Core | Chip | Only show documents pending verification | Prepare pending record. Only pending rows. Hide irrelevant chips. |  |
| F05 | P2 | Core | Chip | Only show rejected documents | Only rejected rows. Status text remains clear without color. |  |
| F06 | P2 | Core | Chip | Only show Receipts | Use type picker. With one receipt among three, show one matching receipt. Repeat for every available type. | FD-16 |
| F07 | P2 | Core | Chip | Only show Invoices | Apply following Unverified. Verify intersection and selected states. |  |
| F08 | P2 | Core | Chip | Now show all documents | Clear status only. Retain type. |  |
| F09 | P2 | Core | Chip | Now show all document types | Clear type only. Retain status. |  |
| F10 | P2 | Core | Chip | Only show documents that need review | Compare eligible documents against the recorded review state. | FD-15 |
| F11 | P2 | Core | Chip | Only show documents that are expired or expiring | Use expired, soon-expiring and distant dates. Check boundary and timezone. |  |
| F12 | P2 | Core | Chip | Only show archived documents | Archived records only. No current or trashed rows. |  |
| F13 | P1 | Core | Chip | Only show documents in the trash | Authorized recoverable records only. Distinguish trash and archive. |  |
| F14 | P2 | Core | Chip | Now show current documents | Return to current lifecycle. Check filter state, count and selected home. |  |
| F15 | P2 | UX | Tap | Receipts → Verified → no matches → Clear filters | Show filtered versus total count, one reset action and no empty group heading. | FD-16 |
| V01 | P1 | Core | Row | Open QA-Oakbridge → Open the file | Two-page PDF renders. Scroll, zoom, close and reopen. Metadata and content match. |  |
| V02 | P1 | Core | Row | Open Pinecrest → Open the file | Image is legible. Return to same list. No unexpected external app. |  |
| V03 | P1 | Core | Row | Open merged scan → Share or save → cancel | Check page counter and last page. Share sheet opens only on request. Send nothing. |  |
| V04 | P2 | UX | Row | Inspect title, type, added date, filename, size, visibility and thumbnail | Distinguish similar files and see who can open each one. | FD-14 |
| V05 | P2 | UX | Row | Show more options for this home record. | Check rename, category, linking, permissions and administrative action hierarchy. | FD-17 |
| V06 | P2 | Core | Row | Record whether I have verified this home record. | Try Not verified, Verification pending, Verified by you and Rejected. Edit notes and cancel. No write on cancel. | FD-15 |
| V07 | P2 | Core | Row | Set the period this home record is in effect. | Try reversed dates, valid dates, edit and cancel. Show inline errors and preserve valid input. |  |
| V08 | P2 | Core | Row | Archive this home record. | Cancel first. On disposable copy confirm and check Archived versus Current. Do not assume trash restore unarchives. |  |
| V09 | P1 | Core | Row | Move this home record to the trash. | Disposable copy only. Verify retention warning, cancel, then confirm if authorized. Check current list and trash. |  |
| V10 | P1 | Core | Row | Restore this home record from the trash. | Restore V09 copy. Verify same file, audience, status and no duplicate. |  |
| V11 | P2 | Core | Row | Set the retention or legal hold for this home record. | Review explanatory copy and cancel. No hold applied. |  |
| V12 | P2 | Core | Row | Back to my documents | Return from management without losing home context. Check filters and scroll position. |  |
| V13 | P1 | Core | Row | Open checking, quarantined, removed or unavailable fixture | Show correct status and retry only where appropriate. Never display unavailable contents. |  |
| V14 | P2 | Core | Row | Open legacy document, expired preview link and unsupported preview type | Correct record route, fresh link or understandable fallback. No automatic external handoff. |  |
| S01 | P1 | Core | Ask | Show document-derived records awaiting review | Tap Review extracted records. Compare empty and pending states. Exclude already reviewed candidates. | FD-18 |
| S02 | P1 | Core | Ask | How complete is my home record? | Check first answer and retry. Compare percentage with Browse. No repeated refresh failure cards. | FD-04 |
| S03 | P1 | Core | Ask | Browse my home record | Open Documents. Count matches authorized library. Distinguish verification and extraction review. | FD-15 |
| S04 | P2 | Core | Ask | Show my recorded warranties | Tap Review recorded warranties. Only confirmed warranties appear. |  |
| S05 | P2 | Core | Ask | Show my home inventory | Tap Review home inventory. No unconfirmed label creates an item. |  |
| S06 | P2 | Core | Ask | Show my inspection findings | Tap Review inspection findings. Only accepted findings on confirmed reports appear. |  |
| S07 | P2 | Core | Ask | Show document facts waiting for review | Check pending details and source. No automatic acceptance. |  |
| S08 | P2 | Core | Ask | What extracted home records need confirmation? | Same pending set. Clear distinction from document verification. |  |
| S09 | P2 | Core | Ask | Review pending document promotions | Review candidates without writing. Verify Review remaining extracted records after decisions. |  |
| S10 | P2 | Core | Tap | Review home documents / Show it in my documents | Test each path. Return to correct library. Newly saved file is easy to identify. |  |
| S11 | P2 | Probe | Ask | Upload a new document | Check intake route or useful guidance. Should not approve pending facts. |  |
| R01 | P1 | Core | Tap | Interrupt a synthetic upload → reconnect → Check again → Try again | Show pending versus failed state. One stored original, no duplicate after retry. | FD-02 |
| R02 | P1 | Core | Tap | Interrupt reading after save → Check again → Try again | Saved file remains accessible. Retry reconciles one operation and preserves type and date. | FD-02 |
| R03 | P1 | Core | Tap | Uncertain read → Keep without reading → Show it in my documents | No contradictory success and failure, stale retry buttons or overlay obscuring the list. Do not claim unread if outcome unknown. | FD-03 |
| R04 | P1 | Core | Tap | Background during save or read → reopen → resume | Recover correct file and home. Dismiss warning, navigate away and return. No stale alert or duplicate. |  |
| R05 | P2 | Core | Tap | Choose valid PDFs exactly at the cap and one byte over | Accept at cap. Reject larger file with clear units, resize guidance and replacement option. |  |
| R06 | P2 | Core | Tap | Choose empty, corrupt, encrypted PDF and DOCX separately | Record picker behavior. No crash, false success or unreadable silent failure. Distinguish storage from extraction. |  |
| R07 | P2 | Core | Tap | Select 1, 10 and 11 photos. Repeat with 5 and 6 for chat | Enforce visible limits. Preserve selected pages. Check compression, progress and readable output. |  |
| R08 | P2 | Core | Tap | Upload the same file twice intentionally and double-tap Save on retry | Distinguish deliberate duplicates from accidental retries. Record duplicate handling. |  |
| R09 | P2 | Core | Tap | Cancel file picker, cancel crop, dismiss sheet before save and after save | No phantom files before save. After save, clearly explain what remains. |  |
| R10 | P2 | Core | Tap | Start offline, reconnect, retry, then test slow network | Clear loading and offline feedback. No indefinite spinner, lost progress or duplicate record. |  |
| R11 | P2 | Core | Tap | Simulate insufficient local storage or canceled cloud download when available | Explain failure and recovery. No misleading completion. |  |
| A01 | P1 | Core | Tap | Owner uploads Only owners → open as non-owner | Check list, count, search, suggestions, preview and shared history. No restricted content or metadata exposed. | FD-11 |
| A02 | P1 | Core | Tap | Upload household-visible fixture → check authorized member and viewer | Correct read scope. Restricted users cannot change permissions or records. |  |
| A03 | P1 | Core | Tap | Switch homes during upload, lookup and preview → switch back | No wrong-home upload, cached preview, stale counts or cross-home access. |  |
| A04 | P1 | Core | Tap | Sign out and open as another test account | No prior private thumbnails, pending actions, active links or visible filenames. |  |
| A05 | P1 | Core | Tap | Open owner-only file → review derived data disclosure | Explain who sees confirmed facts. Verify permissions separately from document sensitivity. | FD-11 |
| A06 | P2 | UX | Tap | Repeat entry, picker, list, error and review in light and dark mode | Readable contrast, clear hierarchy, visible progress and consistent button labels. |  |
| A07 | P2 | UX | Tap | Largest text, small screen, keyboard open and long filenames | No clipping, hidden primary action or oversized gap. Focus stays above keyboard. | FD-08 |
| A08 | P2 | UX | Tap | VoiceOver or TalkBack through selection, editing, filters, error and close | Meaningful labels, announced selection and errors, usable focus order and return focus. |  |
| A09 | P2 | UX | Tap | Rotate where supported, dismiss and reopen viewer, return to list | Preserve page, filter and scroll position where possible. No hidden footer. |  |
| A10 | P3 | UX | Tap | Compare successful, empty, caution and failed states | Warning icons appear only for actionable concerns. Keep document status separate. | FD-19 |

## Known regressions to reproduce first

The original iPhone run found that exact Explore search missed its shortcut, the completeness answer failed twice, and reading both Oakbridge and Pinecrest returned an uncertain result. Keep without reading then coexisted with retry controls. The original PDF still opened. These are historical observations. Re-test before assigning current status.

## Close the run

- Cross-check file counts, file contents and derived records against the baseline. Record filenames and IDs of anything left behind. Remove only authorized disposable fixtures through reversible actions. Keep the reusable originals separate. Restore test permissions and network settings.
- Summarize results by priority and device. List unresolved issues, untested paths and reproduction links. Log each visual issue with the smallest affected screen, font scale and theme. Separate device behavior from source-level expectations.
- Suggested defect entry — case ID, build, home alias, role, file, steps, expected, actual, screenshot, impact, frequency, workaround, owner, retest result.
- The companion workbook is a blank run log. Duplicate it per run. Use the repeated-runs sheet for extra formats, roles, devices and retries.

## Implementation references

- [Explore shortcuts](../../apps/mobile/src/ask/exploreIdeas.ts) and [document list](../../apps/mobile/src/ask/blocks/Blocks.tsx)
- [Intake screen](../../apps/mobile/src/intake/IntakeSheet.tsx), [upload preparation](../../apps/mobile/src/media/prepareUpload.ts) and [page handling](../../apps/mobile/src/media/pages.ts)
- [Document prompts and filters](../../apps/backend/src/services/ask/handlers/documents.handler.ts), [record commands](../../apps/backend/src/services/ask/support/homeRecordStateCommand.ts) and [intake contract](../../apps/backend/src/services/ask/askIntake.contract.ts)
- [Ask product requirements](../product/ASK_COZY_INLINE_WORKSPACE_FRD.md)
