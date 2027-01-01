import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from './theme';

const circle = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0z`;
const box = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;

// One 24-point stroke set for the whole app.
const PATHS = {
  history: circle(12, 12, 9) + 'M12 7v5l3 2',
  plus: 'M12 5v14M5 12h14',
  mic: box(9, 3, 6, 11, 3) + 'M5 11a7 7 0 0 0 14 0M12 18v3',
  stop: box(7, 7, 10, 10, 2),
  send: 'M12 19V5M6 11l6-6 6 6',
  next: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  back: 'M15 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  search: circle(11, 11, 7) + 'M20 20l-4-4',
  filter: box(4, 5, 16, 14, 2) + 'M8 5v14M12 5v14M16 5v14',
  flame: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 1-3-1-5 1-9z',
  fan: circle(12, 12, 2) + 'M12 10c-3-6 3-8 4-5s-2 4-4 5zM14 12c6-3 8 3 5 4s-4-2-5-4zM12 14c3 6-3 8-4 5s2-4 4-5zM10 12c-6 3-8-3-5-4s4 2 5 4z',
  window: box(5, 3, 14, 18, 1.5) + 'M12 3v18M5 12h14',
  washer: box(4, 3, 16, 18, 2) + circle(12, 13, 4.5) + 'M7.5 6.2h.01M11 6.2h5',
  fridge: box(6, 2.5, 12, 19, 2) + 'M6 10h12M9 6.5v1.5M9 13v3',
  stove: box(4, 3, 16, 18, 2) + 'M4 8h16M8 5.5h.01M12 5.5h.01M16 5.5h.01' + box(7, 11, 10, 7, 1),
  wrench: 'M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5L15 12l-3-3z',
  sofa: 'M5 12V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4M3 12a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3zM6 17v2M18 17v2',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4',
  mail: box(3, 5, 18, 14, 2) + 'M4 7l8 6 8-6',
  face: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9 15.5c2 1.3 4 1.3 6 0',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  document: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4z' + circle(12, 13, 3.5),
  turn: 'M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 3.5v5h-5',
  undo: 'M9 14L4 9l5-5M4 9h10a5.5 5.5 0 0 1 0 11h-3',
  crop: 'M7 3v14h14M3 7h14v14',
  photo: box(4, 4, 16, 16, 2) + 'M4 16l5-5 5 5 2-2 4 4',
  box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  calendar: box(4, 5, 16, 15, 2) + 'M4 10h16M8 3v4M16 3v4',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
  edit: 'M5 19l1-4L16 5l3 3L9 18z',
  archive: box(4, 4, 16, 5, 1) + 'M6 9v11h12V9M10 13h4',
  share: 'M12 15V4M8 8l4-4 4 4M6 12H5v8h14v-8h-1',
  phone: 'M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z',
  lock: box(5, 11, 14, 9, 2) + 'M8 11V8a4 4 0 0 1 8 0v3',
  eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z' + circle(12, 12, 3),
  eyeOff: 'M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.4 3.4M9.9 5.2A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C4.2 8.2 2 12 2 12s3.5 7 10 7c1.6 0 3.1-.4 4.4-1',
  signOut: 'M14 4H6v16h8M10 12h10M17 9l3 3-3 3',
  alert: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  info: circle(12, 12, 9) + 'M12 11v5M12 8h.01',
  money: circle(12, 12, 9) + 'M14.5 9c-.5-1-1.4-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2 0 2.8 5.2 1.7 5.2 4.5 0 1.2-1.1 2-2.7 2-1.3 0-2.3-.5-2.8-1.6M12 6v12',
  chart: 'M4 20h16M7 20v-6M12 20V6M17 20v-9',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  drop: 'M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z',
  leaf: 'M5 19c0-9 5-14 15-14 0 10-5 14-12 14M5 21c1-5 4-8 9-10',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  chat: 'M4 5h16v11H10l-4 4v-4H4z',
  explore: circle(12, 12, 9) + 'M15.5 8.5l-2 5-5 2 2-5z',
  paint: box(4, 4, 13, 5, 1.5) + 'M17 6h3v5h-8v3M10.5 14h3v6h-3z',
  grid: box(4, 4, 16, 16, 1.5) + 'M4 12h16M12 4v16',
  planks: box(4, 4, 16, 16, 1.5) + 'M4 9.3h16M4 14.6h16M10 4v5.3M15 9.3v5.3M8 14.6V20',
  counter: 'M3 8h18v3H3zM5 11v9h14v-9M12 11v9',
  cabinet: box(5, 3, 14, 18, 1) + 'M12 3v18M10 11v2M14 11v2',
  trim: 'M4 7h16M4 11h16M4 17h16',
  siding: box(4, 4, 16, 16, 1) + 'M4 8h16M4 12h16M4 16h16',
  door: 'M6 21V3h12v18M4 21h16M14.5 12h.01',
  waves: 'M3 8c3-4 6 4 9 0s6 4 9 0M3 15c3-4 6 4 9 0s6 4 9 0',
  compare: 'M12 4v16M8 20h8M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z',
} as const;

export type IconName = keyof typeof PATHS;

/** Always decorative: the control or text beside it carries the name. */
export function Icon({ name, size = 22, color, strokeWidth = 1.9 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  const theme = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? theme.text}
      strokeWidth={name === 'more' ? 3 : strokeWidth} strokeLinecap="round" strokeLinejoin="round" accessible={false}>
      <Path d={PATHS[name]} />
    </Svg>
  );
}

const TINT_OF: Partial<Record<IconName, number>> = {
  filter: 0, washer: 0, fridge: 0, stove: 0, mail: 0, window: 0, drop: 0, document: 0, flame: 1, wrench: 1, bell: 1, alert: 1, trash: 1, calendar: 2, leaf: 2, plus: 2, share: 2,
  money: 2, fan: 3, shield: 3, face: 3, archive: 3, history: 3, sofa: 4, lock: 4, box: 4, bolt: 4, paint: 4, home: 5, chat: 5,
};

export function iconTint(theme: ReturnType<typeof useTheme>, name: IconName) {
  return theme.tints[TINT_OF[name] ?? 5];
}

export function IconTile({ name, size = 42 }: { name: IconName; size?: number }) {
  const tint = iconTint(useTheme(), name);
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: size * 0.31, backgroundColor: tint.bg }]}>
      <Icon name={name} color={tint.fg} size={Math.round(size * 0.52)} />
    </View>
  );
}

const WORDS: Array<[RegExp, IconName]> = [
  [/\bemergenc|\b(earthquakes?|hazards?|wildfires?|floods?|storms?|tornado\w*|hurricanes?|urgency|pressure)\b/, 'alert'], [/\bfilters?\b/, 'filter'], [/\b(furnace|boiler|fireplace|chimney|hvac|heat(er|ing)?|fire|smoke|gas)\b/, 'flame'], [/\bfans?\b|\bvent/, 'fan'],
  [/\b(refrigerator|fridge|freezer)\b/, 'fridge'],
  [/\b(ovens?|ranges?|stoves?|cooktop|microwave)\b/, 'stove'],
  [/\b(washer|dryer|dishwasher|laundry|appliances?|dehumidifier)\b/, 'washer'], [/\bwindows?\b/, 'window'],
  [/\b(paint\w*|materials?|tile|flooring|grout|countertop|wallpaper)\b/, 'paint'],
  [/\b(timeline|history|log\s+an?\s+event)\b/, 'history'],
  [/\b(property\s+briefs?)\b/, 'share'],
  [/\b(water|gutters?|leaks?|plumbing|pipes?|sump|tanks?|humidity)\b/, 'drop'], [/\b(electric\w*|panel|energy|outlets?|solar|generator|exterior\s+and\s+utilities)\b/, 'bolt'],
  [/\blocation\b/, 'pin'],
  [/\bhome\s+systems?\b/, 'fan'],
  [/\b(lawn|yard|trees?|plants?|garden|season\w*|winter|spring|summer|fall)\b/, 'leaf'],
  [/\b(trash|recycl\w+|garbage|pickup)\b/, 'trash'],
  [/\balerts?\b/, 'bell'],
  [/\b(warrant\w+|insurance|coverage|covered|protect\w*|recalls?|safety|continuity|claims?)\b/, 'shield'],
  [/\b(roof\w*|attic|insulation|siding|driveway|garage|deck|foundation|exterior|structur\w*|property\s+details?)\b/, 'home'],
  [/\b(sell\w*|costs?|sav(e|ings?)|refinanc\w+|mortgage|tax\w*|budget\w*|spend\w*|money|price\w*|quotes?|expenses?|loans?|payments?|equity|dues|utilit(y|ies)|financ\w+)\b/, 'money'],
  [/\brooms?\b|\bkitchen\b|\bbedroom\b/, 'sofa'], [/\b(documents?|records?|files?|permits?|report)\b/, 'document'],
  [/\b(plan\w*|next|upcoming|schedule\w*|calendar|coming|months?|january|february|march|april|june|july|august|september|october|november|december)\b/, 'calendar'], [/\b(items?|inventory)\b/, 'box'],
  [/\b(internet|wi-?fi|broadband)\b/, 'explore'],
  [/\b(estimates?)\b/, 'chart'],
  [/\b(maintenance|repair\w*|replac\w+|tasks?|fix\w*|services?|inspect\w*|tune-?up|clean\w*|care|status\s+board)\b/, 'wrench'], [/\b(home|house|rent)\b/, 'home'],
];

/** A picture for a question or record, from its own words. It adds nothing the words don't say. */
export function iconFor(text: string, fallback: IconName = 'chat'): IconName {
  const words = text.toLowerCase();
  return WORDS.find(([pattern]) => pattern.test(words))?.[1] ?? fallback;
}

const styles = StyleSheet.create({ tile: { alignItems: 'center', justifyContent: 'center' } });
