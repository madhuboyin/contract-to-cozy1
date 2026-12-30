import type { ExpoConfig } from 'expo/config';

// One iOS identity with the SwiftUI app (plan §6 Decision 1: the unpublished Swift app is retired;
// Expo takes its bundle ID). Development and preview builds get a suffix so they install alongside.
const variant = process.env.APP_VARIANT ?? 'development';
const suffix = variant === 'production' ? '' : '.' + variant;
const identifier = 'com.contracttocozy.app' + suffix;

// Only these builds claim https links; a development build uses contracttocozy://app/ask. The site must serve this
// build's team ID and signing fingerprint under /.well-known (apps/frontend/src/lib/navigation/askLink.ts).
const linkHosts = variant === 'development' ? [] : ['contracttocozy.com', 'www.contracttocozy.com'];
// Firebase's Android config, supplied to the build as a file (an EAS file variable). Without it Android has no push.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;

const config: ExpoConfig = {
  owner: 'contracttocozy-team',
  name: variant === 'production' ? 'Contract to Cozy' : 'Cozy (' + variant + ')',
  slug: 'contract-to-cozy',
  scheme: 'contracttocozy',
  // Raised whenever a native part is added, so an update never reaches a build without it: 0.3.0 adds the in-app file viewer.
  version: '0.3.0',
  runtimeVersion: {
    policy: 'appVersion',
  },
  updates: {
    url: 'https://u.expo.dev/b4efd424-8286-484b-aecc-57e3ca565b92',
  },
  orientation: 'portrait',
  // Made from the web logo (apps/frontend/public/ctc_logo.png). iOS icons must not have transparency.
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: identifier,
    supportsTablet: true,
    ...(linkHosts.length ? { associatedDomains: linkHosts.map(host => 'applinks:' + host) } : {}),
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSFaceIDUsageDescription: 'Unlock Contract to Cozy with Face ID instead of your password.',
      NSCameraUsageDescription: 'Take a photo of a document, label or receipt to share with Ask Cozy.',
      NSPhotoLibraryUsageDescription: 'Choose a photo to share with Ask Cozy.',
    },
  },
  android: {
    package: identifier,
    // The logo sits inside the part every launcher shape shows.
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#FFFFFF' },
    ...(googleServicesFile ? { googleServicesFile } : {}),
    // Exactly /app/ask and what is under it, never /dashboard: existing links keep opening in the browser.
    intentFilters: linkHosts.length ? [{
      action: 'VIEW', autoVerify: true, category: ['BROWSABLE', 'DEFAULT'],
      data: linkHosts.flatMap(host => [{ scheme: 'https', host, path: '/app/ask' }, { scheme: 'https', host, pathPrefix: '/app/ask/' }]),
    }] : [],
    // Keep Android back navigation inside Ask (FR: accessible shell).
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    './plugins/withWorkletsStableApiTarget',
    './plugins/withScannerTimeout',
    'expo-router',
    'expo-secure-store',
    'expo-status-bar',
    'expo-system-ui',
    ['expo-font', { fonts: ['./assets/fonts/Poppins-SemiBold.ttf'] }],
    ['expo-splash-screen', {
      image: './assets/splash-light.png', imageWidth: 180, backgroundColor: '#F6F5F1',
      dark: { image: './assets/splash-dark.png', backgroundColor: '#0E1514' },
      // Android shows only what fits a circle.
      android: { image: './assets/splash-light.png', imageWidth: 130, backgroundColor: '#F6F5F1', dark: { image: './assets/splash-dark.png', backgroundColor: '#0E1514' } },
    }],
    ['expo-local-authentication', { faceIDPermission: 'Unlock Contract to Cozy with Face ID instead of your password.' }],
    // Development builds are signed for Apple's sandbox push service, the others for production.
    ['expo-notifications', { mode: variant === 'development' ? 'development' : 'production', defaultChannel: 'updates', icon: './assets/notification-icon.png', color: '#0F766E' }],
    ['expo-speech-recognition', {
      microphonePermission: 'Ask Cozy a question by voice.',
      speechRecognitionPermission: 'Turn what you say into text in the message box. Your phone’s speech service may process the audio.',
    }],
    ['expo-image-picker', {
      // Not `false`: on Android that would strip the permission voice input needs.
      microphonePermission: 'Ask Cozy a question by voice.',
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
