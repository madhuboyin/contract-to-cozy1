jest.mock('../media/nativeMedia', () => ({ nativeMedia: { bytesOf: jest.fn(async () => Uint8Array.from([0xff, 0xd8, 0x0d, 0x0a, 0x00, 0x2d, 0x2d])) } }));
import { createHttp } from '../api/http';
import { UploadForm } from '../api/multipart';
import { appendFile } from '../media/formFile';

/* eslint-disable @typescript-eslint/no-require-imports */
const { nativeMedia } = require('../media/nativeMedia');
/* eslint-enable @typescript-eslint/no-require-imports */

const file = { uri: 'file:///cache/s.pdf', mimeType: 'application/pdf' as const, name: 'Reçu d\'été (1) "a".pdf', size: 7, temporary: true };
const access = { accessToken: async () => 'token', refreshAfterRejection: async () => null };
const formOf = () => {
  const form = new UploadForm();
  form.append('title', 'Été');
  appendFile(form, file);
  return form;
};

test('an upload goes out as bytes: the fields, the exact file and its exact name', async () => {
  const sent: RequestInit[] = [];
  const http = createHttp('https://api', access, async (_url, init) => { sent.push(init!); return { ok: true, status: 201, json: async () => ({ success: true, data: { id: 'a' } }) } as Response; });
  expect((await http.request('/up', { method: 'POST', form: formOf() })).data).toEqual({ id: 'a' });
  const type = (sent[0].headers as Record<string, string>)['Content-Type'];
  const boundary = /^multipart\/form-data; boundary=(\S+)$/.exec(type)![1];
  expect(sent[0].body).toBeInstanceOf(Uint8Array);
  const parts = Array.from(sent[0].body as Uint8Array, b => String.fromCharCode(b)).join('').split('--' + boundary);
  expect(parts).toHaveLength(4);
  expect(new TextDecoder().decode(Uint8Array.from(parts[1], c => c.charCodeAt(0)))).toBe('\r\nContent-Disposition: form-data; name="title"\r\n\r\nÉté\r\n');
  expect(parts[2]).toBe(`\r\nContent-Disposition: form-data; name="file"; filename*=UTF-8''Re%C3%A7u%20d%27%C3%A9t%C3%A9%20%281%29%20%22a%22.pdf\r\nContent-Type: application/pdf\r\n\r\n\xff\xd8\r\n\x00--\r\n`);
  expect(parts[3]).toBe('--\r\n');
});

test('a file that can no longer be read is said to be so, and nothing is sent', async () => {
  const send = jest.fn();
  nativeMedia.bytesOf.mockRejectedValueOnce(new Error('gone'));
  await expect(createHttp('https://api', access, send).request('/up', { method: 'POST', form: formOf() })).rejects.toMatchObject({ code: 'FILE_UNREADABLE', isNetwork: false });
  expect(send).not.toHaveBeenCalled();
});
