import { Linking } from 'react-native';

/** Opens the dialer with 911 ready; the person still presses call. */
export const call911 = () => { void Linking.openURL('tel:911').catch(() => undefined); };
export const CALL_911_HINT = 'Opens your phone’s dialer';
