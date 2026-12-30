import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { PageDeps } from './pages';

/** Where scanned pages are put together. */
const PAGES = 'ScannedPages';
/** Where a document is kept while it is being looked at. */
const PREVIEWS = 'Previews';
/** Where the pickers and the converter put their copies, inside this app's cache. */
const TEMPORARY = ['ImagePicker', 'ImageManipulator', 'DocumentPicker', PAGES, PREVIEWS];
/** Enough for the smallest print; the full size of the largest cameras would run an older phone out of memory. */
const WORKING_SIDE = 4096;

export const nativeMedia: PageDeps & { sweep(): void; fetch(url: string, name: string): Promise<string> } = {
  sweep() {
    for (const name of TEMPORARY) {
      try {
        const folder = new Directory(Paths.cache, name);
        if (folder.exists) folder.delete();
      } catch { /* The OS clears the cache eventually. */ }
    }
  },
  async toJpeg(uri, maxSide, quality) {
    const context = ImageManipulator.manipulate(uri);
    const probe = await context.renderAsync();
    const { width, height } = probe;
    if (Math.max(width, height) > maxSide) {
      context.resize(width >= height ? { width: maxSide } : { height: maxSide });
    }
    const image = await context.renderAsync();
    const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality });
    return result.uri;
  },
  async edit(uri, { turn, crop }) {
    const context = ImageManipulator.manipulate(uri);
    if (turn) context.rotate(90);
    let image = await context.renderAsync();
    if (crop) {
      const { width, height } = image;
      const originX = Math.round(crop.left * width);
      const originY = Math.round(crop.top * height);
      context.crop({ originX, originY, width: Math.max(1, Math.round(crop.right * width) - originX), height: Math.max(1, Math.round(crop.bottom * height) - originY) });
      image = await context.renderAsync();
    }
    if (Math.max(image.width, image.height) > WORKING_SIDE) {
      context.resize(image.width >= image.height ? { width: WORKING_SIDE } : { height: WORKING_SIDE });
      image = await context.renderAsync();
    }
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
    return { uri: saved.uri, width: saved.width, height: saved.height };
  },
  async bytesOf(uri) {
    return new File(uri).bytes();
  },
  async keep(name, bytes) {
    // A folder each, so two scans on one day don't share a file.
    const folder = new Directory(Paths.cache, PAGES, String(Date.now()));
    folder.create({ intermediates: true, idempotent: true });
    const file = new File(folder, name);
    await file.write(bytes);
    return file.uri;
  },
  async fetch(url, name) {
    const folder = new Directory(Paths.cache, PREVIEWS, String(Date.now()));
    folder.create({ intermediates: true, idempotent: true });
    return (await File.downloadFileAsync(url, new File(folder, name))).uri;
  },
  async sizeOf(uri) {
    try {
      const file = new File(uri);
      return file.exists ? file.size : null;
    } catch {
      return null;
    }
  },
  async remove(uri) {
    // Only our own copies: never a file that belongs to the person or another app.
    if (!uri.startsWith(Paths.cache.uri)) return;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // Temporary files live in the cache directory; the OS clears them eventually.
    }
  },
};
