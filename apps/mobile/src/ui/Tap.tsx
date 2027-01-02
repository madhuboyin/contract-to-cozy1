import { useRef, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, type GestureResponderEvent, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from './motion';

const Springy = Animated.createAnimatedComponent(Pressable);

/** A Pressable that gives under the finger and springs back. For buttons and cards; a row in a list only dims. */
export function Tap({ style, children, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>); children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const scale = useRef(new Animated.Value(1)).current;
  const to = (toValue: number) => {
    if (reduced) scale.setValue(1);
    else Animated.spring(scale, { toValue, useNativeDriver: true, damping: 18, stiffness: 360, mass: 0.55 }).start();
  };
  return (
    <Springy {...props}
      onPressIn={(event: GestureResponderEvent) => { setPressed(true); to(0.98); onPressIn?.(event); }}
      onPressOut={(event: GestureResponderEvent) => { setPressed(false); to(1); onPressOut?.(event); }}
      style={[StyleSheet.flatten(typeof style === 'function' ? style({ pressed }) : style), { transform: [{ scale }] }]}>
      {children}
    </Springy>
  );
}
