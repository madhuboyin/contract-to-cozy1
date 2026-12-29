import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { lift, useTheme } from './theme';

const glass = isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** A floating control: the system's glass on iOS 26 and later (it follows Reduce Transparency), a solid surface elsewhere. */
export function Glass({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme();
  if (glass) return <GlassView glassEffectStyle="regular" style={style}>{children}</GlassView>;
  return <View style={[{ backgroundColor: theme.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border }, lift(theme), style]}>{children}</View>;
}

/** Lets the conversation fade out under the floating controls. */
export function Fade({ from }: { from: 'top' | 'bottom' }) {
  const { background } = useTheme();
  const [first, last] = from === 'top' ? [1, 0] : [0, 1];
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={'fade-' + from} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={background} stopOpacity={first} />
            <Stop offset="0.55" stopColor={background} stopOpacity={from === 'top' ? 0.9 : 1} />
            <Stop offset="1" stopColor={background} stopOpacity={last} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#fade-${from})`} />
      </Svg>
    </View>
  );
}
