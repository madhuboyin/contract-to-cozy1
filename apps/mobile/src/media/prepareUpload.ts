/** Ask intake and chat attachments both cap uploads at 10 MB (ASK_INTAKE_MAX_BYTES). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface PickedFile {
  uri: string;
  mimeType: string | null;
  name: string | null;
  size: number | null;
}

export interface PreparedUpload {
  uri: string;
  mimeType: 'image/jpeg' | 'application/pdf';
  name: string;
  size: number;
  /** The URI is this app's own copy (a converted photo, or the picker's copy of a PDF), deleted after the upload. */
  temporary: boolean;
}

export class UploadRejected extends Error {
  constructor(message: string, public readonly reason: 'TYPE' | 'TOO_LARGE' | 'UNREADABLE') {
    super(message);
    this.name = 'UploadRejected';
  }
}

export interface MediaDeps {
  /** Re-encode an image as JPEG, scaled so its longer side is at most maxSide. Returns the new file URI. */
  toJpeg(uri: string, maxSide: number, quality: number): Promise<string>;
  sizeOf(uri: string): Promise<number | null>;
  remove(uri: string): Promise<void>;
}

// Each attempt shrinks the longest side and quality until the JPEG fits.
const ATTEMPTS: Array<[maxSide: number, quality: number]> = [[2560, 0.85], [2048, 0.75], [1600, 0.65], [1280, 0.5]];

const baseName = (name: string | null) => (name ?? 'photo').replace(/\.[^.]+$/, '') || 'photo';

/**
 * Plan Phase 1 step 4. Every photo (including HEIC/HEIF and WEBP) is re-encoded as image/jpeg below
 * 10 MB before upload. PDFs keep their original bytes and type. Anything else is refused with a reason.
 */
export async function prepareUpload(file: PickedFile, deps: MediaDeps): Promise<PreparedUpload> {
  const mime = (file.mimeType ?? '').toLowerCase();
  const isPdf = mime === 'application/pdf' || (!mime && /\.pdf$/i.test(file.name ?? ''));
  if (isPdf) {
    const size = file.size ?? (await deps.sizeOf(file.uri));
    if (size === null) throw new UploadRejected('That file could not be read.', 'UNREADABLE');
    if (size > MAX_UPLOAD_BYTES) throw new UploadRejected('PDFs must be 10 MB or smaller.', 'TOO_LARGE');
    return { uri: file.uri, mimeType: 'application/pdf', name: file.name ?? 'document.pdf', size, temporary: true };
  }
  const isImage = mime.startsWith('image/') || (!mime && /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(file.name ?? ''));
  if (!isImage) throw new UploadRejected('Only photos and PDFs can be shared with Ask Cozy.', 'TYPE');

  for (const [maxSide, quality] of ATTEMPTS) {
    let out: string;
    try {
      out = await deps.toJpeg(file.uri, maxSide, quality);
    } catch {
      throw new UploadRejected('That photo could not be converted.', 'UNREADABLE');
    }
    const size = await deps.sizeOf(out);
    if (size !== null && size <= MAX_UPLOAD_BYTES) {
      await deps.remove(file.uri).catch(() => undefined);
      return { uri: out, mimeType: 'image/jpeg', name: baseName(file.name) + '.jpg', size, temporary: true };
    }
    await deps.remove(out).catch(() => undefined);
  }
  throw new UploadRejected('That photo is too large to share, even after compressing it.', 'TOO_LARGE');
}
