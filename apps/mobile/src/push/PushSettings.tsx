import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { Body, Button, didNotLoad, LoadFailed, Notice } from '../ui/controls';
import { IconTile } from '../ui/Icon';
import { HEADING, lift, useTheme } from '../ui/theme';
import { onPushChange, readHere, readPermission, turnOffEverywhere, turnOffHere, turnOn } from './devicePush';

/** The phone's permission and this device's choice are read from the phone; consent from the server. */
function usePush(accountId: string) {
  const client = useQueryClient();
  const device = useQuery({
    queryKey: ['push-device', accountId], staleTime: 0, networkMode: 'always',
    queryFn: async () => ({ permission: await readPermission(), here: await readHere(accountId) }),
  });
  const consent = useQuery({ queryKey: ['push-consent', accountId], queryFn: () => api.push.consent() });
  // The person may have just changed the permission in Settings, or a registration finished in the background.
  useEffect(() => {
    const reread = () => void client.invalidateQueries({ queryKey: ['push-device'] });
    const sub = AppState.addEventListener('change', state => { if (state === 'active') reread(); });
    const unsubscribe = onPushChange(reread);
    return () => { sub.remove(); unsubscribe(); };
  }, [client]);
  const refresh = () => Promise.all(['push-device', 'push-consent', 'refinance-alerts'].map(key => client.invalidateQueries({ queryKey: [key] })));
  return { device: device.data, consent: consent.data, failed: didNotLoad(consent), loading: consent.isFetching, reload: () => void consent.refetch(), refresh };
}

export function PushSettings({ accountId }: { accountId: string }) {
  const theme = useTheme();
  const { device, consent, failed, loading, reload, refresh } = usePush(accountId);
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
  // This device's own controls never wait for the account's setting.
  if (!device || (!consent && !failed)) return null;
  const blocked = device.permission === 'denied';
  const on = !!consent?.granted && device.here === 'on' && device.permission === 'granted';
  const unsure = device.here === 'starting' || device.here === 'unknown';
  const badge = on
    ? { label: 'On', bg: theme.tints[2].bg, fg: theme.tints[2].fg }
    : blocked
      ? { label: 'Blocked', bg: theme.tints[1].bg, fg: theme.tints[1].fg }
      : { label: 'Off', bg: theme.subtle, fg: theme.muted };

  return (
    <View style={styles.wrap}>
      {consent ? null : <LoadFailed message="We couldn’t load your account’s notification setting." busy={loading} onRetry={reload} />}
      <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
        <View style={styles.cardHeader}>
          <IconTile name="bell" size={40} />
          <Text style={[styles.cardTitle, { color: theme.text }]}>App notifications</Text>
          <View style={[styles.statusPill, { backgroundColor: badge.bg }]}>
            <Text style={[styles.statusText, { color: badge.fg }]}>{badge.label}</Text>
          </View>
        </View>
        <Body muted>{device.here === 'stopping' ? 'We couldn’t confirm that notifications are off for this device. Turn them off again to be sure.'
          : on ? 'App notifications are on for this device.'
          : blocked ? 'Notifications for this app are turned off in your phone’s settings.'
          : unsure ? 'We couldn’t confirm notifications for this device. You may still get them. You can finish turning them on, or turn them off here.'
          : 'Get a notification when something about your home needs you. Notifications never show details on your lock screen.'}</Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {blocked ? <Button label="Open phone settings" onPress={() => void Linking.openSettings()} /> : null}
        {consent && !on && !blocked && device.here !== 'stopping' ? <Button label={unsure ? 'Finish turning on' : 'Turn on app notifications'} busy={busy} disabled={!online} onPress={() => void run(() => turnOn(accountId))} /> : null}
        {device.here !== 'off' ? <Button label="Turn off on this device" kind="secondary" busy={busy} disabled={!online} onPress={() => void run(() => turnOffHere(accountId))} /> : null}
        {consent?.granted ? <Button label="Turn off on all my devices" kind="secondary" busy={busy} disabled={!online} onPress={() => void run(turnOffEverywhere)} /> : null}
      </View>
      <Text style={[styles.footnote, { color: theme.muted }]}>
        Your account’s choice covers every device you turn notifications on for. Your phone’s own permission is separate, and signing out turns them off here. There are no overall quiet hours for app notifications; use your phone’s Focus or Do Not Disturb.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  card: { borderRadius: 24, padding: 16, gap: 12 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardTitle: { ...HEADING, flex: 1, fontSize: 17, lineHeight: 22 },
  statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  statusText: { fontSize: 12, fontWeight: '700' },
  footnote: { fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
});
