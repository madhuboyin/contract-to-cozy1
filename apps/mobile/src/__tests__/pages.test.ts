import { dragged, fileOfPages, WHOLE, type PageDeps } from '../media/pages';
import { buildPdf, jpegInfo, looksLikeScript } from '../media/pdf';

const jpeg = (width: number, height: number, fill: number[] = [], channels = 3) => Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, channels, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...fill, 0xff, 0xd9]);
const words = (b: Uint8Array) => Array.from(b, c => String.fromCharCode(c)).join('');
const script = [0x2f, 0x4a, 0x53];
const shots = [{ uri: 'a', width: 300, height: 400 }, { uri: 'b', width: 400, height: 300 }];
const day = new Date(2026, 11, 30);

interface Fake extends PageDeps { files: Map<string, Uint8Array>; saved: Uint8Array | null }
const deps = (encoded: (uri: string, side: number, quality: number) => Uint8Array): Fake => {
  const files = new Map<string, Uint8Array>();
  let n = 0;
  return {
    files, saved: null,
    edit: jest.fn(), sizeOf: async () => 1,
    async toJpeg(uri: string, side: number, quality: number) { const out = `copy-${n++}`; files.set(out, encoded(uri, side, quality)); return out; },
    async bytesOf(uri: string) { return files.get(uri)!; },
    async remove(uri: string) { files.delete(uri); },
    async keep(name: string, bytes: Uint8Array) { this.saved = bytes; return 'kept/' + name; },
  };
};

test('a photo’s size is read from the photo itself', () => {
  expect(jpegInfo(jpeg(300, 400))).toEqual({ width: 300, height: 400, channels: 3 });
  expect(jpegInfo(jpeg(300, 400, [], 1))).toMatchObject({ channels: 1 });
  expect(jpegInfo(jpeg(300, 400, [], 4))).toBeNull();
  expect(jpegInfo(Uint8Array.of(1, 2, 3))).toBeNull();
});

test('every object is where the PDF’s own index says it is, and each page keeps its shape', () => {
  const pdf = words(buildPdf([jpeg(300, 400), jpeg(400, 300)]));
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf).toContain('/Count 2');
  expect(pdf).toContain('/MediaBox [0 0 594.00 792.00]');
  expect(pdf).toContain('/MediaBox [0 0 792.00 594.00]');
  const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
  expect(pdf.slice(xref, xref + 4)).toBe('xref');
  const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map(m => Number(m[1]));
  expect(offsets).toHaveLength(8);
  offsets.forEach((at, i) => expect(pdf.slice(at).startsWith(`${i + 1} 0 obj`)).toBe(true));
});

test('one photo stays a photo; several become one PDF and their working copies go', async () => {
  const d = deps(() => jpeg(300, 400));
  expect(await fileOfPages([shots[0]], 'label.heic', d, day)).toEqual({ uri: 'a', mimeType: 'image/jpeg', name: 'label.heic', size: null });
  const file = await fileOfPages(shots, null, d, day);
  expect(file).toEqual({ uri: 'kept/Scan 2026-12-30.pdf', mimeType: 'application/pdf', name: 'Scan 2026-12-30.pdf', size: d.saved!.length });
  expect(d.files.size).toBe(0);
});

test('a page whose bytes the server would take for a script is encoded again', async () => {
  let tries = 0;
  const d = deps(() => jpeg(300, 400, tries++ === 0 ? script : []));
  await fileOfPages(shots, null, d, day);
  expect(tries).toBe(3);
  expect(looksLikeScript(d.saved!)).toBe(false);
  await expect(fileOfPages(shots, null, deps(() => jpeg(300, 400, script)), day)).rejects.toMatchObject({ name: 'UploadRejected' });
});

test('pages are made smaller until they fit, or it says to take some out', async () => {
  const filler = Array(1000).fill(1);
  const big = new Uint8Array(6 * 1024 * 1024);
  big.set(jpeg(300, 400));
  const d = deps((_, side) => (side > 1800 ? big : jpeg(300, 400, filler)));
  expect((await fileOfPages(shots, null, d, day)).size).toBeLessThan(10_000);
  await expect(fileOfPages(shots, null, deps(() => big), day)).rejects.toMatchObject({ reason: 'TOO_LARGE' });
});

test('the crop frame stays inside the photo and never closes up', () => {
  expect(dragged(WHOLE, -1, -1, 0.2, 0.1)).toEqual({ left: 0.2, top: 0.1, right: 1, bottom: 1 });
  expect(dragged(WHOLE, 1, 1, 0.5, 0.5)).toEqual(WHOLE);
  const narrow = dragged(WHOLE, -1, 0, 5, 5);
  expect(narrow.right - narrow.left).toBeCloseTo(0.12);
  expect(narrow.top).toBe(0);
  const moved = dragged({ left: 0.2, top: 0.2, right: 0.6, bottom: 0.6 }, 0, 0, 0.9, -0.9);
  expect(moved.left).toBeCloseTo(0.6); expect(moved.right).toBeCloseTo(1); expect(moved.top).toBeCloseTo(0); expect(moved.bottom).toBeCloseTo(0.4);
});
