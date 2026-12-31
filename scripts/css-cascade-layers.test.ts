import path from 'node:path';
import vm from 'node:vm';
import { createServer } from 'vite-plus';
import { describe, expect, it } from 'vite-plus/test';
import { SHELL_LAYER_ORDER_DECL, liftResponsiveUtilityLayers } from './css-cascade-layers.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..');
const webRoot = path.join(repoRoot, 'apps', 'web');

describe('liftResponsiveUtilityLayers', () => {
  it('lifts sm/md/lg breakpoint @media blocks out of @layer utilities into ordered bp-* layers', () => {
    const input = [
      '@layer base{body{margin:0}}',
      '@layer utilities{.py-6{padding-block:1.5rem}@media (hover:hover){.hover\\:bg:hover{background:#eee}}@media (width>=40rem){.sm\\:py-12{padding-block:3rem}}@media (min-width: 48rem){.md\\:py-0{padding-block:0}@media (hover:hover){.md\\:hover\\:opacity-100:hover{opacity:1}}}@media (width>=64rem){.lg\\:grid-cols-4{grid-template-columns:repeat(4,1fr)}}}',
      '@layer components{.ui-btn{min-height:44px}}',
    ].join('');

    const output = liftResponsiveUtilityLayers(input);

    expect(output.startsWith(SHELL_LAYER_ORDER_DECL)).toBe(true);
    expect(output).toContain(
      '@layer utilities{.py-6{padding-block:1.5rem}@media (hover:hover){.hover\\:bg:hover{background:#eee}}}',
    );
    expect(output).toContain(
      '@layer bp-sm{@media (width>=40rem){.sm\\:py-12{padding-block:3rem}}}',
    );
    expect(output).toContain(
      '@layer bp-md{@media (min-width: 48rem){.md\\:py-0{padding-block:0}@media (hover:hover){.md\\:hover\\:opacity-100:hover{opacity:1}}}}',
    );
    expect(output).toContain(
      '@layer bp-lg{@media (width>=64rem){.lg\\:grid-cols-4{grid-template-columns:repeat(4,1fr)}}}',
    );
    // Non-utility layers remain untouched
    expect(output).toContain('@layer base{body{margin:0}}');
    expect(output).toContain('@layer components{.ui-btn{min-height:44px}}');
  });

  it('preserves strings containing braces inside utilities and leaves CSS without @layer utilities untouched', () => {
    const withStringBrace =
      '@layer utilities{.x::before{content:"}"}@media (width>=40rem){.sm\\:inline{display:inline}}}';
    const lifted = liftResponsiveUtilityLayers(withStringBrace);
    expect(lifted).toContain('@layer utilities{.x::before{content:"}"}}');
    expect(lifted).toContain('@layer bp-sm{@media (width>=40rem){.sm\\:inline{display:inline}}}');

    const plain = ':root{--a:1}@media (prefers-color-scheme:dark){:root{--a:2}}';
    expect(liftResponsiveUtilityLayers(plain)).toBe(plain);
  });

  it('transforms app.css and workbench.css into syntactically valid HMR JS modules in Vite dev mode', async () => {
    const server = await createServer({
      root: webRoot,
      configFile: path.join(webRoot, 'vite.config.ts'),
      server: { middlewareMode: true },
      logLevel: 'error',
    });
    try {
      const workbenchFsUrl = `/@fs${path
        .join(repoRoot, 'packages', 'ui', 'src', 'styles', 'workbench.css')
        .replace(/\\/g, '/')}`;

      for (const url of ['/src/styles/app.css', workbenchFsUrl]) {
        const result = await server.transformRequest(url);
        expect(result?.code, `Expected Vite dev output for ${url}`).toBeTruthy();
        const code = result?.code ?? '';

        // Must be valid JavaScript (catches CSS-on-JS corruption like enforce: 'post' after vite:css-post)
        const scriptBody = code
          .replace(/import\s+\{[^}]+\}\s+from\s+"[^"]+";?/g, '')
          .replace(/export\s+default\s+/g, 'const __default = ')
          .replaceAll('import.meta', '({})');
        expect(() => new vm.Script(scriptBody), `Valid JS module for ${url}`).not.toThrow();

        // Extracted CSS string must carry lifted responsive cascade layers
        const cssLiteralMatch = /const __vite__css = ("(?:\\.|[^"\\])*")/.exec(code);
        expect(cssLiteralMatch, `Expected __vite__css literal in ${url}`).not.toBeNull();
        const parsedCss: unknown = JSON.parse(cssLiteralMatch?.[1] ?? '""');
        expect(typeof parsedCss).toBe('string');
        expect(parsedCss).toContain('@layer bp-sm');
        expect(parsedCss).toContain('@layer bp-md');
      }
    } finally {
      await server.close();
    }
  }, 20_000);
});
