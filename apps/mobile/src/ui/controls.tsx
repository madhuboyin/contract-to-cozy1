import type { ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TOUCH, useTheme } from './theme';

/** `onBack` stays above the content, so it is in reach however long the screen is. */
export function Screen({ children, scroll = true, onBack }: { children: ReactNode; scroll?: boolean; onBack?: () => void }) {
  const theme = useTheme();
  const body = scroll ? (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  ) : <View style={styles.fill}>{children}</View>;
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: theme.background }]} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {onBack ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={styles.back}>
            <Text style={[styles.body, { color: theme.brand, fontWeight: '600' }]}>‹ Back</Text>
          </Pressable>
        ) : null}
        {body}
      </KeyboardAvoidingView>
    </SafeAreaView>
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
    <View accessibilityLiveRegion="polite" style={[styles.notice, { borderColor: color }]}>
      <Text style={[styles.body, { color }]}>{children}</Text>
    </View>
  );
}

export function Button({ label, onPress, kind = 'primary', disabled, busy, accessibilityHint }: {
  label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'quiet' | 'danger';
  disabled?: boolean; busy?: boolean; accessibilityHint?: string;
}) {
  const theme = useTheme();
  const filled = kind === 'primary' || kind === 'danger';
  const background = kind === 'primary' ? theme.brand : kind === 'danger' ? theme.critical : 'transparent';
  const color = filled ? theme.brandText : kind === 'quiet' ? theme.brand : theme.text;
  const inactive = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, borderColor: kind === 'secondary' ? theme.control : background, opacity: inactive ? 0.55 : pressed ? 0.8 : 1 },
        kind === 'quiet' && styles.quiet,
      ]}
    >
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, { color }]}>{label}</Text>}
    </Pressable>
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
  back: { minHeight: TOUCH, minWidth: TOUCH, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 20 },
  fill: { flex: 1 },
  scroll: { padding: 20, gap: 14, flexGrow: 1 },
  title: { fontSize: 26, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 22 },
  notice: { borderWidth: 1, borderRadius: 10, padding: 12 },
  button: { minHeight: TOUCH, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  quiet: { borderWidth: 0 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  field: { gap: 6 },
  label: { fontSize: 15, fontWeight: '600' },
  input: { minHeight: TOUCH, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, fontSize: 16 },
  error: { fontSize: 14 },
});
