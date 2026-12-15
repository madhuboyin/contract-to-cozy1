# Ask Cozy Scanning & Document Upload Test Fixtures

Synthetic, non-sensitive test files for manual and browser-automated testing of Ask Cozy scanning (receipts, appliance labels, room items) and document uploads (warranties, receipts, manuals) across supported and rejected formats.

> **Safety rule:** Every name, policy number, serial number, invoice total, and phone number in these fixtures is 100% synthetic. Never replace these with real personal, tax, or financial documents.

## Accepted format matrix (verified against code)

| Upload path | Accepted MIME types | Max size | Source |
|---|---|---|---|
| **Add a file** (`AskIntakeDialog` / `ComposerIntakeButton`) | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` | 10 MB | `apps/backend/src/services/ask/askIntake.contract.ts` |
| **Chat attachment** (`ComposerAttachButton`) | `application/pdf`, `image/jpeg`, `image/png`, `image/heic`, `image/heif` (HEIC/HEIF rejected with guidance when conversion is unavailable) | 10 MB | `apps/backend/src/services/ask/attachments/attachmentPolicy.ts` |
| **Room scan** (Rooms hub / inventory drafts) | `image/jpeg`, `image/png`, `image/webp` | 10 MB | `RI-21` / `RI-22` |

## Fixture catalog

| File | Category | Format | Intended upload path(s) | Prompt IDs |
|---|---|---|---|---|
| `warranty_hvac_carrier_2025.pdf` | Warranty | PDF (text-layer) | Add a file (`WARRANTY`), Chat attachment, Item document link | `SU-01`, `SU-02`, `SU-12` |
| `warranty_refrigerator_lg_2025.jpg` | Warranty | JPEG | Add a file (`WARRANTY`), Chat attachment | `SU-03` |
| `receipt_hvac_tuneup_2026.pdf` | Receipt | PDF (text-layer) | Add a file (`RECEIPT`), Chat attachment | `SU-04`, `AT-01` |
| `receipt_dishwasher_purchase_2026.jpg` | Receipt | JPEG | Add a file (`RECEIPT`), Chat attachment | `SU-05` |
| `receipt_plumbing_repair_2026.png` | Receipt | PNG | Add a file (`RECEIPT`), Chat attachment | `SU-06` |
| `manual_furnace_carrier_59mn7.pdf` | Manual | PDF (2-page text-layer) | Add a file (keep without reading) + link to furnace; Chat attachment Q&A | `SU-07`, `SU-08` |
| `manual_refrigerator_lg_lrmvs3006s.pdf` | Manual | PDF (2-page text-layer) | Chat attachment Q&A + promote to Home Records | `SU-09` |
| `scan_appliance_label_water_heater.jpg` | Appliance label scan | JPEG | Add a file (`APPLIANCE_LABEL` — local OCR) | `SU-10`, `AT-02` |
| `scan_appliance_label_dishwasher.png` | Appliance label scan | PNG | Add a file (`APPLIANCE_LABEL` — local OCR) | `SU-11` |
| `scan_room_kitchen_items.png` | Room item scan | PNG | Room scan (`Kitchen`) / inventory draft review | `SU-13`, `RI-21`, `RI-22` |
| `mismatch_fake_pdf_actually_png.pdf` | Negative (byte mismatch) | PNG bytes as `.pdf` | Add a file & Chat attachment (`TYPE_MISMATCH`) | `SU-14`, `AT-06` |
| `unsupported_format_notes.txt` | Negative (unsupported) | Plain text `.txt` | Add a file & Chat attachment (`TYPE_NOT_ALLOWED`) | `SU-15`, `AT-04` |
| `unsupported_heic_sample.heic` | Negative (HEIC) | HEIC header bytes | Chat attachment (`HEIC_CONVERSION_UNAVAILABLE`) | `SU-16`, `AT-07` |
