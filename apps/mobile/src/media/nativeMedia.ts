import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { MediaDeps } from './prepareUpload';

/** Where the pickers and the converter put their copies, inside this app's cache. */
const TEMPORARY = ['ImagePicker', 'ImageManipulator', 'DocumentPicker'];

export const nativeMedia: MediaDeps & { sweep(): void } = {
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
