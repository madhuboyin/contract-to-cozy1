import type { IconName } from '../ui/Icon';
import type { PickSource } from './pick';

/** The three ways to choose a file, as the tiles that offer them. */
export const SOURCES: Array<{ source: PickSource; icon: IconName; name: string; label: string }> = [
  { source: 'camera', icon: 'camera', name: 'Camera', label: 'Take a photo' },
  { source: 'library', icon: 'photo', name: 'Photos', label: 'Choose a photo' },
  { source: 'file', icon: 'document', name: 'Files', label: 'Browse files' },
];
