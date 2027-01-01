import { Linking, Platform, Share } from 'react-native';
import { ApiError } from '../api/errors';
import type { Endpoints, HomeRecordDetail, LegacyDocument } from '../api/endpoints';
import type { DecodedAnswer } from '../ask/decode';
import { WEB_URL } from '../config';
import { nativeMedia } from '../media/nativeMedia';
import { fileWords } from '../ask/rowText';
import type { IconName } from '../ui/Icon';

/**
 * Documents in Ask (web DocumentResultList, PropertyRecordAskDetail and the three download strips). A conversation
 * can name a document but cannot carry the file: the file is fetched with the person's own session when they choose
 * it, and the short-lived link is never kept. Nothing here changes a record.
 *
 * The web hands downloading and versions to its Home Records page; Ask on mobile never links to a desktop page, so
 * the app shows the file itself, or hands a kind it can't show to the phone's viewer.
 */

/** The GROUPED_LIST blocks whose rows are documents (DOCUMENT_LOOKUP and PROPERTY_SUMMARY), as on the web. */
export const DOCUMENT_LIST_BLOCK_IDS = new Set(['document-lookup-groups', 'property-documents']);

/** A row is a Home Record (read through the record route) or a transitional legacy document (the document route). */
export type DocumentRef = { kind: 'record' | 'legacy'; id: string; title: string };
export function documentRef(item: { id: string; title: string; entityType?: string | null }): DocumentRef | null {
  if (item.entityType === 'PROPERTY_RECORD') return { kind: 'record', id: item.id, title: item.title };
  if (item.entityType === 'DOCUMENT') return { kind: 'legacy', id: item.id, title: item.title };
  return null;
}

/**
 * How a saved document is described. Being saved is the normal state, so a file nobody has checked says nothing about it; `null` leaves a fact out.
 * The server's own words ("unverified") are for its records and the website.
 */
export function documentWords(text: string): string | null {
  const count = /^(\d+) /.exec(text)?.[1];
  if (/^(?:\d+ )?(?:unverified|not yet verified)$/i.test(text)) return null;
  if (/^(?:\d+ )?verified$/i.test(text)) return count ? `${count} checked by you` : 'Checked by you';
  if (/^(?:\d+ )?needs? review$/i.test(text)) return count ? `${count} with details to check` : 'Details to check';
  if (/^pending$/i.test(text)) return 'Still checking';
  return /^(?:\d+ )?rejected$/i.test(text) ? `${count ? `${count} ` : ''}${count ? 'not right' : 'Not right'} for this home` : text;
}
const FILTER_WORDS: Record<string, string> = { Unverified: 'Not checked', Verified: 'Checked by you', Pending: 'Still checking', Rejected: 'Not right', 'Needs review': 'Details to check' };
/** A filter says what it finds, so it is always named. */
export const documentFilterWords = (label: string) => FILTER_WORDS[label] ?? label;

const KIND_ICONS: Array<[RegExp, IconName]> = [
  [/^(?:receipts|invoices)$/i, 'receipt'], [/^(?:warranties|insurance|claims)/i, 'shield'], [/^photos$/i, 'photo'], [/^(?:quotes|estimates|tax)/i, 'money'],
  [/^inspection/i, 'search'], [/^manuals$/i, 'wrench'], [/^(?:deeds|surveys|closing|disclosures)/i, 'home'], [/^utilit/i, 'bolt'],
];
/** A picture for the kind of document it is, from the heading it is listed under. */
export const documentIcon = (kind: string | undefined): IconName => KIND_ICONS.find(([pattern]) => pattern.test(kind ?? ''))?.[1] ?? 'document';

export type DocumentDetail =
  | { kind: 'record'; record: HomeRecordDetail }
  | { kind: 'legacy'; document: LegacyDocument };

export type DetailOutcome =
  | { kind: 'loaded'; detail: DocumentDetail }
  /** Removed, or no longer visible to this person, since the answer was made. */
  | { kind: 'gone' }
  /** The home itself is no longer available to this person (sign-in, or property access). */
  | { kind: 'access-lost' }
  | { kind: 'failed' };

type DocumentApi = Pick<Endpoints['homeRecords'], 'get' | 'registerDownload'> & { legacy: Endpoints['documents']['legacy'] };

/**
 * The record-not-found 404 and the property access-denial 404 share a status: only the body's code tells them apart
 * (web errorCode).
 */
