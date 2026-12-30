/** Several photographed pages as one PDF: each page is its JPEG, unchanged, on a Letter-sized sheet. */

const text = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));

/** Size and colour channels, read from the JPEG's own frame header. Null when it isn't a JPEG a PDF can hold. */
export function jpegInfo(b: Uint8Array): { width: number; height: number; channels: 1 | 3 } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const channels = b[i + 9];
      const [height, width] = [(b[i + 5] << 8) | b[i + 6], (b[i + 7] << 8) | b[i + 8]];
      return width && height && (channels === 1 || channels === 3) ? { width, height, channels } : null;
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}

/**
 * The server refuses any PDF with the bytes "/JS" in it, which mark a script. Compressed photo data contains them by
 * chance about once in 16 MB, so a page that does is encoded again instead of being refused as unsafe.
 */
export function looksLikeScript(b: Uint8Array): boolean {
  for (let i = b.indexOf(0x2f); i !== -1; i = b.indexOf(0x2f, i + 1)) if (b[i + 1] === 0x4a && b[i + 2] === 0x53) return true;
  return false;
}

export function buildPdf(pages: Uint8Array[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const put = (part: string | Uint8Array) => { const bytes = typeof part === 'string' ? text(part) : part; parts.push(bytes); length += bytes.length; };
  const object = (id: number, ...body: Array<string | Uint8Array>) => { offsets[id] = length; put(`${id} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };

  put('%PDF-1.4\n');
  put(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((jpeg, i) => {
    const info = jpegInfo(jpeg);
    if (!info) throw new Error('Not a JPEG');
    const [sheetW, sheetH] = info.width > info.height ? [792, 612] : [612, 792];
    const scale = Math.min(sheetW / info.width, sheetH / info.height);
    const [w, h] = [(info.width * scale).toFixed(2), (info.height * scale).toFixed(2)];
    const id = 3 + i * 3;
    const draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /${info.channels === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
  });
  const xref = length;
  const count = 3 + pages.length * 3;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
