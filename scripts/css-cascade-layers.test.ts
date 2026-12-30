import { describe, expect, it } from 'vite-plus/test';
import { SHELL_LAYER_ORDER_DECL, liftResponsiveUtilityLayers } from './css-cascade-layers.mjs';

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
});