export async function loadDocument(api: DocumentApi, propertyId: string, ref: DocumentRef): Promise<DetailOutcome> {
  try {
    if (ref.kind === 'record') return { kind: 'loaded', detail: { kind: 'record', record: await api.get(propertyId, ref.id) } };
    return { kind: 'loaded', detail: { kind: 'legacy', document: await api.legacy(propertyId, ref.id) } };
  } catch (error) {
    if (!(error instanceof ApiError)) return { kind: 'failed' };
    const notFound = ref.kind === 'record' ? 'PROPERTY_RECORD_NOT_FOUND' : 'DOCUMENT_NOT_FOUND';
    if (error.status === 404 && error.code === notFound) return { kind: 'gone' };
    if (error.status === 401 || error.status === 404) return { kind: 'access-lost' };
    return { kind: 'failed' };
  }
}

/** The file this detail can open now, or why it cannot. */
export function fileOf(detail: DocumentDetail): { url: string; versionId: string | null } | { reason: string } {
  if (detail.kind === 'legacy') {
    return detail.document.fileSignedUrl ? { url: detail.document.fileSignedUrl, versionId: null } : { reason: 'The file is not available to open.' };
  }
  const version = detail.record.currentVersion;
  if (!version) return { reason: 'This record has no file yet.' };
  if (version.availability !== 'AVAILABLE' || !version.downloadUrl) {
    return { reason: version.availability === 'PENDING' ? 'The file is still being checked. Try again in a moment.' : 'The file is not available to open.' };
  }
  return { url: version.downloadUrl, versionId: version.id };
}

