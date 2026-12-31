import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import type { AddressSuggestion, FoundAddress } from '../api/types';
import { api } from '../services';
import { Field } from '../ui/controls';
import { Group, Row } from '../ui/List';
import { useTheme } from '../ui/theme';

const PAUSE_MS = 350;

/** The street address, with matches to choose from while typing. Without them (offline, not set up) it is an ordinary field. */
export function AddressField({ value, onChange, onFound }: { value: string; onChange(value: string): void; onFound(address: FoundAddress): void }) {
  const theme = useTheme();
  // One token covers the typing and the choice, which is how the service counts one search.
  const session = useRef(randomUUID());
  // Only the latest question may answer: typing, choosing and leaving all move it on.
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [matches, setMatches] = useState<AddressSuggestion[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const stop = () => { turn.current += 1; if (timer.current) clearTimeout(timer.current); };
  useEffect(() => stop, []);

  const type = (text: string) => {
    stop();
    onChange(text);
    setNote(null);
    const query = text.trim();
    if (query.length < 3) { setMatches([]); return; }
    const mine = turn.current;
    timer.current = setTimeout(() => {
      api.addresses.suggest(query, session.current).then(found => {
        if (mine !== turn.current) return;
        setMatches(found);
        if (found.length) AccessibilityInfo.announceForAccessibility(`${found.length} matching ${found.length === 1 ? 'address' : 'addresses'}`);
      }, () => { if (mine === turn.current) setMatches([]); });
    }, PAUSE_MS);
  };

  const choose = async (match: AddressSuggestion) => {
    stop();
    const mine = turn.current;
    setMatches([]);
    setNote('Filling in the address…');
    try {
      const found = await api.addresses.details(match.placeId, session.current);
      if (mine !== turn.current) return;
      setNote(null);
      onFound(found);
    } catch {
      if (mine === turn.current) setNote('We couldn’t fill that address in. Enter the rest below.');
    } finally {
      session.current = randomUUID();
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <Field label="Street address" value={value} onChangeText={type} autoComplete="street-address" textContentType="streetAddressLine1" autoCorrect={false} />
      {matches.length ? (
        <View style={{ gap: 4 }}>
          <Group>
            {matches.map(match => <Row key={match.placeId} label={match.label} plain hint="Fills in the address" onPress={() => void choose(match)} />)}
          </Group>
          <Text style={{ color: theme.muted, fontSize: 13, textAlign: 'right', paddingHorizontal: 6 }}>Google Maps</Text>
        </View>
      ) : null}
      {note ? <Text accessibilityLiveRegion="polite" style={{ color: theme.muted, fontSize: 15 }}>{note}</Text> : null}
    </View>
  );
}
