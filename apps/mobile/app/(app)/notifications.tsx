import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import type { EmailCategorySetting } from '../../src/api/types';
import { api } from '../../src/services';
import { Body, Button, Notice, Screen, Title } from '../../src/ui/controls';
import { TOUCH, useTheme } from '../../src/ui/theme';

/**
 * Email preferences only (plan Phase 1). The web response lists PUSH under unavailableChannels; that
 * entry is ignored here, and native push controls arrive with Phase 0B / Phase 3.
 */
export default function Notifications() {
  const theme = useTheme();
  const client = useQueryClient();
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
    <Screen>
      <Title>Email notifications</Title>
      {email ? <Body muted>{email.disclosure}</Body> : null}
      {settings.isError ? <Notice tone="error">We couldn’t load your settings.</Notice> : null}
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
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
