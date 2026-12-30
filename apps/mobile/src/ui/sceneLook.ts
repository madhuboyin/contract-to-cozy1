import type { Theme } from './theme';

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type Hour = 'dawn' | 'day' | 'dusk' | 'night';

/** Seasons by calendar month: the homes are in the United States. */
export const seasonOf = (now: Date): Season => (['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'] as const)[now.getMonth()];
export const hourOf = (now: Date): Hour => { const h = now.getHours(); return h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 17 ? 'day' : h >= 17 && h < 20 ? 'dusk' : 'night'; };

/** Where winter usually passes without snow on the ground. A home whose state is not known gets none either. */
const NO_SNOW = new Set(['AL', 'AZ', 'CA', 'FL', 'GA', 'HI', 'LA', 'MS', 'NV', 'SC', 'TX', 'PR', 'VI', 'GU', 'AS', 'MP']);

type Colors = Theme['scene'];
/** The greeting is written on the sky: light skies stay light and dark ones dark (measured in contrast.test.ts). */
const SKY: Record<'light' | 'dark', Record<Hour, Pick<Colors, 'skyTop' | 'skyBottom' | 'sun'>>> = {
  light: {
    dawn: { skyTop: '#C9DDF0', skyBottom: '#FFE7D3', sun: '#FFD9A0' },
    day: { skyTop: '#A9DDD6', skyBottom: '#EAF4EA', sun: '#FFE9A8' },
    dusk: { skyTop: '#F3CFC0', skyBottom: '#FFE9CC', sun: '#FFB870' },
    night: { skyTop: '#C3CDEA', skyBottom: '#E7E4F3', sun: '#FFFBEA' },
  },
  dark: {
    dawn: { skyTop: '#1C2B45', skyBottom: '#4A3B4C', sun: '#F2C79A' },
    day: { skyTop: '#0F2C38', skyBottom: '#1F5152', sun: '#E9EEE6' },
    dusk: { skyTop: '#2A2440', skyBottom: '#5A3A41', sun: '#F0A772' },
    night: { skyTop: '#0B1A2C', skyBottom: '#17384A', sun: '#EEF0E4' },
  },
};
const LAND: Record<'light' | 'dark', Record<Season, { farHill: string; nearHill: string; tree: string; treeShade: string }>> = {
  light: {
    spring: { farHill: '#A3D3A0', nearHill: '#6FB37E', tree: '#F0B4C0', treeShade: '#E295A8' },
    summer: { farHill: '#8CC7AE', nearHill: '#5BA68F', tree: '#0B5C55', treeShade: '#5BA68F' },
    autumn: { farHill: '#D9C08A', nearHill: '#B79A5B', tree: '#C9652E', treeShade: '#E08A45' },
    winter: { farHill: '#BCD3CF', nearHill: '#8FB3AB', tree: '#4E7F78', treeShade: '#6F9C94' },
  },
  dark: {
    spring: { farHill: '#265B45', nearHill: '#1B4636', tree: '#A86A7C', treeShade: '#8A5365' },
    summer: { farHill: '#1E594F', nearHill: '#15433C', tree: '#3B9A8C', treeShade: '#15433C' },
    autumn: { farHill: '#5A4A2A', nearHill: '#43371F', tree: '#A8552A', treeShade: '#7F3F20' },
    winter: { farHill: '#34525A', nearHill: '#263F47', tree: '#4C7C78', treeShade: '#355C5A' },
  },
};

export type SceneLook = Colors & { tree: string; treeShade: string; stars: boolean; snow: string | null };

/** The drawn home as it would look outside now: this hour's sky over this season's ground. */
export function sceneLook(scheme: 'light' | 'dark', base: Colors, now: Date, state?: string | null): SceneLook {
  const season = seasonOf(now);
  const hour = hourOf(now);
  const snowy = season === 'winter' && !!state && /^[A-Z]{2}$/i.test(state.trim()) && !NO_SNOW.has(state.trim().toUpperCase());
  const snow = snowy ? (scheme === 'light' ? '#FFFFFF' : '#C9D8DC') : null;
  const land = LAND[scheme][season];
  return {
    ...base, ...SKY[scheme][hour], ...land, stars: hour === 'night', snow,
    ...(snowy ? (scheme === 'light' ? { farHill: '#D5E4E6', nearHill: '#F4F8F8' } : { farHill: '#4A646C', nearHill: '#6C868D' }) : {}),
  };
}
