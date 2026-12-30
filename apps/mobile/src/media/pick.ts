import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import type { PickedFile } from './prepareUpload';

/** `file` when one was chosen; `problem` when the person has to do something first. Neither: they cancelled. */
export interface Picked { file?: PickedFile; problem?: string; /** Only the Settings app can change it now. */ settings?: boolean }
export type PickSource = 'camera' | 'library' | 'pdf';

const DENIED = {
  camera: 'Allow camera access in Settings to take a photo.',
  library: 'Allow photo access in Settings to choose a photo.',
};
const FAILED = {
  camera: 'The camera couldn’t be opened. You can choose a photo instead.',
  library: 'Your photos couldn’t be opened. Try again.',
  pdf: 'Your files couldn’t be opened. Try again.',
};

/** The one way a file is chosen anywhere in the app: permission, cancellation and a picker that fails all end in an answer. */
export async function pick(source: PickSource): Promise<Picked> {
  try {
    if (source === 'pdf') {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
      const asset = result.canceled ? null : result.assets[0];
      return asset ? { file: { uri: asset.uri, mimeType: asset.mimeType ?? 'application/pdf', name: asset.name, size: asset.size ?? null } } : {};
    }
    const camera = source === 'camera';
    const permission = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return { problem: DENIED[source], settings: true };
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: false };
    const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? null : result.assets[0];
    return asset ? { file: { uri: asset.uri, mimeType: asset.mimeType ?? null, name: asset.fileName ?? null, size: asset.fileSize ?? null } } : {};
  } catch {
    return { problem: FAILED[source] };
  }
}

/** Up to `limit` photos at once from the library. */
export async function pickPhotos(limit: number): Promise<{ files: PickedFile[] } & Pick<Picked, 'problem' | 'settings'>> {
  try {
    if (!(await ImagePicker.requestMediaLibraryPermissionsAsync()).granted) return { files: [], problem: DENIED.library, settings: true };
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: limit });
    return { files: result.canceled ? [] : result.assets.slice(0, limit).map(a => ({ uri: a.uri, mimeType: a.mimeType ?? null, name: a.fileName ?? null, size: a.fileSize ?? null })) };
  } catch {
    return { files: [], problem: FAILED.library };
  }
}
