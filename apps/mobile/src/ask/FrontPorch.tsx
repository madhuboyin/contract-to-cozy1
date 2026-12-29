import { useQuery } from '@tanstack/react-query';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../services';
import { useOnline } from '../state/connection';
import { TOUCH, useTheme } from '../ui/theme';

const FALLBACK_PROMPTS = [
  'What maintenance is coming up?',
  'What should I take care of first?',
  'What warranties do I have?',
];

/** Greeting and starter prompts shown before the first question of a conversation. */
export function FrontPorch({ firstName, propertyId, homeName, onPrompt }: {
  firstName: string; propertyId: string; homeName: string; onPrompt(message: string): void;
}) {
  const theme = useTheme();
  const online = useOnline();
  const concierge = useQuery({ queryKey: ['concierge-home', propertyId], queryFn: ({ signal }) => api.ask.conciergeHome(propertyId, signal) });
  const featured = concierge.data?.featuredPrompts?.map(p => p.question) ?? [];
  const suggested = concierge.data?.suggestedQuestions ?? [];
  const prompts = [...new Set([...featured, ...suggested])].slice(0, 5);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <View style={styles.wrap}>
      <Text accessibilityRole="header" style={[styles.greeting, { color: theme.text }]}>{greeting}, {firstName}</Text>
      <Text style={[styles.body, { color: theme.muted }]}>Ask anything about {homeName}.</Text>
      <View style={styles.prompts}>
        {(prompts.length ? prompts : FALLBACK_PROMPTS).map(prompt => (
          <Pressable key={prompt} accessibilityRole="button" accessibilityHint="Asks this" disabled={!online} accessibilityState={{ disabled: !online }} onPress={() => onPrompt(prompt)}
            style={[styles.prompt, { borderColor: theme.control, backgroundColor: theme.surface, opacity: online ? 1 : 0.5 }]}>
            <Text style={[styles.body, { color: theme.text }]}>{prompt}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10, paddingBottom: 12 },
  greeting: { fontSize: 26, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22 },
  prompts: { gap: 8, marginTop: 6 },
  prompt: { minHeight: TOUCH, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, justifyContent: 'center' },
});
