import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { Body, Button, Notice } from '../ui/controls';
import { isOnHere, readPermission, turnOffEverywhere, turnOffHere, turnOn } from './devicePush';

/** The phone's permission and this device's choice are read from the phone; consent from the server. */
function usePush(accountId: string) {
  const client = useQueryClient();
  const device = useQuery({
    queryKey: ['push-device', accountId], staleTime: 0, networkMode: 'always',
    queryFn: async () => ({ permission: await readPermission(), here: await isOnHere(accountId) }),
  });
  const consent = useQuery({ queryKey: ['push-consent', accountId], queryFn: () => api.push.consent() });
  // The person may have just changed the permission in Settings.
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void client.invalidateQueries({ queryKey: ['push-device'] }); });
    return () => sub.remove();
  }, [client]);
  const refresh = () => Promise.all(['push-device', 'push-consent', 'refinance-alerts'].map(key => client.invalidateQueries({ queryKey: [key] })));
  return { device: device.data, consent: consent.data, failed: consent.isError, refresh };
}

export function PushSettings({ accountId }: { accountId: string }) {
  const { device, consent, failed, refresh } = usePush(accountId);
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const run = async (step: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try { await step(); } catch (e) { setError(e instanceof Error ? e.message : 'That didn’t save. Try again.'); }
    await refresh();
    running.current = false;
    setBusy(false);
  };
  if (failed) return <Notice tone="error">We couldn’t load your app notification settings.</Notice>;
  if (!device || !consent) return null;
  const blocked = device.permission === 'denied';
  const on = consent.granted && device.here && device.permission === 'granted';
  return (
    <View style={{ gap: 12 }}>
      <Body>{on ? 'App notifications are on for this device.'
        : blocked ? 'Notifications for this app are turned off in your phone’s settings.'
        : 'Get a notification when something about your home needs you. Notifications never show details on your lock screen.'}</Body>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {blocked ? <Button label="Open phone settings" onPress={() => void Linking.openSettings()} /> : null}
      {!on && !blocked ? <Button label="Turn on app notifications" busy={busy} disabled={!online} onPress={() => void run(() => turnOn(accountId))} /> : null}
      {device.here ? <Button label="Turn off on this device" kind="secondary" busy={busy} disabled={!online} onPress={() => void run(turnOffHere)} /> : null}
      {consent.granted ? <Button label="Turn off on all my devices" kind="secondary" busy={busy} disabled={!online} onPress={() => void run(turnOffEverywhere)} /> : null}
      <Body muted>Your account’s choice covers every device you turn notifications on for. Your phone’s own permission is separate, and signing out turns them off here. There are no overall quiet hours for app notifications; use your phone’s Focus or Do Not Disturb.</Body>
    </View>
  );
}
