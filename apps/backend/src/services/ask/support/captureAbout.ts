import type { AskCaptureRequest } from '../../../productFramework/ask/ask.contract';

/** The recorded thing a form is about, as a client may show it above the fields: its name, then what tells it apart. Recorded values only. */
export function captureAbout(item: { name: string; brand?: string | null; room?: { name?: string | null } | null }): NonNullable<AskCaptureRequest['about']> {
  const detail = [item.brand, item.room?.name].map((value) => value?.trim()).filter(Boolean).join(' · ');
  return { name: item.name, ...(detail ? { detail } : {}) };
}
