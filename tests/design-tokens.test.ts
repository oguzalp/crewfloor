import { describe, expect, test } from 'vitest';
import fs from 'node:fs';

// Parses apps/web/app/tokens.css directly so this test fails the moment a
// token value drifts below WCAG AA, instead of duplicating hex values here.
const css = fs.readFileSync('apps/web/app/tokens.css', 'utf8');

function lightDarkPairs(names: string[]) {
  const pairs: Record<string, { light: string; dark: string }> = {};
  for (const name of names) {
    const match = new RegExp(
      `--${name}:\\s*light-dark\\(\\s*(#[0-9a-fA-F]{3,8})\\s*,\\s*(#[0-9a-fA-F]{3,8})\\s*\\)`,
    ).exec(css);
    if (!match) throw new Error(`token --${name} not found as a light-dark() pair in tokens.css`);
    pairs[name] = { light: match[1], dark: match[2] };
  }
  return pairs;
}

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.slice(1);
  if (h.length === 3)
    h = h
      .split('')
      .map((c) => c + c)
      .join('');
  const n = parseInt(h.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance([r, g, b]: [number, number, number]) {
  const [rl, gl, bl] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

/** WCAG 2.x contrast ratio between two colours, from 1 (none) to 21 (max). */
function contrastRatio(hexA: string, hexB: string) {
  const lA = relativeLuminance(hexToRgb(hexA));
  const lB = relativeLuminance(hexToRgb(hexB));
  const [lighter, darker] = lA > lB ? [lA, lB] : [lB, lA];
  return (lighter + 0.05) / (darker + 0.05);
}

const AA_BODY = 4.5;

const surfaces = lightDarkPairs(['bg', 'bg2', 'panel', 'panel2']);
const textTokens = lightDarkPairs(['text', 'muted', 'faint']);
const accentTokens = lightDarkPairs(['accent', 'accent-ink']);
// Accent doubles as text (e.g. links, the "working" status label), not just
// a dot/ring fill, so it needs the same AA body-text check as the other text
// tokens (#17 nit).
const accentAsText = lightDarkPairs(['accent']);
const statusTokens = lightDarkPairs([
  'status-tool-text',
  'status-waiting-text',
  'status-stopped-text',
  'status-done-text',
  'status-idle-text',
  'status-paused-text',
  'status-subagent-text',
]);

describe('design tokens meet WCAG AA contrast in both themes (#5)', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const [name, pair] of Object.entries(textTokens)) {
      for (const [bgName, bgPair] of Object.entries(surfaces)) {
        test(`${theme}: --${name} on --${bgName} is at least ${AA_BODY}:1`, () => {
          expect(contrastRatio(pair[theme], bgPair[theme])).toBeGreaterThanOrEqual(AA_BODY);
        });
      }
    }
    for (const [name, pair] of Object.entries(statusTokens)) {
      for (const [bgName, bgPair] of Object.entries(surfaces)) {
        test(`${theme}: --${name} text on --${bgName} is at least ${AA_BODY}:1`, () => {
          expect(contrastRatio(pair[theme], bgPair[theme])).toBeGreaterThanOrEqual(AA_BODY);
        });
      }
    }
    for (const [name, pair] of Object.entries(accentAsText)) {
      for (const [bgName, bgPair] of Object.entries(surfaces)) {
        test(`${theme}: --${name} as text on --${bgName} is at least ${AA_BODY}:1`, () => {
          expect(contrastRatio(pair[theme], bgPair[theme])).toBeGreaterThanOrEqual(AA_BODY);
        });
      }
    }
    test(`${theme}: --accent-ink on --accent is at least ${AA_BODY}:1`, () => {
      expect(
        contrastRatio(accentTokens['accent-ink'][theme], accentTokens['accent'][theme]),
      ).toBeGreaterThanOrEqual(AA_BODY);
    });
  }

  // #17: --muted and --faint were nearly identical greys in light mode; this
  // keeps them visibly distinct from each other, not just each AA-compliant
  // on its own.
  const MIN_STEP_CONTRAST = 1.2;
  test('light: --muted and --faint are visibly distinct', () => {
    expect(contrastRatio(textTokens.muted.light, textTokens.faint.light)).toBeGreaterThanOrEqual(
      MIN_STEP_CONTRAST,
    );
  });

  test('dark: --muted and --faint are visibly distinct', () => {
    expect(contrastRatio(textTokens.muted.dark, textTokens.faint.dark)).toBeGreaterThanOrEqual(
      MIN_STEP_CONTRAST,
    );
  });
});
