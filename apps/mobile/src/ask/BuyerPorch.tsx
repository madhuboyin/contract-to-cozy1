import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { HomeScene, useSceneLook } from '../ui/HomeScene';
import { didNotLoad } from '../ui/controls';
import { Icon, iconTint, IconTile } from '../ui/Icon';
import { Group, Row } from '../ui/List';
import { Bone, Skeleton } from '../ui/Skeleton';
import { Tap } from '../ui/Tap';
import { HEADING, lift, TOUCH, useTheme } from '../ui/theme';
import { homeLine } from './buyerHomes';
import { LOOKING, SHOPPING_QUESTIONS } from './buying';
import type { AskRequest } from './decode';

const SCENE = 246;
/** Homes named on the card before the rest are counted. */
const SHOWN = 3;

/** The home screen of someone who has no home here yet and is looking for one: the homes they might buy, and what buying involves. */
export function BuyerPorch({ firstName, accountId, insets, onHome, onPrompt, onConsidered, onUnder }: {
  firstName: string; accountId: string | null; insets: { top: number; bottom: number }; onHome(): void; onPrompt(request: AskRequest): void; onConsidered(): void; onUnder?(under: boolean): void;
}) {
  const theme = useTheme();
  const online = useOnline();
  const look = useSceneLook(null);
  const { fontScale } = useWindowDimensions();
  const [pulled, setPulled] = useState(false);
  const [words, setWords] = useState(0);
  useEffect(() => { onUnder?.(false); }, [onUnder]);
  const list = useQuery({ queryKey: ['considered-homes', accountId], queryFn: ({ signal }) => api.ask.consideredHomes(signal), enabled: !!accountId, staleTime: 0, retry: false });
  const homes = list.data ?? [];
  const failed = didNotLoad(list);
  const hour = new Date().getHours();
  const scene = insets.top + Math.max(SCENE, words + 142);
  return (
    <View style={styles.fill}>
      <View style={[styles.sky, { backgroundColor: look.skyTop }]} />
      <ScrollView testID="buyer-home" keyboardShouldPersistTaps="handled" scrollEventThrottle={32} onScroll={e => onUnder?.(e.nativeEvent.contentOffset.y > scene - insets.top - 24)}
        contentContainerStyle={{ flexGrow: 1, backgroundColor: theme.background, paddingBottom: insets.bottom + 12 }}
        refreshControl={<RefreshControl refreshing={pulled} tintColor={theme.text} colors={[theme.brand]} progressViewOffset={insets.top} onRefresh={() => { setPulled(true); void list.refetch().finally(() => setPulled(false)); }} />}>
        <HomeScene height={scene + 60} small />
        <View style={[styles.hello, styles.column, { paddingTop: insets.top + 4, minHeight: scene }]}>
          <View onLayout={e => setWords(Math.ceil(e.nativeEvent.layout.height))}>
            <Text style={[styles.greeting, { color: theme.text }]}>{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}, {firstName}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={LOOKING + '. Change home'} onPress={onHome} style={styles.title}>
              <Text maxFontSizeMultiplier={1.6} style={[styles.titleText, { color: theme.text }]}>{LOOKING}</Text>
              <Icon name="down" size={24} strokeWidth={2.4} />
            </Pressable>
          </View>
        </View>
        <View style={[styles.column, styles.page]}>
          <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
            <View style={styles.top}>
              <IconTile name="compare" size={48} />
              <View style={styles.grow}>
                <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{homes.length ? 'Homes you’re considering' : 'Compare homes before you buy'}</Text>
                {!homes.length && !list.isPending && !failed ? <Text style={[styles.body, { color: theme.muted }]}>Add the homes you’re looking at to see what each would cost to buy and own, using your numbers.</Text> : null}
              </View>
            </View>
            {list.isPending ? <Skeleton label="Loading your homes"><Bone width="70%" /><Bone width="50%" /></Skeleton> : null}
            {failed ? <Text style={[styles.body, { color: theme.text }]}>We couldn’t load them. Pull down to try again.</Text> : null}
            {homes.slice(0, SHOWN).map((home, idx) => (
              <Pressable key={home.id} accessibilityRole="button" accessibilityLabel={`${home.label}. ${homeLine(home)}`} accessibilityHint="Opens your considered homes" onPress={onConsidered}
                style={({ pressed }) => [styles.homeRow, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }, { opacity: pressed ? 0.7 : 1 }]}>
                <View style={styles.grow}>
                  <Text style={[styles.name, { color: theme.text }]}>{home.label}</Text>
                  <Text style={[styles.small, { color: theme.muted }]}>{homeLine(home)}</Text>
                </View>
                <Icon name="next" size={18} color={theme.muted} />
              </Pressable>
            ))}
            {homes.length > SHOWN ? <Text style={[styles.small, { color: theme.muted }]}>And {homes.length - SHOWN} more</Text> : null}
            <Tap accessibilityRole="button" accessibilityLabel={homes.length > 1 ? 'See and compare them' : homes.length === 1 ? 'Open home or add another' : 'Add a home to compare'} onPress={onConsidered} style={({ pressed }) => [styles.button, { backgroundColor: theme.brand, opacity: pressed ? 0.8 : 1 }]}>
              <Text style={[styles.buttonText, { color: theme.brandText }]}>{homes.length > 1 ? 'See and compare them' : homes.length === 1 ? 'Open home or add another' : 'Add a home to compare'}</Text>
            </Tap>
          </View>
          <Text accessibilityRole="header" style={[styles.heading, styles.section, { color: theme.text }]}>What to know first</Text>
          <View style={styles.questions}>
            {SHOPPING_QUESTIONS.map(({ message, icon }) => {
              const tint = iconTint(theme, icon);
              return (
                <Tap key={message} accessibilityRole="button" accessibilityLabel={message} accessibilityHint="Asks this" disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onPrompt({ message })}
                  style={({ pressed }) => [styles.question, fontScale > 1.4 && styles.wide, { backgroundColor: tint.bg, opacity: !online ? 0.5 : pressed ? 0.8 : 1 }]}>
                  <Icon name={icon} size={26} color={tint.fg} />
                  <Text style={[styles.questionText, { color: tint.fg }]}>{message}</Text>
                </Tap>
              );
            })}
          </View>
          <Group><Row icon="home" label="I already own a home" detail="Add it for upkeep, records and costs" onPress={onHome} /></Group>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, gap: 3 },
  sky: { position: 'absolute', top: 0, left: 0, right: 0, height: '50%' },
  column: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  hello: { paddingHorizontal: 22 },
  greeting: { fontSize: 17, lineHeight: 23 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: TOUCH },
  titleText: { ...HEADING, fontSize: 32, lineHeight: 42, letterSpacing: -0.5, flexShrink: 1 },
  page: { paddingHorizontal: 14, gap: 14 },
  card: { borderRadius: 32, padding: 20, gap: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  heading: { ...HEADING, fontSize: 20, lineHeight: 27 },
  section: { paddingHorizontal: 6, paddingTop: 6 },
  body: { fontSize: 16, lineHeight: 22 },
  homeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20 },
  button: { minHeight: 50, borderRadius: 25, paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  questions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  question: { flexGrow: 1, flexBasis: '45%', minHeight: 124, borderRadius: 28, padding: 16, gap: 14, justifyContent: 'space-between' },
  wide: { flexBasis: '100%', minHeight: 0 },
  questionText: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
});
