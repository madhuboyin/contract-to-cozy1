import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { AddressSuggestion, FoundAddress } from '../api/types';
import { api } from '../services';
import { Field } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Group, Row } from '../ui/List';
import { lift, TOUCH, useTheme } from '../ui/theme';

const PAUSE_MS = 350;

/** The street address, with matches to choose from while typing. Without them (offline, not set up) it is an ordinary field. */
export function AddressField({ value, onChange, onFound, onSubmitEditing }: {
  value: string; onChange(value: string): void; onFound(address: FoundAddress): void; onSubmitEditing?(): void;
}) {
  const theme = useTheme();
  // One token covers the typing and the choice, which is how the service counts one search.
  const session = useRef(randomUUID());
  // Only the latest question may answer: typing, choosing and leaving all move it on.
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [matches, setMatches] = useState<AddressSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const stop = () => { turn.current += 1; if (timer.current) clearTimeout(timer.current); setSearching(false); };
  useEffect(() => stop, []);

  const type = (text: string) => {
    stop();
    onChange(text);
    setNote(null);
    const query = text.trim();
    if (query.length < 3) { setMatches([]); return; }
    const mine = turn.current;
    setSearching(true);
    timer.current = setTimeout(() => {
      api.addresses.suggest(query, session.current).then(found => {
        if (mine !== turn.current) return;
        setSearching(false);
        setMatches(found);
        if (found.length) AccessibilityInfo.announceForAccessibility(`${found.length} matching ${found.length === 1 ? 'address' : 'addresses'}`);
      }, () => { if (mine === turn.current) { setSearching(false); setMatches([]); } });
    }, PAUSE_MS);
  };

  const clear = () => {
    stop();
    onChange('');
    setMatches([]);
    setNote(null);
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
    <View style={styles.wrap}>
      <View style={styles.inputRow}>
        <Field
          containerStyle={styles.flex}
          label="Street address"
          placeholder="123 Main St"
          value={value}
          onChangeText={type}
          autoComplete="street-address"
          textContentType="streetAddressLine1"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={onSubmitEditing}
          labelRight={searching ? <ActivityIndicator size="small" color={theme.brand} /> : value ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear street address" onPress={clear} hitSlop={8} style={styles.clearBtn}>
              <Icon name="close" size={14} color={theme.muted} />
              <Text style={[styles.clearText, { color: theme.muted }]}>Clear</Text>
            </Pressable>
          ) : undefined}
        />
      </View>
      {matches.length ? (
        <View style={[styles.dropdown, lift(theme)]}>
          <Group>
            {matches.map(match => <Row key={match.placeId} label={match.label} plain hint="Fills in the address" onPress={() => void choose(match)} />)}
          </Group>
          <Text style={[styles.attrib, { color: theme.muted }]}>Google Maps</Text>
        </View>
      ) : null}
      {note ? <Text accessibilityLiveRegion="polite" style={[styles.note, { color: theme.muted }]}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  clearBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: TOUCH - 20, paddingHorizontal: 4 },
  clearText: { fontSize: 13, fontWeight: '600' },
  dropdown: { gap: 4 },
  attrib: { fontSize: 12, textAlign: 'right', paddingHorizontal: 6 },
  note: { fontSize: 14, lineHeight: 20 },
});
