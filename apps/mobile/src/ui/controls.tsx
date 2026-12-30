import type { ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HomeScene } from './HomeScene';
import { Glass } from './Glass';
import { Icon } from './Icon';
import { useInsets } from './insets';
import { Tap } from './Tap';
import { HEADING, TOUCH, useTheme } from './theme';

/** `onBack` stays above the content, so it is in reach however long the screen is. `scene` opens with the drawn home. */
export function Screen({ children, scroll = true, onBack, title, scene }: { children: ReactNode; scroll?: boolean; onBack?: () => void; title?: string; scene?: boolean }) {
  const theme = useTheme();
  const insets = useInsets();
  // A scrolling page runs to the bottom edge of the phone, under the home bar, instead of stopping in a hard line above it.
  const body = scroll ? (
    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
      {scene ? <View style={styles.scene}><HomeScene height={320} /></View> : null}
      {children}
    </ScrollView>
  ) : <View style={styles.fill}>{children}</View>;
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]} edges={[...(scene ? [] : ['top'] as const), ...(scroll ? [] : ['bottom'] as const), 'left', 'right']}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {onBack ? (
          <View style={styles.bar}>
            <RoundButton icon="back" label="Back" onPress={onBack} />
            {title ? <Text accessibilityRole="header" numberOfLines={1} style={[styles.barTitle, { color: theme.text }]}>{title}</Text> : null}
            <View style={styles.barEnd} />
          </View>
        ) : null}
        {body}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** A floating icon button. */
export function RoundButton({ icon, label, onPress }: { icon: React.ComponentProps<typeof Icon>['name']; label: string; onPress: () => void }) {
  return (
    <Tap accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => (pressed ? styles.pressed : null)}>
      <Glass style={styles.round}><Icon name={icon} /></Glass>
    </Tap>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{children}</Text>;
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: object }) {
  const theme = useTheme();
  return <Text style={[styles.body, { color: muted ? theme.muted : theme.text }, style]}>{children}</Text>;
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' | 'success' }) {
  const theme = useTheme();
  const color = tone === 'error' ? theme.critical : tone === 'success' ? theme.positive : theme.info;
  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: theme.surface }]}>
      <Icon name={tone === 'error' ? 'alert' : tone === 'success' ? 'check' : 'info'} color={color} />
      <Text style={[styles.body, styles.noticeText, { color }]}>{children}</Text>
    </View>
  );
}

export function Button({ label, onPress, kind = 'primary', disabled, busy, accessibilityHint }: {
  label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'quiet' | 'danger';
  disabled?: boolean; busy?: boolean; accessibilityHint?: string;
}) {
  const theme = useTheme();
  const filled = kind === 'primary' || kind === 'danger';
  const background = kind === 'primary' ? theme.brand : kind === 'danger' ? theme.critical : kind === 'secondary' ? theme.tint : 'transparent';
  const color = filled ? theme.brandText : kind === 'quiet' ? theme.brand : theme.onTint;
  const inactive = disabled || busy;
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: inactive ? 0.55 : pressed ? 0.8 : 1 },
      ]}
    >
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, { color }]}>{label}</Text>}
    </Tap>
  );
}

/** A query that failed and has nothing to show. It stays true while loading again (`isError` does not), so nothing jumps. */
export const didNotLoad = (query: { data: unknown; errorUpdateCount: number }) => query.data === undefined && query.errorUpdateCount > 0;

/** Something on the screen didn't load: say what, and offer to load it again. */
export function LoadFailed({ message, busy, onRetry }: { message: string; busy: boolean; onRetry: () => void }) {
  return (
    <View style={{ gap: 8 }}>
      <Notice tone="error">{message}</Notice>
      <Button label="Try again" kind="secondary" busy={busy} accessibilityHint={message} onPress={onRetry} />
    </View>
  );
}

// React 19 passes `ref` as an ordinary prop, so Field needs no forwardRef.
export function Field({ label, error, style, ...props }: TextInputProps & { label: string; error?: string | null }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.muted}
        style={[styles.input, { color: theme.text, borderColor: error ? theme.critical : theme.control, backgroundColor: theme.surface }, style]}
        {...props}
      />
      {error ? <Text accessibilityLiveRegion="polite" style={[styles.error, { color: theme.critical }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 6 },
  barTitle: { ...HEADING, flex: 1, textAlign: 'center', fontSize: 17 },
  barEnd: { width: TOUCH },
  round: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  scene: { height: 274, marginHorizontal: -20, marginTop: -20, marginBottom: 6, borderBottomLeftRadius: 36, borderBottomRightRadius: 36, overflow: 'hidden' },
  fill: { flex: 1 },
  scroll: { padding: 20, gap: 14, flexGrow: 1 },
  title: { ...HEADING, fontSize: 28, lineHeight: 36 },
  body: { fontSize: 16, lineHeight: 22 },
  notice: { flexDirection: 'row', gap: 10, borderRadius: 20, padding: 14 },
  noticeText: { flex: 1 },
  button: { minHeight: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  field: { gap: 6 },
  label: { fontSize: 15, fontWeight: '600' },
  input: { minHeight: 52, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, fontSize: 16 },
  error: { fontSize: 14 },
});
