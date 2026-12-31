import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import type { FoundAddress, NewPropertyInput, Property } from '../../src/api/types';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { ChoiceField } from '../../src/ask/ChoiceField';
import { AddressField } from '../../src/home/AddressField';
import { STATES } from '../../src/home/states';
import { Group, Row } from '../../src/ui/List';
import { useTheme } from '../../src/ui/theme';

const STATE = /^[A-Za-z]{2}$/;
const ZIP = /^\d{5}$/;

/** Choose among authorized homes, or add one (enter, confirm, correct, retry), then open Ask. */
export default function Homes() {
  const theme = useTheme();
  const homes = useHomes();
  const [adding, setAdding] = useState(homes.status === 'ready' && homes.homes.length === 0);
  const [form, setForm] = useState({ name: '', address: '', unit: '', city: '', state: '', zipCode: '' });
  const [found, setFound] = useState<FoundAddress | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (value: string) => setForm(f => ({ ...f, [key]: value }));
  // A unit they typed is kept; one that came with an earlier choice goes with it.
  const fill = (next: FoundAddress) => {
    setForm(f => ({ ...f, address: next.address, unit: next.unit ?? (f.unit === found?.unit ? '' : f.unit), city: next.city, state: next.state, zipCode: next.zipCode }));
    setFound(next);
  };
  // With no home yet, go straight to adding one.
  useEffect(() => { if (homes.status === 'ready' && homes.homes.length === 0) setAdding(true); }, [homes.status, homes.homes.length]);

  const input: NewPropertyInput = {
    ...(form.name.trim() ? { name: form.name.trim() } : {}), address: form.address.trim(), unit: form.unit.trim() || null, city: form.city.trim(),
    state: form.state.trim().toUpperCase(), zipCode: form.zipCode.trim(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const valid = input.address && input.city && STATE.test(input.state) && ZIP.test(input.zipCode);

  const asFound = found && input.address === found.address && input.city === found.city && input.state === found.state && input.zipCode === found.zipCode;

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
        {confirming ? null : <Body muted>Your address is enough to start. Cozy uses it for local weather, upkeep timing and records, then you can add details about the home at your own pace.</Body>}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {confirming ? (
          <>
            <Body>Is this address right?</Body>
            <Body muted>{asFound ? 'You chose this from Google Maps. Check the unit, if there is one.' : 'This is the address as you typed it. It hasn’t been checked against postal records.'}</Body>
            <View accessible style={{ borderRadius: 26, padding: 18, backgroundColor: theme.surface }}>
              {input.name ? <Text style={{ color: theme.text, fontSize: 17, fontWeight: '700' }}>{input.name}</Text> : null}
              <Text style={{ color: theme.text, fontSize: 17 }}>{[input.address, input.unit].filter(Boolean).join(', ')}</Text>
              <Text style={{ color: theme.text, fontSize: 17 }}>{input.city}, {input.state} {input.zipCode}</Text>
            </View>
            <Body muted>{busy ? 'Adding your home…' : 'Next: a few questions about the home. You can skip them and come back later.'}</Body>
            <Button label="Yes, add this home" busy={busy} onPress={create} />
            <Button label="Edit address" kind="secondary" disabled={busy} onPress={() => setConfirming(false)} />
          </>
        ) : (
          <>
            <AddressField value={form.address} onChange={set('address')} onFound={fill} />
            <Field label="Unit (optional)" value={form.unit} onChangeText={set('unit')} maxLength={50} />
            <Field label="City" value={form.city} onChangeText={set('city')} textContentType="addressCity" />
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.text, fontSize: 15, fontWeight: '600' }}>State</Text>
              <ChoiceField label="State" options={STATES} chosen={form.state ? [form.state] : []} onToggle={set('state')} />
            </View>
            <Field label="ZIP code" value={form.zipCode} onChangeText={set('zipCode')} keyboardType="number-pad" maxLength={5} textContentType="postalCode"
              error={form.zipCode.length === 5 && !ZIP.test(form.zipCode.trim()) ? 'Use a 5-digit ZIP code.' : null} />
            <Field label="What you call it (optional)" placeholder="Beach house" value={form.name} onChangeText={set('name')} maxLength={100} />
            {valid ? null : <Body muted>{`Still needed: ${[!input.address && 'street address', !input.city && 'city', !STATE.test(input.state) && 'state', !ZIP.test(input.zipCode) && '5-digit ZIP code'].filter(Boolean).join(', ')}.`}</Body>}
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
