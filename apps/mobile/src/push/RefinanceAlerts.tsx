import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { Button, didNotLoad, LoadFailed, Notice } from '../ui/controls';
import { TOUCH, useTheme } from '../ui/theme';

/** Refinance alerts in the app, for one home. Off by default and separate from both app notifications and email. */
export function RefinanceAlerts({ propertyId, homeName }: { propertyId: string; homeName?: string }) {
  const theme = useTheme();
  const client = useQueryClient();
  const online = useOnline();
  const settings = useQuery({ queryKey: ['refinance-alerts', propertyId], queryFn: () => api.push.refinance(propertyId) });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ message: string; needsSetup: boolean } | null>(null);
  const change = async (enabled: boolean) => {
    if (saving) return;
    setSaving(true);
    setProblem(null);
    try {
      client.setQueryData(['refinance-alerts', propertyId], await api.push.setRefinance(propertyId, enabled));
    } catch (e) {
      const code = (e as { code?: string | null }).code;
      setProblem({ message: e instanceof Error ? e.message : 'That didn’t save. Try again.', needsSetup: code === 'NATIVE_PUSH_CONSENT_REQUIRED' || code === 'NATIVE_DEVICE_REQUIRED' });
    }
    setSaving(false);
  };
  if (!settings.data) return didNotLoad(settings) ? <LoadFailed message="We couldn’t load app alerts for refinancing." busy={settings.isFetching} onRetry={() => void settings.refetch()} /> : null;
  const label = `Refinance alerts in the app${homeName ? ` for ${homeName}` : ''}`;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH, borderRadius: 26, padding: 16, backgroundColor: theme.surface }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: theme.text, fontSize: 16, lineHeight: 21, fontWeight: '600' }}>{label}</Text>
          <Text style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>For this home only. Turning on app notifications doesn’t turn these on. Browser and email alerts are separate.</Text>
        </View>
        <Switch accessibilityLabel={label} value={settings.data.enabled} trackColor={{ true: theme.brand }} disabled={saving || !online} onValueChange={value => void change(value)} />
      </View>
      {problem ? <Notice tone="error">{problem.message}</Notice> : null}
      {problem?.needsSetup ? <Button label="Set up app notifications" kind="secondary" onPress={() => router.navigate('/notifications')} /> : null}
    </View>
  );
}
