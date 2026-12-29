import { useColorScheme } from 'react-native';

// Contrast is measured in src/__tests__/contrast.test.ts: text colors reach 4.5:1 on every surface they sit on, and
// `control` (the outline of inputs and outlined buttons) reaches 3:1 (WCAG 1.4.11). `border` is decorative only.
export const light = {
  background: '#F7F6F3', surface: '#FFFFFF', text: '#1F2933', muted: '#52606D', border: '#D9D6CF', control: '#857F74',
  brand: '#1F5F5B', brandText: '#FFFFFF', positive: '#17703F', caution: '#8A5A00', critical: '#B42318',
  info: '#1F4E8C', subtle: '#EEF2F1',
};
export const dark: typeof light = {
  background: '#111615', surface: '#1B2221', text: '#F1F4F3', muted: '#B5C0BE', border: '#33403E', control: '#738581',
  brand: '#7CC4BC', brandText: '#0D1A19', positive: '#7DD3A6', caution: '#F2C46D', critical: '#FF9A8F',
  info: '#9CC2F5', subtle: '#243030',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}

/** Minimum touch target in points (WCAG 2.5.5 / platform guidance). */
export const TOUCH = 44;

export function toneColor(theme: Theme, tone?: string | null): string {
  switch (tone) {
    case 'POSITIVE': return theme.positive;
    case 'CAUTION': return theme.caution;
    case 'CRITICAL': case 'EMERGENCY': return theme.critical;
    case 'INFO': return theme.info;
    default: return theme.text;
  }
}
