import type { ExpoConfig } from 'expo/config';

// One iOS identity with the SwiftUI app (plan §6 Decision 1: the unpublished Swift app is retired;
// Expo takes its bundle ID). Development and preview builds get a suffix so they install alongside.
const variant = process.env.APP_VARIANT ?? 'development';
const suffix = variant === 'production' ? '' : '.' + variant;
const identifier = 'com.contracttocozy.app' + suffix;

const config: ExpoConfig = {
  owner: 'contracttocozy-team',
  name: variant === 'production' ? 'Contract to Cozy' : 'Cozy (' + variant + ')',
  slug: 'contract-to-cozy',
  scheme: 'contracttocozy',
  version: '0.1.0',
  runtimeVersion: {
    policy: 'appVersion',
  },
  updates: {
    url: 'https://u.expo.dev/b4efd424-8286-484b-aecc-57e3ca565b92',
  },
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: identifier,
    supportsTablet: true,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSFaceIDUsageDescription: 'Unlock Contract to Cozy with Face ID instead of your password.',
      NSCameraUsageDescription: 'Take a photo of a document, label or receipt to share with Ask Cozy.',
      NSPhotoLibraryUsageDescription: 'Choose a photo to share with Ask Cozy.',
    },
  },
  android: {
    package: identifier,
    // Keep Android back navigation inside Ask (FR: accessible shell).
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    './plugins/withWorkletsStableApiTarget',
    'expo-router',
    'expo-secure-store',
    'expo-status-bar',
    ['expo-local-authentication', { faceIDPermission: 'Unlock Contract to Cozy with Face ID instead of your password.' }],
    ['expo-image-picker', {
      cameraPermission: 'Take a photo of a document, label or receipt to share with Ask Cozy.',
      photosPermission: 'Choose a photo to share with Ask Cozy.',
    }],
  ],
  experiments: { typedRoutes: false },
  extra: {
    eas: {
      projectId: 'b4efd424-8286-484b-aecc-57e3ca565b92',
    },
    // The API origin. Set EXPO_PUBLIC_API_URL per build profile in eas.json.
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8080',
    // Public website, only for legal pages opened in the system browser (never a WebView).
    webUrl: process.env.EXPO_PUBLIC_WEB_URL ?? 'http://localhost:3000',
    variant,
  },
};

export default config;
