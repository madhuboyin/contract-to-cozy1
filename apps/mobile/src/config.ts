import * as Application from 'expo-application';
import Constants from 'expo-constants';

/** API origin for this build (EXPO_PUBLIC_API_URL via app.config.ts). No trailing slash. */
export const API_URL: string = String(
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'http://localhost:8080',
).replace(/\/+$/, '');

export const WEB_URL: string = String(
  (Constants.expoConfig?.extra as { webUrl?: string } | undefined)?.webUrl ?? 'http://localhost:3000',
).replace(/\/+$/, '');

export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';

/** Native build number (CFBundleVersion / versionCode); null in Expo Go and on the web. */
export const BUILD_NUMBER: string | null = Application.nativeBuildVersion ?? null;
