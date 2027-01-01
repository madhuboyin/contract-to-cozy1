import { StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { sceneLook } from './sceneLook';
import { useTheme } from './theme';

export function useSceneLook(state?: string | null) {
  const theme = useTheme();
  return sceneLook(useColorScheme() === 'dark' ? 'dark' : 'light', theme.scene, new Date(), state);
}

const STARS = [[38, 40], [92, 18], [150, 52], [214, 14], [262, 46], [360, 84], [24, 96], [300, 92]];

/** The home, drawn under the sky of this hour and on the ground of this season; `small` draws the house smaller on the same ground. Decorative. */
export function HomeScene({ height, state, small }: { height: number; state?: string | null; small?: boolean }) {
  const c = useSceneLook(state);
  const { width } = useWindowDimensions();
  const wide = width > 500;
  // The drawing keeps its shape at the bottom; plain sky fills what is above it.
  const drawn = Math.min(height, Math.round(width * 320 / 390));
  const skyAndHills = (
    <>
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={c.skyTop} /><Stop offset="1" stopColor={c.skyBottom} /></LinearGradient>
      </Defs>
      <Rect width={390} height={320} fill="url(#sky)" />
      <Path d="M0 172C70 116 150 136 220 162S340 126 390 152V320H0z" fill={c.farHill} />
      <Path d="M0 226C90 196 200 210 390 204V320H0z" fill={c.nearHill} />
    </>
  );
  const landmarks = (
    <>
      {c.stars ? STARS.map(([x, y]) => <Circle key={x} cx={x} cy={y} r={1.6} fill={c.sun} opacity={0.9} />) : null}
      {/* Low beside the house: the sky above it is where the home's name is, which can be as wide as the screen. */}
      <Circle cx={small ? 360 : 354} cy={small ? 141 : 84} r={small ? 16 : 18} fill={c.sun} />
      <G transform={small ? 'translate(191 108) scale(0.9)' : 'translate(158 46) scale(1.32)'}>
        <Rect x={112} y={22} width={16} height={42} fill={c.wallShade} />
        <Path d="M14 72h132v76H14z" fill={c.wall} />
        <Path d="M104 72h42v76h-42z" fill={c.wallShade} />
        <Path d="M0 76L80 14l80 62-8 8L80 30 8 84z" fill={c.roof} />
        {c.snow ? <Path d="M0 76L80 14l80 62-5 3L80 23 5 79z" fill={c.snow} /> : null}
        <Path d="M80 30l58 45H22z" fill={c.wall} />
        <Path d="M80 30l58 45h-34V49z" fill={c.wallShade} />
        <Rect x={70} y={48} width={20} height={18} rx={2} fill={c.window} />
        <Path d="M80 48v18M70 57h20" stroke={c.roof} strokeWidth={2} />
        <Rect x={28} y={92} width={30} height={28} rx={3} fill={c.window} />
        <Path d="M43 92v28M28 106h30" stroke={c.roof} strokeWidth={2.5} />
        <Path d="M70 148V104a10 10 0 0 1 20 0v44z" fill={c.door} />
        <Circle cx={86} cy={126} r={1.8} fill={c.wall} />
        <Rect x={110} y={92} width={26} height={28} rx={3} fill={c.window} />
        <Path d="M123 92v28M110 106h26" stroke={c.roof} strokeWidth={2.5} />
        <Path d="M62 148h36l16 40H40z" fill={c.wallShade} />
      </G>
      <G transform={small ? 'translate(120 157) scale(0.95)' : 'translate(66 132) scale(1.35)'}>
        <Rect x={17} y={34} width={6} height={30} fill={c.door} />
        <Ellipse cx={20} cy={22} rx={20} ry={26} fill={c.tree} />
        <Path d="M20-4a20 26 0 0 1 0 52z" fill={c.treeShade} />
        {c.snow ? <Path d="M3 8C8-8 32-8 37 8 31 3 27 11 20 6 13 11 9 3 3 8z" fill={c.snow} /> : null}
      </G>
    </>
  );
  return (
    <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.scene, { height, backgroundColor: c.skyTop }]}>
      {wide ? (
        <>
          <Svg width="100%" height={drawn} viewBox="0 0 390 320" preserveAspectRatio="none">
            {skyAndHills}
          </Svg>
          <Svg width="100%" height={drawn} viewBox="0 0 390 320" preserveAspectRatio="xMidYMax meet" style={styles.landmarks}>
            {landmarks}
          </Svg>
        </>
      ) : (
        <Svg width="100%" height={drawn} viewBox="0 0 390 320" preserveAspectRatio="xMidYMax slice">
          {skyAndHills}
          {landmarks}
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  scene: { position: 'absolute', top: 0, left: 0, right: 0, justifyContent: 'flex-end', overflow: 'hidden' },
  landmarks: { position: 'absolute', bottom: 0, left: 0, right: 0 },
});
