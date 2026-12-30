import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import type { NewPropertyInput, Property } from '../../src/api/types';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { Group, Row } from '../../src/ui/List';
import { useTheme } from '../../src/ui/theme';

const STATE = /^[A-Za-z]{2}$/;
const ZIP = /^\d{5}$/;

/** Choose among authorized homes, or add one (enter, confirm, correct, retry), then open Ask. */
export default function Homes() {
  const theme = useTheme();
  const homes = useHomes();
  const [adding, setAdding] = useState(homes.status === 'ready' && homes.homes.length === 0);
  const [form, setForm] = useState({ address: '', unit: '', city: '', state: '', zipCode: '' });
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm(f => ({ ...f, [key]: value }));
  // With no home yet, go straight to adding one.
  useEffect(() => { if (homes.status === 'ready' && homes.homes.length === 0) setAdding(true); }, [homes.status, homes.homes.length]);

  const input: NewPropertyInput = {
    address: form.address.trim(), unit: form.unit.trim() || null, city: form.city.trim(),
    state: form.state.trim().toUpperCase(), zipCode: form.zipCode.trim(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const valid = input.address && input.city && STATE.test(input.state) && ZIP.test(input.zipCode);

  const choose = async (home: Property) => {
    await homes.select(home);
    router.replace('/ask');
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const home = await api.properties.create(input);
      await homes.added(home);
      router.replace('/ask');
    } catch (e) {
      setConfirming(false);
      setError(e instanceof ApiError && e.isNetwork ? 'We couldn’t reach Contract to Cozy. Check your connection and try again.'
        : e instanceof Error ? e.message : 'That address couldn’t be saved. Check it and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (adding) {
    return (
      <Screen title={homes.homes.length ? 'Add a home' : undefined} onBack={homes.homes.length ? () => { setConfirming(false); setAdding(false); } : undefined}>
        {homes.homes.length ? null : <Title>Add your home</Title>}
        <Body muted>Ask Cozy answers questions about a specific home.</Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {confirming ? (
          <>
            <Body>Is this address right?</Body>
            <View accessible style={{ borderRadius: 26, padding: 18, backgroundColor: theme.surface }}>
              <Text style={{ color: theme.text, fontSize: 17 }}>{[input.address, input.unit].filter(Boolean).join(', ')}</Text>
              <Text style={{ color: theme.text, fontSize: 17 }}>{input.city}, {input.state} {input.zipCode}</Text>
            </View>
            <Button label="Yes, add this home" busy={busy} onPress={create} />
            <Button label="Edit address" kind="secondary" onPress={() => setConfirming(false)} />
          </>
        ) : (
          <>
            <Field label="Street address" value={form.address} onChangeText={set('address')} autoComplete="street-address" textContentType="streetAddressLine1" />
            <Field label="Unit (optional)" value={form.unit} onChangeText={set('unit')} maxLength={50} />
            <Field label="City" value={form.city} onChangeText={set('city')} textContentType="addressCity" />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Field label="State" value={form.state} onChangeText={set('state')} autoCapitalize="characters" maxLength={2} textContentType="addressState"
                  error={form.state && !STATE.test(form.state.trim()) ? 'Use the 2-letter state code.' : null} />
              </View>
              <View style={{ flex: 2 }}>
                <Field label="ZIP code" value={form.zipCode} onChangeText={set('zipCode')} keyboardType="number-pad" maxLength={5} textContentType="postalCode"
                  error={form.zipCode && !ZIP.test(form.zipCode.trim()) ? 'Use a 5-digit ZIP code.' : null} />
              </View>
            </View>
            <Button label="Review address" disabled={!valid} onPress={() => setConfirming(true)} />
          </>
        )}
      </Screen>
    );
  }

  return (
    <Screen title={homes.selected ? 'Your homes' : undefined} onBack={homes.selected ? () => router.back() : undefined} scene={!homes.selected}>
      {homes.selected ? null : <Title>Choose a home</Title>}
      {homes.status === 'error' ? <Notice tone="error">We couldn’t load your homes.</Notice> : null}
      {homes.homes.length ? (
        <Group>
          {homes.homes.map(home => (
            <Row key={home.id} icon="home" label={homeLabel(home)} detail={`${home.city}, ${home.state} ${home.zipCode}`} selected={homes.selected?.id === home.id} plain onPress={() => void choose(home)} />
          ))}
        </Group>
      ) : null}
      <Button label="Add a home" kind="secondary" onPress={() => setAdding(true)} />
    </Screen>
  );
}
