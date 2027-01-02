/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

const WCAG_AA_NORMAL_TEXT = 4.5;

const SURFACE_TOKENS = ['--ui-canvas', '--ui-surface', '--ui-surface-subtle'] as const;
const FOREGROUND_TOKENS = [
  '--ui-ink',
  '--ui-ink-secondary',
  '--ui-ink-muted',
  '--ui-success',
  '--ui-warning',
  '--ui-danger',
] as const;

function parseHexTokens(block: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of block.matchAll(/(--ui-[a-z-]+):\s*(#[0-9a-f]{6})\s*;/gi)) {
    const [, name, hex] = match;
    if (name && hex) {
      tokens[name] = hex.toLowerCase();
    }
  }
  return tokens;
}

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const srgb = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('tokens.css WCAG AA contrast', () => {
  const tokensCss = readFileSync(path.resolve(import.meta.dirname, 'tokens.css'), 'utf8');
  const lightMatch = /:root\s*\{([\s\S]*?)\}/.exec(tokensCss);
  const darkMatch = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([\s\S]*?)\}/.exec(
    tokensCss,
  );

  it('meets WCAG 2.1 AA (>= 4.5:1) for all ink and semantic foregrounds on all surfaces in light and dark themes', () => {
    expect(lightMatch?.[1]).toBeTruthy();
    expect(darkMatch?.[1]).toBeTruthy();

    const themes = {
      light: parseHexTokens(lightMatch?.[1] ?? ''),
      dark: parseHexTokens(darkMatch?.[1] ?? ''),
    };

    for (const [themeName, tokens] of Object.entries(themes)) {
      for (const fgToken of FOREGROUND_TOKENS) {
        const fgHex = tokens[fgToken];
        expect(fgHex, `${themeName} missing ${fgToken}`).toBeDefined();
        for (const bgToken of SURFACE_TOKENS) {
          const bgHex = tokens[bgToken];
          expect(bgHex, `${themeName} missing ${bgToken}`).toBeDefined();
          const ratio = contrastRatio(fgHex ?? '#000000', bgHex ?? '#ffffff');
          expect(
            ratio,
            `${themeName}: ${fgToken} (${fgHex}) on ${bgToken} (${bgHex}) contrast ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT);
        }
      }

      const accentInk = tokens['--ui-accent-ink'];
      for (const bgToken of ['--ui-accent', '--ui-accent-hover'] as const) {
        const bgHex = tokens[bgToken];
        expect(accentInk, `${themeName} missing --ui-accent-ink`).toBeDefined();
        expect(bgHex, `${themeName} missing ${bgToken}`).toBeDefined();
        const ratio = contrastRatio(accentInk ?? '#000000', bgHex ?? '#ffffff');
        expect(
          ratio,
          `${themeName}: --ui-accent-ink (${accentInk}) on ${bgToken} (${bgHex}) contrast ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_AA_NORMAL_TEXT);
      }
    }
  });

  it('keeps apps/web/index.html light and dark theme-color meta tags synced with --ui-canvas', () => {
    const lightTokens = parseHexTokens(lightMatch?.[1] ?? '');
    const darkTokens = parseHexTokens(darkMatch?.[1] ?? '');
    const indexHtml = readFileSync(
      path.resolve(import.meta.dirname, '../../../../apps/web/index.html'),
      'utf8',
    );
    const lightMeta =
      /<meta\s+name="theme-color"\s+media="\(prefers-color-scheme:\s*light\)"\s+content="(#[0-9a-f]{6})"/i.exec(
        indexHtml,
      )?.[1];
    const darkMeta =
      /<meta\s+name="theme-color"\s+media="\(prefers-color-scheme:\s*dark\)"\s+content="(#[0-9a-f]{6})"/i.exec(
        indexHtml,
      )?.[1];

    expect(lightMeta?.toLowerCase()).toBe(lightTokens['--ui-canvas']);
    expect(darkMeta?.toLowerCase()).toBe(darkTokens['--ui-canvas']);
  });
});

describe('workbench.css Tailwind theme reference', () => {
  it("keeps @import 'tailwindcss/theme' reference in workbench.css so responsive variants emit without duplicating root theme variables", () => {
    const workbenchCss = readFileSync(path.resolve(import.meta.dirname, 'workbench.css'), 'utf8');
    expect(workbenchCss).toMatch(/@import\s+['"]tailwindcss\/theme['"]\s+reference\s*;/);
    expect(workbenchCss).not.toMatch(/@import\s+['"]tailwindcss\/theme['"]\s*;/);
  });
});
