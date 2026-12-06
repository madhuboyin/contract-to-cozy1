// Local, bounded scanned-PDF OCR for Ask attachments. It uses the repository's
// existing pdf-to-img and Tesseract dependencies, performs no network/model
// call, and returns recognized text as OCR provenance—not exact source text.
import type { PdfPage, PdfText } from './pdfText';

export const OCR_MAX_PAGES = 5;
export const OCR_MAX_CHARS_PER_PAGE = 20_000;
export const OCR_MAX_TOTAL_CHARS = 80_000;

type OcrWorker = {
  setParameters(parameters: Record<string, string>): Promise<unknown>;
  recognize(image: Buffer): Promise<{ data?: { text?: string; confidence?: number } }>;
  terminate(): Promise<unknown>;
};
type PdfImageDocument = { length: number; getPage(pageNumber: number): Promise<Buffer>; destroy(): Promise<void> };

const importEsmModule = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<{
  pdf(input: Buffer, options: { scale: number }): Promise<PdfImageDocument>;
}>;

const clean = (text: string): string => text.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const aborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) { const error = new Error('OCR cancelled'); error.name = 'AskExecutionCancelledError'; throw error; }
};

async function createWorker(): Promise<OcrWorker> {
  const tesseract = await import('tesseract.js');
  const language = require('@tesseract.js-data/eng') as { code: string; gzip: boolean; langPath: string };
  const worker = await tesseract.createWorker(language.code, 1, { langPath: language.langPath, gzip: language.gzip, cacheMethod: 'none' }) as OcrWorker;
  await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', user_defined_dpi: '300' });
  return worker;
}

export async function extractScannedPdfPages(buffer: Buffer, signal?: AbortSignal): Promise<PdfText> {
  aborted(signal);
  const { pdf } = await importEsmModule('pdf-to-img');
  const document = await pdf(buffer, { scale: 2.5 });
  let worker: OcrWorker | null = null;
  try {
    const pageLimit = Math.min(document.length, OCR_MAX_PAGES);
    const pages: PdfPage[] = [];
    let total = 0;
    worker = await createWorker();
    for (let page = 1; page <= pageLimit && total < OCR_MAX_TOTAL_CHARS; page += 1) {
      aborted(signal);
      const result = await worker.recognize(await document.getPage(page));
      aborted(signal);
      let text = clean(String(result.data?.text ?? '')).slice(0, OCR_MAX_CHARS_PER_PAGE);
      text = text.slice(0, Math.max(0, OCR_MAX_TOTAL_CHARS - total));
      total += text.length;
      if (text) pages.push({ page, text });
    }
    return { pages, pageCount: document.length, truncated: document.length > OCR_MAX_PAGES || total >= OCR_MAX_TOTAL_CHARS, sourceKind: 'OCR' };
  } finally {
    if (worker) await worker.terminate();
    await document.destroy();
  }
}

/**
 * Local, bounded OCR for an uploaded image (JPEG/PNG) used by BICC-D04 upload-time
 * sensitive-document screening. Makes no network or model call and returns empty
 * string when the image has no recognizable text (e.g. a home maintenance photo).
 */
export async function extractImageOcrText(buffer: Buffer, signal?: AbortSignal): Promise<string> {
  aborted(signal);
  let worker: OcrWorker | null = null;
  try {
    worker = await createWorker();
    aborted(signal);
    const result = await worker.recognize(buffer);
    aborted(signal);
    return clean(String(result.data?.text ?? '')).slice(0, OCR_MAX_CHARS_PER_PAGE);
  } finally {
    if (worker) await worker.terminate();
  }
}
