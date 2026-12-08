/**
 * Design tokens, lifted from the web app rather than re-picked.
 *
 * frontend/ runs stock Tailwind 3.4 with an empty `theme.extend`, so every
 * value here is a literal Tailwind colour: slate-* surfaces in dark mode,
 * white and gray-* in light mode, and the cyan → blue accent. Keeping the
 * hexes literal, not re-derived, is what stops the two apps drifting apart.
 *
 * Both palettes have the same keys, and every pairing the screens use meets
 * WCAG AA: 4.5:1 for text, 3:1 for icons and for the borders that identify a
 * control. `tests/theme.test.mjs` checks the pairs, so a token change that
 * breaks one fails the suite rather than a screen.
 *
 * Which token goes where:
 *   - text, textStrong, textSecondary, textMuted: text on bg, surface, raised.
 *   - textFaint: icons only (chevrons, empty-state art). 3:1, not 4.5:1.
 *   - accent: links, active icons and accent text on any surface.
 *   - accentFrom / accentTo: fills (primary buttons, selected pills, my
 *     message bubble). Anything drawn on them uses onAccent.
 *   - border, hairline: card outlines and dividers (decorative).
 *   - borderStrong: the outline that identifies an input (3:1).
 *   - successFill, dangerFill: filled controls and badges; onAccent reads on them.
 */

export type Scheme = 'light' | 'dark';

export interface Palette {
  // Surfaces
  bg: string;
  surface: string;
  raised: string;
  border: string;
  hairline: string;
  borderStrong: string;

  // Text
  text: string;
  textSecondary: string;
  textMuted: string;
  textFaint: string;
  textStrong: string;
  textOnRaised: string;

  // Accent
  accentFrom: string;
  accentTo: string;
  accent: string;
  onAccent: string;

  // Status
  success: string;
  successText: string;
  successFill: string;
  warning: string;
  warningText: string;
  danger: string;
  dangerFill: string;
  info: string;
  violet: string;
  pink: string;

  // Signature pad: always ink on paper, because the saved image is.
  signaturePaper: string;
  signatureInk: string;
  signatureHint: string;

  shadow: string;
}

export interface Tint {
  accentSoft: string;
  successSoft: string;
  warningSoft: string;
  warningBorder: string;
  dangerSoft: string;
  dangerBorder: string;
  infoSoft: string;
  infoBorder: string;
  neutralSoft: string;
  /** An unread row, a little lifted from the surface. */
  rowHighlight: string;
  /** A tile inside a card. */
  tileFill: string;
}

export const darkPalette: Palette = {
  bg: '#020617',        // slate-950: app background
  surface: '#0f172a',   // slate-900: header, tab bar, cards
  raised: '#1e293b',    // slate-800: inputs, secondary buttons
  border: '#334155',    // slate-700: card borders
  hairline: '#1e293b',  // slate-800: dividers inside surfaces
  borderStrong: '#64748b', // slate-500: input outlines

  text: '#ffffff',
  textSecondary: '#94a3b8', // slate-400
  textMuted: '#94a3b8',     // slate-400 (slate-500 was 3.1:1 on slate-800)
  textFaint: '#64748b',     // slate-500, icons only
  textStrong: '#cbd5e1',    // slate-300
  textOnRaised: '#f1f5f9',  // slate-100

  accentFrom: '#0e7490',    // cyan-700: white text on cyan-500 was 2.4:1
  accentTo: '#2563eb',      // blue-600
  accent: '#22d3ee',        // cyan-400, for active icons and links
  onAccent: '#ffffff',

  success: '#22c55e',       // green-500
  successText: '#4ade80',   // green-400
  successFill: '#15803d',   // green-700
  warning: '#f59e0b',       // amber-500
  warningText: '#fbbf24',   // amber-400
  danger: '#f87171',        // red-400 (red-500 was 3.9:1 on slate-800)
  dangerFill: '#dc2626',    // red-600, behind white (badges)
  info: '#14b8a6',          // teal-500
  violet: '#c084fc',        // purple-400
  pink: '#f472b6',          // pink-400

  signaturePaper: '#ffffff',
  signatureInk: '#111',
  signatureHint: '#6b7280', // gray-500

  shadow: '#000000',
};

