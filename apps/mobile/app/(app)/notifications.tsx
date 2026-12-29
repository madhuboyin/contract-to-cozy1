import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import type { EmailCategorySetting } from '../../src/api/types';
import { useAuth } from '../../src/auth/AuthProvider';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { PushSettings } from '../../src/push/PushSettings';
import { RefinanceAlerts } from '../../src/push/RefinanceAlerts';
import { api } from '../../src/services';
import { Body, Button, didNotLoad, LoadFailed, Notice, Screen, Title } from '../../src/ui/controls';
import { TOUCH, useTheme } from '../../src/ui/theme';

/**
 * App notifications (Phase 0B endpoints), refinance alerts for the selected home, and email preferences: three separate
 * choices. The web response lists PUSH under unavailableChannels; that is about browsers and is ignored here.
 */
export default function Notifications() {
  const theme = useTheme();
  const client = useQueryClient();
  const { user } = useAuth();
  const { selected } = useHomes();
  const settings = useQuery({ queryKey: ['email-settings'], queryFn: () => api.account.emailSettings() });
  const [error, setError] = useState<string | null>(null);
  const [consentFor, setConsentFor] = useState<EmailCategorySetting | null>(null);

  const change = async (category: EmailCategorySetting, on: boolean) => {
    setError(null);
    if (on && category.consent.required && !category.consent.granted) return setConsentFor(category);
    try {
      await api.account.setEmailCategory(category.category, on ? 'ON' : 'MUTED');
      await client.invalidateQueries({ queryKey: ['email-settings'] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t save.');
    }
  };

  const grant = async (category: EmailCategorySetting) => {
    try {
      await api.account.setEmailConsent(category.category, true);
      await api.account.setEmailCategory(category.category, 'ON');
      setConsentFor(null);
      await client.invalidateQueries({ queryKey: ['email-settings'] });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That didn’t save.');
    }
  };

  if (consentFor) {
    return (
      <Screen>
        <Title>{consentFor.label}</Title>
        <Body>{consentFor.consent.disclosure ?? 'These emails need your consent first.'}</Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button label="I agree, turn on email" onPress={() => void grant(consentFor)} />
        <Button label="Cancel" kind="secondary" onPress={() => setConsentFor(null)} />
      </Screen>
    );
  }

  const email = settings.data?.channels.find(c => c.channel === 'EMAIL');
  return (
    <Screen onBack={() => router.back()}>
      <Title>Notifications</Title>
      <Heading>On your phone</Heading>
      {user ? <PushSettings accountId={user.id} /> : null}
      {selected ? <RefinanceAlerts propertyId={selected.id} homeName={homeLabel(selected)} /> : null}
      <Heading>Email</Heading>
      {email ? <Body muted>{email.disclosure}</Body> : null}
      {didNotLoad(settings) ? <LoadFailed message="We couldn’t load your email settings." busy={settings.isFetching} onRetry={() => void settings.refetch()} /> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {settings.data?.categories.map(category => (
        <View key={category.category} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH, paddingVertical: 6 }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>{category.label}</Text>
            <Text style={{ color: theme.muted, fontSize: 14 }}>
              {!category.canPause ? 'Always sent for your safety.' : category.email.mode === 'SNOOZED' ? 'Snoozed' : category.description}
            </Text>
          </View>
          <Switch
            accessibilityLabel={'Email for ' + category.label}
            value={category.email.mode === 'ON'}
            disabled={!category.canPause}
            onValueChange={value => void change(category, value)}
          />
        </View>
      ))}
    </Screen>
  );
}

function Heading({ children }: { children: string }) {
  const theme = useTheme();
  return <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 20, fontWeight: '700', marginTop: 8 }}>{children}</Text>;
}
