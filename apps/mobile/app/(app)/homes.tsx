import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ApiError } from '../../src/api/errors';
import type { FoundAddress, NewPropertyInput, Property } from '../../src/api/types';
import { homeLabel, useHomes } from '../../src/home/HomeProvider';
import { api } from '../../src/services';
import { Body, Button, Field, Notice, Screen, Title } from '../../src/ui/controls';
import { ChoiceField } from '../../src/ask/ChoiceField';
import { AddressField } from '../../src/home/AddressField';
import { STATES } from '../../src/home/states';
import { IconTile } from '../../src/ui/Icon';
import { Group, Row } from '../../src/ui/List';
import { HEADING, lift, useTheme } from '../../src/ui/theme';

const STATE = /^[A-Za-z]{2}$/;
const ZIP = /^\d{5}$/;

/** Choose among authorized homes, or add one (enter, confirm, correct, retry), then open Ask. */
export default function Homes() {
  const theme = useTheme();
  const homes = useHomes();
  const unitRef = useRef<ComponentRef<typeof TextInput>>(null);
  const cityRef = useRef<ComponentRef<typeof TextInput>>(null);
  const zipRef = useRef<ComponentRef<typeof TextInput>>(null);
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [adding, setAdding] = useState(false);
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

  const input: NewPropertyInput = {
    ...(form.name.trim() ? { name: form.name.trim() } : {}), address: form.address.trim(), unit: form.unit.trim() || null, city: form.city.trim(),
    state: form.state.trim().toUpperCase(), zipCode: form.zipCode.trim(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const valid = Boolean(input.address && input.city && STATE.test(input.state) && ZIP.test(input.zipCode));
  const started = Boolean(form.address.trim() || form.city.trim() || form.state || form.zipCode.trim());
  const asFound = found && input.address === found.address && input.city === found.city && input.state === found.state && input.zipCode === found.zipCode;

  const choose = async (home: Property) => {
    await homes.select(home);
    router.replace('/ask');
  };

  const shop = async () => {
    await homes.shop();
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
      <Screen
        title={confirming ? 'Confirm address' : 'Add a home'}
        onBack={confirming ? () => setConfirming(false) : () => setAdding(false)}
      >
        {confirming ? null : (
          <Body muted>Start with your street address. Cozy uses it for local weather, upkeep timing and records.</Body>
        )}
        {error ? <Notice tone="error">{error}</Notice> : null}
        {confirming ? (
          <>
            <View style={styles.confirmHero}>
              <IconTile name="home" size={52} />
              <Title>Is this address right?</Title>
              <Body muted>{asFound ? 'Check the unit, if there is one.' : 'This is the address as you typed it. It hasn’t been checked against postal records.'}</Body>
            </View>
            <View accessible style={[styles.addressCard, { backgroundColor: theme.surface }, lift(theme)]}>
              {asFound ? (
                <View style={[styles.verifiedBadge, { backgroundColor: theme.tints[2].bg }]}>
                  <Text style={[styles.verifiedText, { color: theme.tints[2].fg }]}>Verified by Google Maps</Text>
                </View>
              ) : null}
              {input.name ? <Text style={[styles.cardTitle, { color: theme.text }]}>{input.name}</Text> : null}
              <Text style={[styles.cardLine, { color: theme.text }]}>{[input.address, input.unit].filter(Boolean).join(', ')}</Text>
              <Text style={[styles.cardLine, { color: theme.muted }]}>{input.city}, {input.state} {input.zipCode}</Text>
            </View>
            <Body muted>{busy ? 'Adding your home…' : 'Next: a few quick questions about the home. You can skip them and come back anytime.'}</Body>
            <Button label="Yes, add this home" busy={busy} onPress={create} />
            <Button label="Edit address" kind="secondary" disabled={busy} onPress={() => setConfirming(false)} />
          </>
        ) : (
          <>
            <AddressField value={form.address} onChange={set('address')} onFound={fill} onSubmitEditing={() => unitRef.current?.focus()} />
            <Field
              inputRef={unitRef}
              label="Unit (optional)"
              placeholder="Apt, suite, etc."
              value={form.unit}
              onChangeText={set('unit')}
              maxLength={50}
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => cityRef.current?.focus()}
            />
            <Field
              inputRef={cityRef}
              label="City"
              placeholder="Mountain View"
              value={form.city}
              onChangeText={set('city')}
              textContentType="addressCity"
              returnKeyType="next"
              blurOnSubmit={false}
              onSubmitEditing={() => zipRef.current?.focus()}
            />
            <View style={styles.stateZipRow}>
              <View style={styles.stateCol}>
                <Text style={[styles.fieldLabel, { color: theme.text }]}>State</Text>
                <ChoiceField label="State" options={STATES} chosen={form.state ? [form.state] : []} onToggle={set('state')} />
              </View>
              <Field
                inputRef={zipRef}
                containerStyle={styles.zipCol}
                label="ZIP code"
                placeholder="94043"
                value={form.zipCode}
                onChangeText={set('zipCode')}
                keyboardType="number-pad"
                maxLength={5}
                textContentType="postalCode"
                returnKeyType="next"
                blurOnSubmit={false}
                onSubmitEditing={() => nameRef.current?.focus()}
                error={form.zipCode.length === 5 && !ZIP.test(form.zipCode.trim()) ? 'Use a 5-digit ZIP.' : null}
              />
            </View>
            <Field
              inputRef={nameRef}
              label="What you call it (optional)"
              placeholder="Beach house"
              value={form.name}
              onChangeText={set('name')}
              maxLength={100}
              returnKeyType="done"
            />
            {started && !valid ? (
              <Text style={[styles.missingHint, { color: theme.muted }]}>
                {`Still needed: ${[!input.address && 'street address', !input.city && 'city', !STATE.test(input.state) && 'state', !ZIP.test(input.zipCode) && '5-digit ZIP code'].filter(Boolean).join(', ')}.`}
              </Text>
            ) : null}
            <Button label="Review address" disabled={!valid} onPress={() => setConfirming(true)} />
          </>
        )}
      </Screen>
    );
  }

  // In Ask already, about a home or about none: this is a page to come back from.
  const inside = !!homes.selected || homes.shopping;
  // No home yet: what brings them here decides what Ask is about. Nothing needs an address to start looking.
  if (homes.status === 'ready' && !homes.homes.length) {
    return (
      <Screen title={inside ? 'Your homes' : undefined} onBack={inside ? () => router.back() : undefined} scene={!inside}>
        {inside ? null : <><Title>What brings you here?</Title><Body muted>You can change this or add a home at any time.</Body></>}
        <Group>
          <Row icon="home" label="I own a home" detail="Upkeep, costs, coverage and records" onPress={() => setAdding(true)} />
          <Row icon="compare" label="I’m looking to buy" detail="Compare homes and learn what buying involves. No address needed." selected={homes.shopping || undefined} onPress={() => void shop()} />
        </Group>
      </Screen>
    );
  }

  return (
    <Screen title={inside ? 'Your homes' : undefined} onBack={inside ? () => router.back() : undefined} scene={!inside}>
      {inside ? null : <Title>Choose a home</Title>}
      {homes.status === 'error' ? <Notice tone="error">We couldn’t load your homes.</Notice> : null}
      {homes.homes.length ? (
        <Group>
          {homes.homes.map(home => (
            <Row key={home.id} icon="home" label={homeLabel(home)} detail={`${home.city}, ${home.state} ${home.zipCode}`} selected={homes.selected?.id === home.id} plain onPress={() => void choose(home)} />
          ))}
        </Group>
      ) : null}
      {homes.homes.length ? <Group><Row icon="compare" label="Looking to buy" detail="Homes you might buy, apart from the ones you have" selected={homes.shopping} plain onPress={() => void shop()} /></Group> : null}
      <Button label="Add a home" kind="secondary" onPress={() => setAdding(true)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  confirmHero: { gap: 8, marginTop: 4 },
  addressCard: { borderRadius: 22, padding: 18, gap: 4 },
  verifiedBadge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 6 },
  verifiedText: { fontSize: 12, fontWeight: '700' },
  cardTitle: { ...HEADING, fontSize: 19, lineHeight: 25 },
  cardLine: { fontSize: 16, lineHeight: 22 },
  stateZipRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  stateCol: { flex: 1.25, gap: 6 },
  zipCol: { flex: 0.9 },
  fieldLabel: { fontSize: 15, fontWeight: '600' },
  missingHint: { fontSize: 14, lineHeight: 20 },
});
