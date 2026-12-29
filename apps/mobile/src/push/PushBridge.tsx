import * as Notifications from 'expo-notifications';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../auth/AuthProvider';
import { destinationOf } from '../links/destination';
import { pendingDestination } from '../links/pendingDestination';
import { onReconnect } from '../state/resume';
import { maintain } from './devicePush';

// While the app is open a notification still shows as a banner; tapping it goes through the same path as any other tap.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Taps are only noted here. Ask opens them once the person is signed in and unlocked (`useDestination`). */
function onTap(response: Notifications.NotificationResponse) {
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  const { request, date } = response.notification;
  pendingDestination.tap(`${request.identifier}:${date}`, destinationOf(request));
  Notifications.clearLastNotificationResponse();
}

export function PushBridge() {
  const { phase, user } = useAuth();
  const accountId = phase === 'signedIn' ? user?.id ?? null : null;

  useEffect(() => {
    // Before the launch tap is read, so a tap between the two is not missed. One reported by both counts once.
    const subscription = Notifications.addNotificationResponseReceivedListener(onTap);
    const launched = Notifications.getLastNotificationResponse();
    if (launched) onTap(launched);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!accountId) return;
    const keep = () => void maintain(accountId);
    keep();
    const app = AppState.addEventListener('change', state => { if (state === 'active') keep(); });
    const reconnect = onReconnect('data', keep);
    const subscription = Notifications.addPushTokenListener(token => {
      if (typeof token.data === 'string') void maintain(accountId, token.data);
    });
    return () => { app.remove(); reconnect(); subscription.remove(); };
  }, [accountId]);

  return null;
}
