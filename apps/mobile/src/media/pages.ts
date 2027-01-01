import { buildPdf, looksLikeScript } from './pdf';
import { MAX_UPLOAD_BYTES, UploadRejected, type MediaDeps, type PickedFile } from './prepareUpload';

export interface Shot { uri: string; width: number; height: number }
/** Fractions of the photo, from its top left corner. */
export interface Frame { left: number; top: number; right: number; bottom: number }
export const WHOLE: Frame = { left: 0, top: 0, right: 1, bottom: 1 };

export interface PageDeps extends MediaDeps {
  /** A new copy of a photo, upright, turned a quarter to the right or cut to a frame. The one it came from stays. */
  edit(uri: string, change: { turn?: boolean; crop?: Frame }): Promise<Shot>;
  bytesOf(uri: string): Promise<Uint8Array>;
  /** Writes a file of this app's own into its cache. */
  keep(name: string, bytes: Uint8Array): Promise<string>;
}

/** `read`: one photo, read for a form and let go. Every page is kept in Home Records. In a conversation the server reads the first five pages of a scan, so it takes no more. */
export const MAX_PAGES = { save: 10, share: 5, read: 1 } as const;

const SMALLEST = 0.12;
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** The frame after one of its sides or corners is dragged: `x` and `y` say which (-1 left or top, 1 right or bottom); neither moves all of it. */
export function dragged(f: Frame, x: number, y: number, dx: number, dy: number): Frame {
  if (!x && !y) {
    const [mx, my] = [clamp(dx, -f.left, 1 - f.right), clamp(dy, -f.top, 1 - f.bottom)];
    return { left: f.left + mx, right: f.right + mx, top: f.top + my, bottom: f.bottom + my };
  }
  return {
    left: x < 0 ? clamp(f.left + dx, 0, f.right - SMALLEST) : f.left,
    right: x > 0 ? clamp(f.right + dx, f.left + SMALLEST, 1) : f.right,
    top: y < 0 ? clamp(f.top + dy, 0, f.bottom - SMALLEST) : f.top,
    bottom: y > 0 ? clamp(f.bottom + dy, f.top + SMALLEST, 1) : f.bottom,
  };
}

// The longest side and quality of every page, smaller each time until the whole document fits.
const ATTEMPTS: Array<[maxSide: number, quality: number]> = [[2200, 0.8], [1800, 0.7], [1500, 0.6], [1200, 0.5]];
const ENCODINGS = 6;

async function encode(uri: string, maxSide: number, quality: number, deps: PageDeps): Promise<Uint8Array> {
  for (let n = 0; n < ENCODINGS; n += 1) {
    const copy = await deps.toJpeg(uri, maxSide, quality - n * 0.02);
    try {
      const bytes = await deps.bytesOf(copy);
      if (!looksLikeScript(bytes)) return bytes;
    } finally {
      await deps.remove(copy).catch(() => undefined);
    }
  }
  throw new Error('No usable encoding');
}

const dayOf = (today: Date) => [today.getFullYear(), today.getMonth() + 1, today.getDate()].map(n => String(n).padStart(2, '0')).join('-');

/** Each photo as a file of its own. One the camera took has no name, so it gets the day and its place. */
export const filesOfPages = (pages: Array<Shot & { name: string | null }>, today: Date): PickedFile[] =>
  pages.map((p, i) => ({ uri: p.uri, mimeType: 'image/jpeg', name: p.name ?? `Photo ${dayOf(today)} ${i + 1}.jpg`, size: null }));

/** One photo stays a photo, unless it has to be a PDF; several become one PDF, in order. The pages' own files are left for the caller to remove. */
export async function fileOfPages(pages: Shot[], name: string | null, deps: PageDeps, today: Date, asPdf = false): Promise<PickedFile> {
  if (pages.length === 1 && !asPdf) return { uri: pages[0].uri, mimeType: 'image/jpeg', name, size: null };
  for (const [maxSide, quality] of ATTEMPTS) {
    let pdf: Uint8Array;
    try {
      const jpegs: Uint8Array[] = [];
      for (const page of pages) jpegs.push(await encode(page.uri, maxSide, quality, deps));
      pdf = buildPdf(jpegs);
    } catch {
      throw new UploadRejected('We couldn’t put these pages together. Try again, or take one out.', 'UNREADABLE');
    }
    if (pdf.length > MAX_UPLOAD_BYTES) continue;
    const title = `Scan ${dayOf(today)}.pdf`;
    try {
      return { uri: await deps.keep(title, pdf), mimeType: 'application/pdf', name: title, size: pdf.length };
    } catch {
      throw new UploadRejected('There isn’t enough room on your phone to put these pages together.', 'UNREADABLE');
    }
  }
  throw new UploadRejected('These pages are too large to send together. Take some out.', 'TOO_LARGE');
}
