export interface Accent {
  name: string;
  /** Pure hue: glows, indicators, focus rings. */
  base: string;
  /** Filled controls. Dark enough for `on` to pass WCAG AA. */
  fill: string;
  on: string;
  /** Accent-colored text on dark surfaces. */
  text: string;
}

export const ACCENTS = {
  electric: { name: 'Electric', base: '#2589ff', fill: '#116bdc', on: '#ffffff', text: '#6bb1ff' },
  cyan: { name: 'Cyan', base: '#22d3ee', fill: '#22d3ee', on: '#04181c', text: '#67e3f5' },
  violet: { name: 'Violet', base: '#8b7bff', fill: '#6a55e8', on: '#ffffff', text: '#b1a6ff' },
  emerald: { name: 'Emerald', base: '#10b981', fill: '#10b981', on: '#03160f', text: '#4fd8a9' },
  amber: { name: 'Amber', base: '#f59e0b', fill: '#f59e0b', on: '#1c1200', text: '#fbbf57' },
} satisfies Record<string, Accent>;

export type AccentId = keyof typeof ACCENTS;
