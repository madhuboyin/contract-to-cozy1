import { useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput,
  View, type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HomeScene } from './HomeScene';
import { Glass } from './Glass';
import { Icon } from './Icon';
import { useInsets } from './insets';
import { Tap } from './Tap';
import { HEADING, TOUCH, useTheme } from './theme';

/** `onBack` stays above the content, so it is in reach however long the screen is. `scene` opens with the drawn home. */
export function Screen({ children, scroll = true, onBack, title, scene }: { children: ReactNode; scroll?: boolean; onBack?: () => void; title?: string; scene?: boolean | 'compact' }) {
  const theme = useTheme();
  const insets = useInsets();
  const compactScene = scene === 'compact';
  // A scrolling page runs to the bottom edge of the phone, under the home bar, instead of stopping in a hard line above it.
  const body = scroll ? (
    <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
      {scene ? <View style={[styles.scene, compactScene && styles.sceneCompact]}><HomeScene height={compactScene ? 200 : 274} /></View> : null}
      <View style={styles.content}>{children}</View>
    </ScrollView>
  ) : <View style={[styles.fill, styles.content]}>{children}</View>;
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

export function Notice({ children, tone = 'info', action }: { children: ReactNode; tone?: 'info' | 'error' | 'success'; action?: { label: string; onPress: () => void } }) {
  const theme = useTheme();
  const palette = tone === 'error' ? theme.tints[1] : tone === 'success' ? theme.tints[2] : theme.tints[0];
  return (
    <View accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: palette.bg }]}>
      <View style={styles.noticeIcon}>
        <Icon name={tone === 'error' ? 'alert' : tone === 'success' ? 'check' : 'info'} color={palette.fg} size={20} />
      </View>
      <View style={styles.noticeBody}>
        <Text style={[styles.noticeText, { color: palette.fg }]}>{children}</Text>
        {action ? (
          <Pressable accessibilityRole="button" onPress={action.onPress} style={styles.noticeAction}>
            <Text style={[styles.noticeActionText, { color: palette.fg }]}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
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
export function Field({
  label, labelRight, error, passwordToggle, inputRef, containerStyle, style, secureTextEntry, onFocus, onBlur, ...props
}: TextInputProps & {
  label: string;
  labelRight?: ReactNode;
  error?: string | null;
  passwordToggle?: boolean;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
  containerStyle?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const borderColor = error ? theme.critical : focused ? theme.brand : theme.control;
  const borderWidth = focused || error ? 1.75 : 1;

  return (
    <View style={[styles.field, containerStyle]}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: theme.text }]}>{label}</Text>
        {labelRight}
      </View>
      <View style={[styles.inputWrap, { borderColor, borderWidth, backgroundColor: theme.surface }]}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          placeholderTextColor={theme.muted}
          secureTextEntry={passwordToggle ? !revealed : secureTextEntry}
          onFocus={e => { setFocused(true); onFocus?.(e); }}
          onBlur={e => { setFocused(false); onBlur?.(e); }}
          style={[styles.inputInner, { color: theme.text }, style]}
          {...props}
        />
        {passwordToggle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
            onPress={() => setRevealed(r => !r)}
            hitSlop={6}
            style={styles.eyeBtn}
          >
            <Icon name={revealed ? 'eyeOff' : 'eye'} size={20} color={theme.muted} />
          </Pressable>
        ) : null}
      </View>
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
  sceneCompact: { height: 200, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  fill: { flex: 1 },
  scroll: { padding: 20, gap: 14, flexGrow: 1 },
  content: { width: '100%', maxWidth: 520, alignSelf: 'center', gap: 14 },
  title: { ...HEADING, fontSize: 28, lineHeight: 36 },
  body: { fontSize: 16, lineHeight: 22 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderRadius: 16, padding: 14 },
  noticeIcon: { marginTop: 1 },
  noticeBody: { flex: 1, gap: 6 },
  noticeText: { fontSize: 15, lineHeight: 21, fontWeight: '500' },
  noticeAction: { alignSelf: 'flex-start', paddingVertical: 4 },
  noticeActionText: { fontSize: 15, fontWeight: '700', textDecorationLine: 'underline' },
  button: { minHeight: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  field: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  label: { fontSize: 15, fontWeight: '600' },
  inputWrap: { minHeight: 52, borderRadius: 16, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  inputInner: { flex: 1, minHeight: 48, fontSize: 16, paddingLeft: 14, paddingRight: 8 },
  eyeBtn: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  error: { fontSize: 14 },
});
