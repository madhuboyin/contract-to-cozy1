import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useTheme, type Theme } from './theme';

type Colors = Theme['scene'];
type Art = { match: RegExp; tint: number; draw(c: Colors): ReactNode };

const ART: Art[] = [
  { match: /^whole home$/, tint: 5, draw: c => <>
    <Path d="M0 84V72c40-10 100-10 142 0v12z" fill={c.nearHill} /><Rect x={88} y={18} width={9} height={24} fill={c.wallShade} />
    <Path d="M38 42h66v36H38z" fill={c.wall} /><Path d="M28 46L71 12l43 34-5 6-38-30-38 30z" fill={c.roof} />
    <Path d="M64 78V60a7 7 0 0 1 14 0v18z" fill={c.door} /><Rect x={45} y={53} width={13} height={12} rx={2} fill={c.window} /><Rect x={84} y={53} width={13} height={12} rx={2} fill={c.window} /></> },
  { match: /kitchen|pantry/, tint: 1, draw: c => <>
    <Rect x={16} y={14} width={30} height={66} rx={3} fill={c.wall} /><Path d="M16 40h30M40 24v8M40 48v10" stroke={c.wallShade} strokeWidth={3} />
    <Rect x={52} y={48} width={78} height={32} fill={c.roof} /><Rect x={50} y={44} width={82} height={6} rx={2} fill={c.wall} />
    <Path d="M78 48v32M104 48v32" stroke={c.nearHill} strokeWidth={2} /><Path d="M84 44V34h14v10z" fill={c.door} />
    <Path d="M98 37h8" stroke={c.door} strokeWidth={4} /><Rect x={60} y={14} width={62} height={14} rx={2} fill={c.nearHill} /></> },
  { match: /living|family|den|lounge|great/, tint: 0, draw: c => <>
    <Rect x={24} y={40} width={94} height={30} rx={8} fill={c.roof} /><Rect x={14} y={50} width={22} height={26} rx={8} fill={c.nearHill} />
    <Rect x={106} y={50} width={22} height={26} rx={8} fill={c.nearHill} /><Rect x={34} y={56} width={74} height={16} rx={4} fill={c.nearHill} />
    <Rect x={42} y={44} width={18} height={16} rx={4} fill={c.door} /><Rect x={54} y={10} width={36} height={22} rx={2} fill={c.wall} />
    <Path d="M57 29l10-10 8 8 5-5 7 7z" fill={c.farHill} /></> },
  { match: /bed|nursery|guest/, tint: 3, draw: c => <>
    <Rect x={20} y={24} width={10} height={56} rx={3} fill={c.door} /><Rect x={24} y={52} width={100} height={20} rx={6} fill={c.wall} />
    <Path d="M56 48h62a8 8 0 0 1 8 8v16H56z" fill={c.roof} /><Rect x={32} y={42} width={26} height={14} rx={6} fill={c.window} />
    <Path d="M120 72v8M34 72v8" stroke={c.door} strokeWidth={5} /></> },
  { match: /office|study|library/, tint: 4, draw: c => <>
    <Rect x={22} y={56} width={100} height={6} rx={2} fill={c.door} /><Path d="M30 62v20M114 62v20" stroke={c.door} strokeWidth={5} />
    <Rect x={50} y={22} width={46} height={28} rx={3} fill={c.roof} /><Rect x={54} y={26} width={38} height={20} fill={c.skyBottom} />
    <Path d="M73 50v6" stroke={c.roof} strokeWidth={5} /><Path d="M106 56V38l-8-10" stroke={c.nearHill} strokeWidth={4} fill="none" />
    <Path d="M88 32l10-8 6 10z" fill={c.window} /></> },
  { match: /garage|carport|workshop/, tint: 5, draw: c => <>
    <Path d="M12 80V34l59-20 59 20v46z" fill={c.wall} /><Path d="M8 36l63-22 63 22" fill="none" stroke={c.roof} strokeWidth={6} />
    <Rect x={28} y={42} width={86} height={38} fill={c.wallShade} /><Path d="M40 66l8-14h46l8 14h6v14H34V66z" fill={c.door} />
    <Path d="M52 56h38l5 10H47z" fill={c.skyTop} /><Circle cx={48} cy={79} r={5} fill={c.roof} /><Circle cx={94} cy={79} r={5} fill={c.roof} /></> },
  { match: /bath|powder|shower|toilet/, tint: 0, draw: c => <>
    <Path d="M20 48h102v10a18 18 0 0 1-18 18H38a18 18 0 0 1-18-18z" fill={c.wall} /><Rect x={14} y={44} width={114} height={7} rx={3} fill={c.wallShade} />
    <Path d="M34 44V24a8 8 0 0 1 16 0" stroke={c.roof} strokeWidth={5} fill="none" /><Path d="M36 76v6M106 76v6" stroke={c.door} strokeWidth={5} />
    <Circle cx={84} cy={38} r={7} fill={c.skyTop} /><Circle cx={98} cy={33} r={9} fill={c.skyTop} /></> },
  { match: /laundry|mud/, tint: 1, draw: c => <>
    <Rect x={22} y={22} width={44} height={58} rx={4} fill={c.wall} /><Circle cx={44} cy={55} r={14} fill={c.nearHill} /><Circle cx={44} cy={55} r={8} fill={c.skyTop} />
    <Rect x={74} y={22} width={44} height={58} rx={4} fill={c.wallShade} /><Circle cx={96} cy={55} r={14} fill={c.roof} /><Circle cx={96} cy={55} r={8} fill={c.window} />
    <Path d="M30 31h12M82 31h12" stroke={c.door} strokeWidth={4} /></> },
  { match: /yard|patio|deck|porch|garden|outdoor|exterior/, tint: 2, draw: c => <>
    <Path d="M0 84V66c30-14 80-14 142 0v18z" fill={c.nearHill} /><Rect x={29} y={42} width={6} height={28} fill={c.door} /><Circle cx={32} cy={32} r={20} fill={c.roof} />
    <Path d="M74 52h48M78 64h40M82 52v24M114 52v24" stroke={c.door} strokeWidth={5} /></> },
  // Where a room is, not what it is for: only when nothing above says more ("Basement laundry").
  { match: /utility|basement|attic|cellar|stair|crawl/, tint: 2, draw: c => <>
    <Path d="M14 80V66h16V54h16V42h16V30h16V18h14v62z" fill={c.wallShade} /><Path d="M14 66h16M30 54h16M46 42h16M62 30h16" stroke={c.wall} strokeWidth={4} />
    <Rect x={98} y={34} width={28} height={46} rx={10} fill={c.roof} /><Rect x={106} y={58} width={12} height={10} rx={2} fill={c.window} />
    <Path d="M106 34V20M118 34V20" stroke={c.door} strokeWidth={4} /></> },
];
const OTHER: Art = { match: /./, tint: 4, draw: c => <>
  <Rect x={24} y={14} width={44} height={44} rx={3} fill={c.wall} /><Rect x={29} y={19} width={34} height={34} fill={c.skyTop} /><Path d="M46 19v34M29 36h34" stroke={c.wall} strokeWidth={3} />
  <Path d="M100 60c-14-10-14-30-6-38 6 8 8 22 6 38zM100 60c4-16 10-24 22-26 0 14-8 24-22 26z" fill={c.nearHill} /><Path d="M88 60h24l-4 22H92z" fill={c.door} /></> };

/** A drawing of the kind of room it is recorded as, or else of what its name says. */
export function RoomArt({ name, kind, height = 106, width = 142 }: { name: string; /** Its recorded type, in words. */ kind?: string; height?: number; /** Of the drawing; it keeps its shape. */ width?: number }) {
  const theme = useTheme();
  const drawing = (words?: string) => ART.find(a => a.match.test((words ?? '').toLowerCase()));
  const art = drawing(kind) ?? drawing(name) ?? OTHER;
  return (
    <View style={[styles.wrap, { height, backgroundColor: theme.tints[art.tint].bg }]}>
      <Svg width={width} height={(width * 84) / 142} viewBox="0 0 142 84">{art.draw(theme.scene)}</Svg>
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { alignItems: 'center', justifyContent: 'flex-end' } });
