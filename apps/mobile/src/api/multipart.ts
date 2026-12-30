/**
 * A form with a file, sent as the bytes of a multipart/form-data body. Expo puts its own `fetch` in place of React Native's, and that one
 * refuses a file given to FormData as { uri, name, type } before anything is sent. Both send a file's name percent-encoded, which the server
 * would keep as the name.
 */
export class UploadForm {
  readonly _parts: Array<[string, string | FormFile]> = [];
  append(name: string, value: string | FormFile) { this._parts.push([name, value]); }
}
export interface FormFile { uri: string; name: string; type: string; bytes(): Promise<Uint8Array> }

/** RFC 5987, which the server reads back as the exact name. */
const encodedName = (name: string) => encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export async function multipart(form: UploadForm): Promise<{ body: Uint8Array<ArrayBuffer>; contentType: string }> {
  const boundary = '----CozyForm' + Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  const text = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, value] of form._parts) {
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"`;
    if (typeof value === 'string') parts.push(text.encode(`${head}\r\n\r\n${value}`));
    else parts.push(text.encode(`${head}; filename*=UTF-8''${encodedName(value.name)}\r\nContent-Type: ${value.type}\r\n\r\n`), await value.bytes());
    parts.push(text.encode('\r\n'));
  }
  parts.push(text.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { body.set(part, at); at += part.length; }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}
