import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import type { EmailCategorySetting } from '../../src/api/types';
import { useAuth } from '../../src/auth/AuthProvider';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { PushSettings } from '../../src/push/PushSettings';
import { RefinanceAlerts } from '../../src/push/RefinanceAlerts';
import { api } from '../../src/services';
import { Body, Button, didNotLoad, LoadFailed, Notice, Screen, Title } from '../../src/ui/controls';
import { IconTile } from '../../src/ui/Icon';
import { Group, Row } from '../../src/ui/List';
import { HEADING, useTheme } from '../../src/ui/theme';

const HOME_CARE_KEYS = new Set([
  'DEADLINES', 'MAINTENANCE', 'COVERAGE', 'PROJECTS', 'RECALLS', 'REQUESTS_CLAIMS',
  'WARRANTY', 'INSURANCE', 'HOME_CARE', 'SEASONAL',
]);

function isHomeCare(category: EmailCategorySetting) {
  const key = category.category.toUpperCase();
  return HOME_CARE_KEYS.has(key) || /deadline|maintenance|coverage|project|recall|request|claim/i.test(category.label);
}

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
      <Screen title="Email consent" onBack={() => setConsentFor(null)}>
        <View style={styles.consentHero}>
          <IconTile name="mail" size={52} />
          <Title>{consentFor.label}</Title>
          <Body muted>{consentFor.consent.disclosure ?? 'These emails need your consent first.'}</Body>
        </View>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button label="I agree, turn on email" onPress={() => void grant(consentFor)} />
        <Button label="Cancel" kind="secondary" onPress={() => setConsentFor(null)} />
      </Screen>
    );
  }

  const email = settings.data?.channels.find(c => c.channel === 'EMAIL');
  const categories = settings.data?.categories ?? [];
  const required = categories.filter(c => !c.canPause);
  const optional = categories.filter(c => c.canPause);
  const homeCare = optional.filter(isHomeCare);
  const other = optional.filter(c => !isHomeCare(c));

  const renderRow = (category: EmailCategorySetting) => (
    <Row
      key={category.category}
      label={category.label}
      detail={!category.canPause ? 'Always sent for your safety.' : category.email.mode === 'SNOOZED' ? 'Snoozed' : category.description}
      right={!category.canPause ? (
        <View style={[styles.alwaysOnPill, { backgroundColor: theme.tints[2].bg }]}>
          <Text style={[styles.alwaysOnText, { color: theme.tints[2].fg }]}>Always on</Text>
        </View>
      ) : (
        <Switch
          trackColor={{ true: theme.brand }}
          accessibilityLabel={'Email for ' + category.label}
          value={category.email.mode === 'ON'}
          onValueChange={value => void change(category, value)}
        />
      )}
    />
  );

  return (
    <Screen title="Notifications" onBack={() => router.back()}>
      <Heading>On your phone</Heading>
      {user ? <PushSettings accountId={user.id} /> : null}
      {selected ? <RefinanceAlerts propertyId={selected.id} homeName={homeLabel(selected)} /> : null}
      <Heading>Email</Heading>
      {email ? <Text style={[styles.disclosure, { color: theme.muted }]}>{email.disclosure}</Text> : null}
      {didNotLoad(settings) ? <LoadFailed message="We couldn’t load your email settings." busy={settings.isFetching} onRetry={() => void settings.refetch()} /> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {required.length ? <Group title="Safety & urgent">{required.map(renderRow)}</Group> : null}
      {homeCare.length ? <Group title="Home & maintenance">{homeCare.map(renderRow)}</Group> : null}
      {other.length ? <Group title="Account & updates">{other.map(renderRow)}</Group> : null}
    </Screen>
  );
}

function Heading({ children }: { children: string }) {
  const theme = useTheme();
  return <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  heading: { ...HEADING, fontSize: 19, lineHeight: 26, marginTop: 8 },
  disclosure: { fontSize: 14, lineHeight: 20, marginTop: -6 },
  alwaysOnPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  alwaysOnText: { fontSize: 12, fontWeight: '700' },
  consentHero: { gap: 8, marginTop: 4 },
});