export const lightPalette: Palette = {
  bg: '#f9fafb',        // gray-50
  surface: '#ffffff',   // white: header, tab bar, cards
  raised: '#f3f4f6',    // gray-100: inputs, secondary buttons
  border: '#d1d5db',    // gray-300
  hairline: '#e5e7eb',  // gray-200
  borderStrong: '#6b7280', // gray-500: input outlines

  text: '#111827',          // gray-900
  textSecondary: '#374151', // gray-700
  textMuted: '#4b5563',     // gray-600
  textFaint: '#6b7280',     // gray-500, icons only
  textStrong: '#1f2937',    // gray-800
  textOnRaised: '#111827',  // gray-900

  accentFrom: '#0e7490',    // cyan-700
  accentTo: '#2563eb',      // blue-600
  accent: '#0e7490',        // cyan-700
  onAccent: '#ffffff',

  success: '#059669',       // emerald-600
  successText: '#047857',   // emerald-700
  successFill: '#15803d',   // green-700
  warning: '#b45309',       // amber-700 (amber-600 is under 3:1 on its own tint)
  warningText: '#92400e',   // amber-800 (amber-700 is 4.4:1 on its tint over gray-50)
  danger: '#b91c1c',        // red-700 (red-600 is 4.4:1 on gray-100)
  dangerFill: '#dc2626',    // red-600, behind white (badges)
  info: '#0f766e',          // teal-700
  violet: '#7e22ce',        // purple-700
  pink: '#be185d',          // pink-700

  signaturePaper: '#ffffff',
  signatureInk: '#111',
  signatureHint: '#6b7280',

  shadow: '#000000',
};

/** Translucent fills, matching the web's `bg-<color>/N` utilities. */
export const darkTint: Tint = {
  accentSoft: 'rgba(6,182,212,0.10)',
  successSoft: 'rgba(34,197,94,0.14)',
  warningSoft: 'rgba(245,158,11,0.15)',
  warningBorder: 'rgba(245,158,11,0.30)',
  dangerSoft: 'rgba(239,68,68,0.08)',
  dangerBorder: 'rgba(239,68,68,0.35)',
  infoSoft: 'rgba(20,184,166,0.08)',
  infoBorder: 'rgba(20,184,166,0.35)',
  neutralSoft: 'rgba(148,163,184,0.12)',
  rowHighlight: 'rgba(30,41,59,0.35)',
  tileFill: 'rgba(30,41,59,0.55)',
};

export const lightTint: Tint = {
  accentSoft: 'rgba(8,145,178,0.10)',
  successSoft: 'rgba(5,150,105,0.12)',
  warningSoft: 'rgba(245,158,11,0.15)',
  warningBorder: 'rgba(217,119,6,0.45)',
  dangerSoft: 'rgba(220,38,38,0.07)',
  dangerBorder: 'rgba(220,38,38,0.40)',
  infoSoft: 'rgba(13,148,136,0.08)',
  infoBorder: 'rgba(13,148,136,0.40)',
  neutralSoft: 'rgba(107,114,128,0.12)',
  rowHighlight: 'rgba(8,145,178,0.06)',
  tileFill: '#f3f4f6',
};

export const palettes: Record<Scheme, Palette> = { light: lightPalette, dark: darkPalette };
export const tints: Record<Scheme, Tint> = { light: lightTint, dark: darkTint };

/** Tailwind's type scale — size paired with its line-height. */
export const type = {
  xs: { fontSize: 12, lineHeight: 16 },
  sm: { fontSize: 13, lineHeight: 18 },
  base: { fontSize: 14, lineHeight: 20 },
  md: { fontSize: 15, lineHeight: 20 },
  lg: { fontSize: 16, lineHeight: 22 },
  xl: { fontSize: 19, lineHeight: 26 },
  display: { fontSize: 22, lineHeight: 28 },
} as const;

export const radius = {
  sm: 7,
  md: 8,   // rounded-lg
  lg: 12,  // rounded-xl
  pill: 999,
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
} as const;

/**
 * Minimum tap target. Both platforms' guidance lands at 44pt; the scope doc
 * calls it out explicitly, so it is a token rather than a number sprinkled
 * through the screens.
 */
export const HIT_SLOP_MIN = 44;
