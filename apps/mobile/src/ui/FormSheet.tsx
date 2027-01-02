import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInsets, useKeyboardOpen } from './insets';
import type { FormPage } from './jumpTo';
import { useReducedMotion } from './motion';
import { HEADING, TOUCH, useTheme } from './theme';

/**
 * A form that fills the screen: Cancel and its one title at the top, the step that saves it always in view at the bottom,
 * above the keyboard. Swiping it down puts it aside; whoever renders it keeps what was typed.
 */
export function FormSheet({ visible, title, step, cancelLabel = 'Cancel', onCancel, onAside, footer, page, pinned, children }: {
  visible: boolean; title: string; step?: { at: number; of: number } | null; cancelLabel?: string; onCancel(): void; onAside(): void; footer: ReactNode; children: ReactNode;
  /** Stays in view above the fields as they scroll. */
  pinned?: ReactNode;
  /** Lets whoever renders it scroll to one of its fields. */
  page?: FormPage;
}) {
  const theme = useTheme();
  const insets = useInsets();
  const typing = useKeyboardOpen();
  const reduced = useReducedMotion();
  const { height } = useWindowDimensions();
  // An iOS sheet starts below the top of the screen, so the keyboard covers less of it than of the screen.
  const [own, setOwn] = useState(height);
  useEffect(() => { if (!visible) setOwn(height); }, [visible, height]);
  return (
    <Modal visible={visible} animationType={reduced ? 'none' : 'slide'} presentationStyle="pageSheet" statusBarTranslucent navigationBarTranslucent onRequestClose={onAside}>
      <View style={[styles.fill, { backgroundColor: theme.background }]} onLayout={e => setOwn(e.nativeEvent.layout.height)} onAccessibilityEscape={onAside}>
        <SafeAreaView edges={['top', 'left', 'right']} style={styles.fill}>
          <KeyboardAvoidingView style={styles.fill} behavior="padding" keyboardVerticalOffset={Platform.OS === 'ios' ? Math.max(0, height - own) : 0}>
            <View style={[styles.header, { borderColor: theme.border }]}>
              <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={6} style={({ pressed }) => [styles.cancel, { opacity: pressed ? 0.6 : 1 }]}>
                <Text maxFontSizeMultiplier={1.4} style={[styles.cancelText, { color: theme.brand }]}>{cancelLabel}</Text>
              </Pressable>
              <Text accessibilityRole="header" numberOfLines={3} maxFontSizeMultiplier={1.6} style={[styles.title, { color: theme.text }]}>{title}</Text>
              <View style={styles.side}>{step ? <Text accessibilityLabel={`Step ${step.at} of ${step.of}`} maxFontSizeMultiplier={1.4} style={[styles.step, { color: theme.muted }]}>{step.at} of {step.of}</Text> : null}</View>
            </View>
            {pinned}
            <ScrollView ref={page?.scroll} testID="form-sheet" style={styles.fill} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"><View ref={page?.content} collapsable={false} style={styles.content}>{children}</View></ScrollView>
            <View style={[styles.footer, { borderColor: theme.border, backgroundColor: theme.surface, paddingBottom: typing ? 10 : Math.max(insets.bottom, 14) }]}>{footer}</View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  cancel: { minHeight: TOUCH, minWidth: 64, justifyContent: 'center' },
  cancelText: { fontSize: 17 },
  side: { minWidth: 64 },
  step: { fontSize: 14, textAlign: 'right' },
  title: { ...HEADING, flex: 1, textAlign: 'center', fontSize: 17, lineHeight: 23 },
  content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 28, gap: 14 },
  footer: { gap: 6, paddingHorizontal: 20, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
});
