import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Keyboard, KeyboardAvoidingView, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useInsets } from './insets';
import { useReducedMotion } from './motion';
import { useTheme } from './theme';

/**
 * Opens and closes a sheet. `close(after)` runs `after` once the sheet is really gone: iOS drops a camera, picker or
 * alert that is presented while another screen is still leaving.
 */
export function useSheet() {
  const [visible, setVisible] = useState(false);
  const after = useRef<(() => void) | null>(null);
  return {
    visible,
    open: () => { Keyboard.dismiss(); after.current = null; setVisible(true); },
    close: (then?: () => void) => { after.current = then ?? null; setVisible(false); },
    onClosed: () => { const run = after.current; after.current = null; run?.(); },
  };
}

/** A card that rises from the bottom. Closed by its grabber, a tap outside, a swipe down, Android back or VoiceOver's escape. */
export function Sheet({ sheet, label, page, top, children }: {
  sheet: ReturnType<typeof useSheet>; label: string; children: ReactNode;
  /** Which of the sheet's own screens is showing: another one starts at its top. */
  page?: string;
  /** Stays above what scrolls. */
  top?: ReactNode;
}) {
  const theme = useTheme();
  const insets = useInsets();
  const reduced = useReducedMotion();
  const { height } = useWindowDimensions();
  const [shown, setShown] = useState(false);
  const offset = useRef(new Animated.Value(1)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const current = useRef(sheet);
  current.current = sheet;
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { visible } = sheet;

  const gone = () => {
    if (!leaving.current) return;
    clearTimeout(leaving.current);
    leaving.current = null;
    current.current.onClosed();
  };
  useEffect(() => () => { if (leaving.current) clearTimeout(leaving.current); }, []);
  useEffect(() => {
    if (visible) { drag.setValue(0); setShown(true); }
    if (!visible && !shown) return;
    const move = visible && !reduced
      ? Animated.spring(offset, { toValue: 0, useNativeDriver: true, damping: 26, stiffness: 260, mass: 0.9 })
      : Animated.timing(offset, { toValue: visible ? 0 : 1, duration: reduced ? 0 : 170, useNativeDriver: true });
    move.start(({ finished }) => {
      if (!finished || visible) return;
      // iOS says when it has gone (onDismiss); the timer covers a dismissal it never reports.
      leaving.current = setTimeout(gone, Platform.OS === 'ios' ? 350 : 0);
      setShown(false);
    });
    return () => move.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 4,
    onPanResponderMove: (_, g) => drag.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_, g) => {
      if (g.dy > 90 || g.vy > 0.8) current.current.close();
      else Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start();
    },
    onPanResponderTerminate: () => Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start(),
  })).current;

  const close = () => sheet.close();
  return (
    <Modal visible={shown} transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={close} onDismiss={gone}>
      <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'android' ? 'padding' : undefined} pointerEvents={visible ? 'auto' : 'none'} accessibilityViewIsModal onAccessibilityEscape={close}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.shade, opacity: offset.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}>
          <Pressable accessible={false} importantForAccessibility="no" style={styles.fill} onPress={close} />
        </Animated.View>
        <Animated.View accessibilityLabel={label} style={[styles.card, {
          backgroundColor: theme.surface, maxHeight: height * 0.86, marginBottom: Math.max(8, insets.bottom - 20),
          transform: [{ translateY: Animated.add(offset.interpolate({ inputRange: [0, 1], outputRange: [0, height] }), drag) }],
        }]}>
          <View {...pan.panHandlers}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={close} style={styles.grabArea}>
              <View style={[styles.grabber, { backgroundColor: theme.control }]} />
            </Pressable>
          </View>
          {top ? <View style={styles.top}>{top}</View> : null}
          <ScrollView key={page} bounces={false} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>{children}</ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  card: { marginHorizontal: 8, borderRadius: 36, overflow: 'hidden', alignSelf: 'center', width: '96%', maxWidth: 560 },
  grabArea: { height: 32, alignItems: 'center', paddingTop: 10 },
  grabber: { width: 38, height: 5, borderRadius: 3, opacity: 0.6 },
  top: { paddingHorizontal: 20, paddingBottom: 6 },
  content: { paddingHorizontal: 20, paddingBottom: 22, gap: 16 },
});
