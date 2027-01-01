// SU-55 (browser re-run 2026-12-15): "Attach the furnace manual to my furnace." links one Home Record to one inventory item. The words of the message only narrow the
// two lists the person chooses from; the item and the record are always chosen by the person (never by list order, title similarity or another home), and nothing is
// linked until they confirm. One grammar, shared by the router and the handler.
import { z } from 'zod';

export const INVENTORY_RECORD_LINK_OPERATION = 'INVENTORY_ITEM_RECORD_LINK' as const;
export const INVENTORY_RECORD_LINK_CAPTURE_KEY = 'INVENTORY_RECORD_LINK_INPUTS';
export const InventoryRecordLinkAnswerSchema = z.object({ itemId: z.string().min(1), recordId: z.string().min(1).optional() }).strict();
/** From a document's own row: the record is that one, so only the item is asked for. */
export const RECORD_LINK_LAUNCH_MESSAGE = 'Link this home record to an item in my home.';
export const RECORD_LINK_ACTION_ID = 'home-record-link-item';
export const recordLinkPurposeOf = (recordType: string): RecordLinkPurpose =>
  (recordType === 'MANUAL' || recordType === 'WARRANTY' ? recordType : recordType === 'RECEIPT' || recordType === 'INVOICE' ? 'RECEIPT' : 'ATTACHMENT');
export type InventoryRecordLinkAnswer = z.infer<typeof InventoryRecordLinkAnswerSchema>;

export type RecordLinkPurpose = 'MANUAL' | 'WARRANTY' | 'RECEIPT' | 'ATTACHMENT';
export interface RecordLinkRequest {
  /** The kind of record named ("manual"), and its describing words ("furnace", "carrier"), used only to narrow the record list. */
  recordWord: string;
  recordQualifiers: string[];
  /** The words naming the item ("furnace", "basement furnace"), used only to narrow the item list. */
  itemWords: string[];
  purpose: RecordLinkPurpose;
  /** Set when the person started from this record. */
  recordId?: string;
}

const RECORD_WORD = "owner'?s manual|manuals?|guides?|warrant(?:y|ies)|receipts?|invoices?|records?|documents?|files?|pdfs?|photos?|pictures?|paperwork";
// A verb that links, the record (optional determiner, up to three describing words, a record word), then "to/with/for/on" and the item.
const LINK_MESSAGE = new RegExp(`^\\s*(?:please\\s+)?(?:attach|link|connect|associate|file|add|put)\\s+(?:the|my|this|that|our|a)?\\s*((?:[a-z0-9&'-]+\\s+){0,3}?)(${RECORD_WORD})\\s+(?:to|with|for|on|under)\\s+(?:the|my|our|this|that)?\\s*([a-z0-9&' -]{2,60}?)\\s*[.!?]?\\s*$`, 'i');
const STOP = new Set(['the', 'my', 'our', 'this', 'that', 'a', 'an', 'new', 'old', 'saved', 'uploaded', 'item', 'inventory', 'appliance']);
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9&'-]+/).filter((word) => word.length > 1 && !STOP.has(word));

export function parseRecordLinkMessage(message: string): RecordLinkRequest | null {
  const match = LINK_MESSAGE.exec(message);
  if (!match) return null;
  const recordWord = match[2].toLowerCase().replace(/^owner'?s /, '');
  const itemWords = words(match[3]);
  // "Add a receipt to my home records" names a place to keep a file, not an item.
  if (!itemWords.length || /\b(?:home records?|records|documents|files|inventory|ask|cozy|home|house|property|account|conversation|chat)\s*$/i.test(match[3].trim())) return null;
  const purpose: RecordLinkPurpose = /manual|guide/.test(recordWord) ? 'MANUAL' : /warrant/.test(recordWord) ? 'WARRANTY' : /receipt|invoice/.test(recordWord) ? 'RECEIPT' : 'ATTACHMENT';
  return { recordWord: recordWord.replace(/(?:ies)$/, 'y').replace(/s$/, ''), recordQualifiers: words(match[1]), itemWords, purpose };
}

/** The rows whose text carries every word; when none does, the rows carrying any of them; when none of those either, every row (the person still chooses). */
export function narrowByWords<Row>(rows: readonly Row[], text: (row: Row) => string, wanted: readonly string[]): { rows: Row[]; narrowed: boolean } {
  if (!wanted.length) return { rows: [...rows], narrowed: false };
  // Home Record titles are often file names ("manual_furnace_carrier_59mn7"); "_" is a word character, so the words are split on _ - . first.
  const has = (row: Row, word: string) => new RegExp(`\\b${word.replace(/[^a-z0-9]/g, '')}`, 'i').test(text(row).replace(/[_.-]+/g, ' '));
  const all = rows.filter((row) => wanted.every((word) => has(row, word)));
  if (all.length) return { rows: all, narrowed: true };
  const some = rows.filter((row) => wanted.some((word) => has(row, word)));
  return some.length ? { rows: some, narrowed: true } : { rows: [...rows], narrowed: false };
}
