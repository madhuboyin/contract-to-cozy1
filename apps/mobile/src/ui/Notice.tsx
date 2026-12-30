import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { lift, TOUCH, useTheme } from './theme';

/** Something that went wrong or is still open, on its own surface so nothing behind it shows through the words. */
export function Notice({ text, onClose, children }: { text: string; onClose?(): void; /** What can be done about it. */ children?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }, lift(theme)]}>
      <View style={styles.top}>
        <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.text }]}>{text}</Text>
        {onClose ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Close message" onPress={onClose} style={styles.close}>
            <Icon name="close" size={18} color={theme.muted} />
          </Pressable>
        ) : null}
      </View>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  text: { flex: 1, fontSize: 15, lineHeight: 21, paddingVertical: 4 },
  close: { width: TOUCH, height: TOUCH, marginTop: -7, marginRight: -12, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
