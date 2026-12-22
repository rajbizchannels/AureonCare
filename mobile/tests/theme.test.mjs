import test from 'node:test';
import assert from 'node:assert/strict';
import { contrast, over, parsePreference, resolveScheme } from '../src/theme/scheme.ts';
import { darkPalette, darkTint, lightPalette, lightTint } from '../src/theme/tokens.ts';

test('the Appearance setting picks the scheme', () => {
  assert.equal(resolveScheme('system', 'light'), 'light');
  assert.equal(resolveScheme('system', 'dark'), 'dark');
  // A device that reports nothing keeps the app's original dark look.
  assert.equal(resolveScheme('system', null), 'dark');
  assert.equal(resolveScheme('system', undefined), 'dark');
  // A fixed choice wins over the device.
  assert.equal(resolveScheme('light', 'dark'), 'light');
  assert.equal(resolveScheme('dark', 'light'), 'dark');
});

test('a stored preference that is missing or unknown means System', () => {
  assert.equal(parsePreference(null), 'system');
  assert.equal(parsePreference(undefined), 'system');
  assert.equal(parsePreference('sepia'), 'system');
  assert.equal(parsePreference('light'), 'light');
  assert.equal(parsePreference('dark'), 'dark');
  assert.equal(parsePreference('system'), 'system');
});

test('both palettes and both tint sets have the same keys', () => {
  assert.deepEqual(Object.keys(lightPalette).sort(), Object.keys(darkPalette).sort());
  assert.deepEqual(Object.keys(lightTint).sort(), Object.keys(darkTint).sort());
});

test('contrast is computed the WCAG way', () => {
  assert.equal(contrast('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(contrast('#ffffff', '#ffffff').toFixed(1), '1.0');
  assert.equal(over('rgba(0,0,0,0.5)', '#ffffff'), 'rgb(128,128,128)');
});

const TEXT = ['text', 'textStrong', 'textSecondary', 'textMuted', 'textOnRaised', 'accent', 'successText', 'warningText', 'danger'];
const ICONS = ['textFaint', 'success', 'warning', 'info', 'violet', 'pink', 'accent', 'danger', 'borderStrong'];
const SURFACES = ['bg', 'surface', 'raised'];
const FILLS = ['accentFrom', 'accentTo', 'successFill', 'dangerFill'];

for (const [scheme, c, t] of [['light', lightPalette, lightTint], ['dark', darkPalette, darkTint]]) {
  const expectAtLeast = (min, fg, bg, what) => {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= min, `${scheme}: ${what} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
  };

  test(`${scheme}: text tokens reach 4.5:1 on every surface`, () => {
    for (const fg of TEXT) for (const bg of SURFACES) expectAtLeast(4.5, c[fg], c[bg], `${fg} on ${bg}`);
  });

  test(`${scheme}: icons and input outlines reach 3:1 on every surface`, () => {
    for (const fg of ICONS) for (const bg of SURFACES) expectAtLeast(3, c[fg], c[bg], `${fg} on ${bg}`);
  });

  test(`${scheme}: labels on filled buttons, pills, badges and bubbles reach 4.5:1`, () => {
    for (const bg of FILLS) expectAtLeast(4.5, c.onAccent, c[bg], `onAccent on ${bg}`);
  });

  test(`${scheme}: status text reads on its own tint (chips, notes, banners)`, () => {
    const pairs = [
      ['textSecondary', 'neutralSoft'],
      ['accent', 'accentSoft'],
      ['successText', 'successSoft'],
      ['warningText', 'warningSoft'],
      ['danger', 'dangerSoft'],
      ['info', 'infoSoft'],
      ['text', 'rowHighlight'],
      ['textSecondary', 'tileFill'],
    ];
    for (const [fg, tintKey] of pairs) {
      for (const bg of ['bg', 'surface']) {
        expectAtLeast(fg === 'info' ? 3 : 4.5, c[fg], over(t[tintKey], c[bg]), `${fg} on ${tintKey} over ${bg}`);
      }
    }
  });

  test(`${scheme}: the signature pad is ink on paper, and its hint reads`, () => {
    expectAtLeast(4.5, c.signatureInk, c.signaturePaper, 'signature ink');
    expectAtLeast(4.5, c.signatureHint, c.signaturePaper, 'signature hint');
  });
}
