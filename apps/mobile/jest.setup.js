// Device modules with no JavaScript fallback. A test that exercises one replaces it with its own mock.
jest.mock('expo-speech-recognition', () => ({
  ExpoSpeechRecognitionModule: { addListener: () => ({ remove() {} }), abort() {}, stop() {}, start() {} },
}));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove() {} }), getNetworkStateAsync: async () => ({}) }));
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'default', IosAuthorizationStatus: { PROVISIONAL: 3 }, AndroidImportance: { DEFAULT: 5 },
  setNotificationHandler() {}, addNotificationResponseReceivedListener: () => ({ remove() {} }), getLastNotificationResponse: () => null,
  clearLastNotificationResponse() {}, addPushTokenListener: () => ({ remove() {} }), getPermissionsAsync: async () => ({ granted: false, canAskAgain: true }),
}));
jest.mock('expo-router', () => ({
  router: { push() {}, replace() {}, back() {}, navigate() {}, dismissTo() {} }, usePathname: () => '/ask', useFocusEffect: effect => require('react').useEffect(effect, [effect]), Redirect: () => null, Stack: () => null, Link: () => null,
}));
jest.mock('react-native-webview', () => ({ WebView: props => require('react').createElement(require('react-native').View, props) }));
