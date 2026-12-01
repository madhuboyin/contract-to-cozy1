import { AsyncLocalStorage } from 'node:async_hooks';

const preferenceUsage = new AsyncLocalStorage<{ enabled: boolean }>();
const WITHOUT_SAVED_PREFERENCE = /\bwithout (?:using )?(?:my )?saved preferences?\b/i;

export const ANSWER_WITHOUT_SAVED_PREFERENCES = 'Answer this again without my saved preferences.';

export function shouldUseSavedPreferences(message: string): boolean {
  return !WITHOUT_SAVED_PREFERENCE.test(message);
}

export function savedPreferenceUseEnabled(): boolean {
  return preferenceUsage.getStore()?.enabled ?? true;
}

export function withSavedPreferenceUsage<T>(enabled: boolean, work: () => Promise<T>): Promise<T> {
  return preferenceUsage.run({ enabled }, work);
}