/** Opens a short-lived file link in the phone's viewer. True when the phone opened it. */
export async function openFile(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/** A private copy of a document, on the phone while it is being looked at. */
export interface Preview { uri: string; kind: 'pdf' | 'image'; title: string }

/** What the app can show itself. Android has no PDF viewer inside an app, so it uses the phone's. */
function previewKind(detail: DocumentDetail): { kind: Preview['kind']; name: string } | null {
  const [mime, name] = detail.kind === 'record'
    ? [detail.record.currentVersion?.mimeType, detail.record.currentVersion?.originalFileName] : [detail.document.mimeType, detail.document.name];
  if (mime === 'application/pdf') return Platform.OS === 'ios' ? { kind: 'pdf', name: 'document.pdf' } : null;
  const image = /^image\/(jpe?g|png|webp|heic|gif)$/.exec(mime ?? '');
  return image && name ? { kind: 'image', name: `photo.${image[1]}` } : null;
}

/** Whether the app can show this file itself. */
export const opensInApp = (detail: DocumentDetail) => previewKind(detail) !== null;

/** Shows a file in the app. `UNREACHED`: it could not be fetched, so the person chooses what happens next. A file the app can't show goes to the phone's viewer. */
export async function viewDocumentFile(api: DocumentApi, propertyId: string, detail: DocumentDetail): Promise<Preview | string | null | 'UNREACHED'> {
  const file = fileOf(detail);
  const shown = previewKind(detail);
  if (!('reason' in file) && shown) {
    const uri = await nativeMedia.fetch(file.url, shown.name).catch(() => null);
    if (uri) {
      if (detail.kind === 'record' && file.versionId) void api.registerDownload(propertyId, detail.record.id, file.versionId).catch(() => undefined);
      return { uri, kind: shown.kind, title: fileWords(detail.kind === 'record' ? detail.record.title : detail.document.name) };
    }
    return 'UNREACHED';
  }
  return openDocumentFile(api, propertyId, detail);
}

/** Hands the file to the phone's viewer; the record download is logged without waiting on it. */
export async function openDocumentFile(api: DocumentApi, propertyId: string, detail: DocumentDetail): Promise<string | null> {
  const file = fileOf(detail);
  if ('reason' in file) return file.reason;
  if (detail.kind === 'record' && file.versionId) void api.registerDownload(propertyId, detail.record.id, file.versionId).catch(() => undefined);
  return (await openFile(file.url)) ? null : 'The file could not be opened on this phone.';
}

// ---- Ready exports (web ExportDownloadStrip, MaterialExportDownloadStrip, PermitDisclosureDownloadStrip) ----

export type ExportKind = 'REPORT' | 'MATERIALS' | 'PERMIT';
export interface ReadyExport { kind: ExportKind; id: string; title: string }

const READY_SOURCES: Array<{ operationId: string; entityType: string; kind: ExportKind }> = [
  { operationId: 'HOME_RECORD_EXPORT_STATUS', entityType: 'HOME_REPORT_EXPORT', kind: 'REPORT' },
  { operationId: 'MATERIAL_SPECS_LIST', entityType: 'MATERIAL_SPEC_EXPORT', kind: 'MATERIALS' },
  { operationId: 'PERMIT_TRACKER_STATUS', entityType: 'PERMIT_DISCLOSURE_EXPORT', kind: 'PERMIT' },
];
const SHARE_RECEIPT_PREFIX = 'home-record-export-share-';

type AnswerLike = Pick<DecodedAnswer, 'blocks' | 'property'> & { raw: { operation?: { id?: string } | null } };
const operationOf = (answer: AnswerLike) => answer.raw.operation?.id ?? null;

/** The exports the answer lists as ready: read from its own rows, never guessed. */
export function readyExports(answer: AnswerLike): ReadyExport[] {
  const source = READY_SOURCES.find(s => s.operationId === operationOf(answer));
  if (!source) return [];
  const ready: ReadyExport[] = [];
  for (const block of answer.blocks) {
    if (block.type !== 'GROUPED_LIST') continue;
    for (const section of block.sections) {
      for (const item of section.items) {
        if (item.entityType === source.entityType && item.status === 'Ready') ready.push({ kind: source.kind, id: item.id, title: item.title });
      }
    }
  }
  return ready;
}

/** Home report exports with a working share link: those the status answer says are shared, and the one a share receipt just made. */
export function sharedExports(answer: AnswerLike): Array<{ id: string; title: string }> {
  const shared: Array<{ id: string; title: string }> = [];
  const op = operationOf(answer);
  for (const block of answer.blocks) {
    if (op === 'HOME_RECORD_EXPORT_STATUS' && block.type === 'GROUPED_LIST') {
      for (const section of block.sections) {
        for (const item of section.items) {
          if (item.entityType === 'HOME_REPORT_EXPORT' && item.meta.some(line => line.startsWith('Shared until'))) shared.push({ id: item.id, title: item.title });
        }
      }
    }
    if (op === 'HOME_RECORD_EXPORT_SHARE' && block.type === 'WORKFLOW_PROGRESS' && block.id.startsWith(SHARE_RECEIPT_PREFIX)) {
      shared.push({ id: block.id.slice(SHARE_RECEIPT_PREFIX.length), title: 'the export' });
    }
  }
  return shared;
}

type ExportApi = Pick<Endpoints['documents'], 'reportDownload' | 'reportExports' | 'materialDownload' | 'permitDownload'>;

const NOT_READY = 'The download is not ready. Ask again for the current state.';

/** Fetches a fresh link for a ready export and opens it. Returns a sentence when it could not. */
export async function openExport(api: ExportApi, propertyId: string, entry: ReadyExport): Promise<string | null> {
  let url: string | null;
  try {
    url = entry.kind === 'REPORT' ? await api.reportDownload(entry.id)
      : entry.kind === 'MATERIALS' ? await api.materialDownload(propertyId, entry.id)
        : await api.permitDownload(propertyId, entry.id);
  } catch (error) {
    return error instanceof ApiError && error.isNetwork ? 'No connection. Try again.' : NOT_READY;
  }
  if (!url) return NOT_READY;
  return (await openFile(url)) ? null : 'The file could not be opened on this phone.';
}

/** The share link, read fresh (it is a secret and is never stored in the answer), or why it cannot be shared. */
export async function shareLinkOf(api: ExportApi, propertyId: string, exportId: string, now = Date.now()): Promise<{ url: string } | { problem: string }> {
  let exports: Awaited<ReturnType<ExportApi['reportExports']>>;
  try {
    exports = await api.reportExports(propertyId);
  } catch (error) {
    return { problem: error instanceof ApiError && error.isNetwork ? 'No connection. Try again.' : 'The link could not be read. Ask again for the current state.' };
  }
  const found = exports.find(e => e.id === exportId);
  const active = found?.shareToken && !found.shareRevokedAt && (!found.shareExpiresAt || Date.parse(found.shareExpiresAt) > now);
  if (!found || !active) return { problem: 'That link is no longer active. Ask again for the current state.' };
  return { url: `${WEB_URL}/reports/share/${found.shareToken}` };
}

/** Hands the link to the phone's share sheet (which includes Copy). */
export async function shareLink(url: string): Promise<void> {
  await Share.share({ message: url, url });
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || Number.isNaN(bytes)) return 'Not recorded';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDay(value: string | null | undefined): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  // A day with no time is kept as midnight UTC: read anywhere west of there, it would be the day before.
  const dayOnly = date.getTime() % 86_400_000 === 0;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(dayOnly ? { timeZone: 'UTC' } : {}) });
}

export function fieldLabel(value: string | null | undefined): string {
  return value ? value.toLowerCase().replace(/_/g, ' ').replace(/^\w/, l => l.toUpperCase()) : 'Not recorded';
}
