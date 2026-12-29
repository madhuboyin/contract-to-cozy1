import { MAX_UPLOAD_BYTES, prepareUpload, type MediaDeps } from '../media/prepareUpload';

function deps(sizes: number[]): MediaDeps & { removed: string[]; calls: Array<[number, number]> } {
  const removed: string[] = [];
  const calls: Array<[number, number]> = [];
  let i = 0;
  return {
    removed, calls,
    toJpeg: async (_uri, side, quality) => { calls.push([side, quality]); return 'tmp' + i; },
    sizeOf: async uri => (uri.startsWith('tmp') ? sizes[i++] : 123),
    remove: async uri => { removed.push(uri); },
  };
}

test('HEIC is always re-encoded as JPEG', async () => {
  const out = await prepareUpload({ uri: 'f', mimeType: 'image/heic', name: 'IMG_1.HEIC', size: 5_000_000 }, deps([4_000_000]));
  expect(out).toMatchObject({ mimeType: 'image/jpeg', name: 'IMG_1.jpg', temporary: true });
});

test('oversized output is retried smaller and intermediate files removed', async () => {
  const d = deps([MAX_UPLOAD_BYTES + 1, MAX_UPLOAD_BYTES + 1, 2_000_000]);
  const out = await prepareUpload({ uri: 'f', mimeType: 'image/png', name: 'x.png', size: null }, d);
  expect(out.size).toBe(2_000_000);
  expect(d.calls.map(c => c[0])).toEqual([2560, 2048, 1600]);
  // The two that were too large, then the picker's own copy of the original.
  expect(d.removed).toEqual(['tmp0', 'tmp1', expect.any(String)]);
  expect(d.removed).not.toContain(out.uri);
});

test('PDFs keep their bytes; oversized PDFs and other types are refused', async () => {
  expect(await prepareUpload({ uri: 'doc', mimeType: 'application/pdf', name: 'a.pdf', size: 100 }, deps([]))).toMatchObject({ uri: 'doc', mimeType: 'application/pdf', temporary: true });
  await expect(prepareUpload({ uri: 'doc', mimeType: 'application/pdf', name: 'a.pdf', size: MAX_UPLOAD_BYTES + 1 }, deps([]))).rejects.toMatchObject({ reason: 'TOO_LARGE' });
  await expect(prepareUpload({ uri: 'z', mimeType: 'application/zip', name: 'a.zip', size: 1 }, deps([]))).rejects.toMatchObject({ reason: 'TYPE' });
});

test('a photo that never fits is refused', async () => {
  const big = MAX_UPLOAD_BYTES + 1;
  await expect(prepareUpload({ uri: 'f', mimeType: 'image/jpeg', name: 'x.jpg', size: null }, deps([big, big, big, big]))).rejects.toMatchObject({ reason: 'TOO_LARGE' });
});
