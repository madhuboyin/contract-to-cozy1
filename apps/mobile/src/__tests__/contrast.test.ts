import { sceneLook } from '../ui/sceneLook';
import { dark, light } from '../ui/theme';

// WCAG 2.2 relative luminance and contrast ratio.
const channel = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const TEXT = ['text', 'muted', 'positive', 'caution', 'critical', 'info', 'brand'] as const;
const SURFACES = ['background', 'surface', 'subtle'] as const;

describe.each([['light', light], ['dark', dark]] as const)('%s theme', (scheme, theme) => {
  test.each(TEXT.flatMap(fg => SURFACES.map(bg => [fg, bg] as const)))('%s text on %s reaches 4.5:1', (fg, bg) => {
    expect(ratio(theme[fg], theme[bg])).toBeGreaterThanOrEqual(4.5);
  });
  test('button text on the brand color reaches 4.5:1', () => {
    expect(ratio(theme.brandText, theme.brand)).toBeGreaterThanOrEqual(4.5);
  });
  test('text on tinted buttons, tiles and the first-up card reaches 4.5:1', () => {
    const pairs = [[theme.onTint, theme.tint], [theme.critical, theme.tint], [theme.heroText, theme.hero], [theme.heroMuted, theme.hero], [theme.hero, theme.heroText], ...theme.tints.map(t => [t.fg, t.bg])];
    expect(pairs.filter(([fg, bg]) => ratio(fg, bg) < 4.5)).toEqual([]);
  });
  test('the greeting and home name reach 4.5:1 on the drawn sky, at every hour', () => {
    const skies = Array.from({ length: 24 }, (_, h) => sceneLook(scheme, theme.scene, new Date(2026, 6, 1, h))).flatMap(l => [l.skyTop, l.skyBottom]);
    for (const sky of [theme.scene.skyTop, theme.scene.skyBottom, ...skies]) expect(ratio(theme.text, sky)).toBeGreaterThanOrEqual(4.5);
  });
  test.each(SURFACES)('input and button outlines on %s reach 3:1', bg => {
    expect(ratio(theme.control, theme[bg])).toBeGreaterThanOrEqual(3);
  });
});
