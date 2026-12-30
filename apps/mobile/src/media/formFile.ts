import type { UploadForm } from '../api/multipart';
import { nativeMedia } from './nativeMedia';
import type { PreparedUpload } from './prepareUpload';

// One function for every file, so the same file makes the same form field each time it is sent.
function bytes(this: { uri: string }) { return nativeMedia.bytesOf(this.uri); }

/** Adds a file to a form; it is read when the form is sent. */
export function appendFile(form: UploadForm, file: PreparedUpload) {
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType, bytes });
}
