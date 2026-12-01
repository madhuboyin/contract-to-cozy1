'use client';

import { OFFLINE_NOTICE } from '@/features/ask/offline';

// BICC-UX-006: shown above the composer while the browser is offline, before anything is submitted.
export function OfflineNotice() {
  return <p className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status" data-ask-offline="">{OFFLINE_NOTICE}</p>;
}
