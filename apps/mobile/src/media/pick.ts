import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import type { PickedFile } from './prepareUpload';

/** `file` when one was chosen; `problem` when the person has to do something first. Neither: they cancelled. */
export interface Picked { file?: PickedFile; problem?: string; /** Only the Settings app can change it now. */ settings?: boolean }
export type PickSource = 'camera' | 'library' | 'pdf';

const CAMERA_DENIED = 'Allow camera access in Settings to take a photo.';
const FAILED = {
  camera: 'The camera couldn’t be opened. You can choose a photo instead.',
  library: 'Your photos couldn’t be opened. Try again.',
  pdf: 'Your files couldn’t be opened. Try again.',
};

/**
 * The one way a file is chosen anywhere in the app: permission, cancellation and a picker that fails all end in an answer.
 * Only the camera asks for access. The system's own photo picker hands over just the photos chosen, so asking for the library would only get in the way.
 */
export async function pick(source: PickSource): Promise<Picked> {
  try {
    if (source === 'pdf') {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
      const asset = result.canceled ? null : result.assets[0];
      return asset ? { file: { uri: asset.uri, mimeType: asset.mimeType ?? 'application/pdf', name: asset.name, size: asset.size ?? null } } : {};
    }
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

/** Up to `limit` photos at once from the library, in the order they were chosen. */
export async function pickPhotos(limit: number): Promise<{ files: PickedFile[]; problem?: string }> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: limit > 1, orderedSelection: limit > 1, selectionLimit: limit });
    return { files: result.canceled ? [] : result.assets.slice(0, limit).map(a => ({ uri: a.uri, mimeType: a.mimeType ?? null, name: a.fileName ?? null, size: a.fileSize ?? null })) };
  } catch {
    return { files: [], problem: FAILED.library };
  }
}
