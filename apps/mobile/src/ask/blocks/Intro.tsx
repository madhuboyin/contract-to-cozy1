import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useTheme } from '../../ui/theme';

/** About three lines on a phone. */
const LONG = 150;

/** What a list says about itself. A long one starts as two lines, so the list is on screen; the rest is one tap away. A screen reader hears all of it. */
export function Intro({ text }: { text: string }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const words = [styles.text, { color: theme.muted }];
  if (text.length <= LONG) return <Text style={words}>{text}</Text>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={text} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} hitSlop={6}>
      <Text numberOfLines={open ? undefined : 2} style={words}>{text}</Text>
      <Text style={[styles.text, styles.more, { color: theme.brand }]}>{open ? 'Less' : 'More'}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({ text: { fontSize: 14, lineHeight: 19 }, more: { fontWeight: '600' } });
