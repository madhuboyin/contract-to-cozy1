import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import type { PickedFile } from './prepareUpload';

/** `file` when one was chosen; `problem` when the person has to do something first. Neither: they cancelled. */
export interface Picked { file?: PickedFile; problem?: string; /** Only the Settings app can change it now. */ settings?: boolean }
export type PickSource = 'camera' | 'library' | 'file';

const CAMERA_DENIED = 'Allow camera access in Settings to take a photo.';
const FAILED = {
  camera: 'The camera couldn’t be opened. You can choose a photo instead.',
  library: 'Your photos couldn’t be opened. Try again.',
  file: 'Your files couldn’t be opened. Try again.',
};

/**
 * The one way a file is chosen anywhere in the app: permission, cancellation and a picker that fails all end in an answer.
 * Only the camera asks for access. The system's own photo picker hands over just the photos chosen, so asking for the library would only get in the way.
 */
export async function pick(source: Exclude<PickSource, 'file'>): Promise<Picked> {
  try {
    const camera = source === 'camera';
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return { problem: CAMERA_DENIED, settings: true };
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: false };
    const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? null : result.assets[0];
    return asset ? { file: { uri: asset.uri, mimeType: asset.mimeType ?? null, name: asset.fileName ?? null, size: asset.fileSize ?? null } } : {};
  } catch {
    return { problem: FAILED[source] };
  }
}

/** A photo rather than a PDF, by its type, or by its name when the phone gives no type. */
export const isPhoto = (file: PickedFile) => (file.mimeType ? file.mimeType.toLowerCase().startsWith('image/') : /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(file.name ?? ''));

/** Up to `limit` PDFs or photos from Files, iCloud Drive or another place the phone can open. `left`: how many more were chosen. */
export async function pickFiles(limit: number): Promise<{ files: PickedFile[]; left?: number; problem?: string }> {
  try {
    const result = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: limit > 1 });
    const chosen = result.canceled ? [] : result.assets;
    return { files: chosen.slice(0, limit).map(a => ({ uri: a.uri, mimeType: a.mimeType ?? null, name: a.name, size: a.size ?? null })), left: Math.max(0, chosen.length - limit) };
  } catch {
    return { files: [], problem: FAILED.file };
  }
}

/** Up to `limit` photos at once from the library, in the order they were chosen. */
export async function pickPhotos(limit: number): Promise<{ files: PickedFile[]; problem?: string }> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: limit > 1, orderedSelection: limit > 1, selectionLimit: limit });
    return { files: result.canceled ? [] : result.assets.slice(0, limit).map(a => ({ uri: a.uri, mimeType: a.mimeType ?? null, name: a.fileName ?? null, size: a.fileSize ?? null })) };
  } catch {
    return { files: [], problem: FAILED.library };
  }
}
