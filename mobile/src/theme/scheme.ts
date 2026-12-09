/**
 * Which scheme to draw, from the person's Appearance setting and the
 * system's. Pure, so tests/theme.test.mjs can check it without React Native.
 */

import type { Scheme } from './tokens.ts';

export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

/** A stored value that is missing or unknown means "follow the system". */
export const parsePreference = (raw: string | null | undefined): ThemePreference =>
  raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';

/**
 * "System" follows the device. A device that reports nothing (older Android,
 * some web views) gets dark, the app's look before light mode existed.
 */
export const resolveScheme = (
  preference: ThemePreference,
  system: string | null | undefined
): Scheme => {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'light' ? 'light' : 'dark';
};

// ── WCAG contrast, for the token tests ──────────────────────────────────────

const channels = (colour: string): [number, number, number, number] => {
  const rgba = /^rgba?\(([^)]+)\)$/.exec(colour.trim());
  if (rgba) {
    const [r = 0, g = 0, b = 0, a = 1] = rgba[1]!.split(',').map((v) => Number(v.trim()));
    return [r, g, b, a];
  }
  const hex = colour.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).concat(1) as [number, number, number, number];
};

/** A translucent colour laid over an opaque one, as the screen would draw it. */
export const over = (top: string, bottom: string): string => {
  const [r, g, b, a] = channels(top);
  const [r2, g2, b2] = channels(bottom);
  const mix = (x: number, y: number) => Math.round(x * a + y * (1 - a));
  return `rgb(${mix(r, r2)},${mix(g, g2)},${mix(b, b2)})`;
};

const luminance = (colour: string): number => {
  const [r, g, b] = channels(colour);
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
