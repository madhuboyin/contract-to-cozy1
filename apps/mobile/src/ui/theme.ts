import { Platform, useColorScheme } from 'react-native';

// Contrast is measured in src/__tests__/contrast.test.ts: text colors reach 4.5:1 on every surface they sit on, and
// `control` (the outline of inputs and selected choices) reaches 3:1 (WCAG 1.4.11). `border` is decorative only.
export const light = {
  background: '#F6F5F1', surface: '#FFFFFF', text: '#16212B', muted: '#56626C', border: '#E3E0D7', control: '#827C70',
  brand: '#0A736A', brandText: '#FFFFFF', positive: '#17693B', caution: '#805000', critical: '#B3261E',
  info: '#1B568F', subtle: '#EFEDE6', onTint: '#0A5C55', tint: '#DDF1EE',
  hero: '#0A4F49', heroText: '#FFFFFF', heroMuted: '#BFE3DD', shade: 'rgba(16,28,30,0.42)', shadow: '#10302E',
  tints: [
    { bg: '#DCEBFA', fg: '#1B568F' }, { bg: '#FFE3DA', fg: '#A23C17' }, { bg: '#DDF0E1', fg: '#22653A' },
    { bg: '#E9E4FA', fg: '#54429B' }, { bg: '#FBEBC8', fg: '#7A4C00' }, { bg: '#DDF1EE', fg: '#0A5C55' },
  ],
  scene: {
    skyTop: '#A9DDD6', skyBottom: '#EAF4EA', sun: '#FFE9A8', farHill: '#8CC7AE', nearHill: '#5BA68F', wall: '#FFF9EE',
    wallShade: '#E9DEC9', roof: '#0B5C55', door: '#DE7F45', window: '#FFD680',
  },
};
export const dark: typeof light = {
  background: '#0E1514', surface: '#1A2322', text: '#EEF3F1', muted: '#A9B6B3', border: '#2B3735', control: '#788A86',
  brand: '#5FD0C3', brandText: '#06231F', positive: '#7DD3A6', caution: '#F0C27A', critical: '#FFA79C',
  info: '#A6D0F7', subtle: '#222D2B', onTint: '#A9E9E0', tint: '#173F3A',
  hero: '#12443F', heroText: '#FFFFFF', heroMuted: '#B5DAD4', shade: 'rgba(0,0,0,0.6)', shadow: '#000000',
  tints: [
    { bg: '#1B3347', fg: '#A6D0F7' }, { bg: '#46281E', fg: '#FFB59B' }, { bg: '#1D3A27', fg: '#A2DDB2' },
    { bg: '#302A4A', fg: '#CBBEFA' }, { bg: '#3D3015', fg: '#F2CB80' }, { bg: '#173F3A', fg: '#A9E9E0' },
  ],
  scene: {
    skyTop: '#0F2C38', skyBottom: '#1F5152', sun: '#E9EEE6', farHill: '#1E594F', nearHill: '#15433C', wall: '#D3CAB9',
    wallShade: '#A89E8B', roof: '#3B9A8C', door: '#B9683A', window: '#FFCF70',
  },
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

/** Minimum touch target in points (WCAG 2.5.5 / platform guidance). */
export const TOUCH = 44;

/** The heading face, built into the app. It has one weight: never add a fontWeight to it. */
export const HEADING = { fontFamily: 'Poppins-SemiBold', ...(Platform.OS === 'android' ? { includeFontPadding: false } : {}) } as const;

/** Aligned digits for currency, percentages, counts and dates (Copilot / Apple Wallet craft). */
export const NUMS = { fontVariant: ['tabular-nums'] as ('tabular-nums')[] } as const;

/** Lifts a card off the background. Decorative: the surface color already separates it. */
export const lift = (theme: Theme) => ({ shadowColor: theme.shadow, shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 1 });

export function toneColor(theme: Theme, tone?: string | null): string {
  switch (tone) {
    case 'POSITIVE': return theme.positive;
    case 'CAUTION': return theme.caution;
    case 'CRITICAL': case 'EMERGENCY': return theme.critical;
    case 'INFO': return theme.info;
    default: return theme.text;
  }
}
