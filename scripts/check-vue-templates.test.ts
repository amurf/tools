import { describe, expect, it } from 'vite-plus/test';
import { checkVueTemplateSource, MAX_TOOL_SFC_LINES } from './check-vue-templates.mjs';

describe('Vue template CSP/XSS guardrail', () => {
  it('passes clean templates without inline styles or v-html', () => {
    const sfc = `
      <template>
        <div v-if="ready" class="bg-canvas text-ink">Ready</div>
        <SuiteInput v-model="query" label="Query" />
      </template>
    `;
    expect(checkVueTemplateSource(sfc, 'Clean.vue')).toEqual([]);
  });

  it('rejects v-html, v-show, style=, and :style= in templates', () => {
    const sfc = `
      <template>
        <div v-html="raw"></div>
        <div v-show="open"></div>
        <div style="color: red"></div>
        <div :style="{ opacity: 0.5 }"></div>
        <div v-bind:style="obj"></div>
      </template>
    `;
    const violations = checkVueTemplateSource(sfc, 'Unsafe.vue');
    expect(violations).toHaveLength(5);
    expect(violations[0]).toContain('v-html');
    expect(violations[1]).toContain('v-show');
    expect(violations[2]).toContain('inline style attribute');
    expect(violations[3]).toContain('inline style attribute');
    expect(violations[4]).toContain('inline style attribute');
  });

  it('rejects data-testid and redundant same-name v-bind attributes', () => {
    const sfc = `
      <template>
        <div data-testid="card" :status-label="statusLabel" :open="open" :title="otherTitle" />
      </template>
    `;
    const violations = checkVueTemplateSource(sfc, 'Shorthand.vue');
    expect(violations).toHaveLength(3);
    expect(violations[0]).toContain('data-testid');
    expect(violations[1]).toContain(':status-label="statusLabel"');
    expect(violations[2]).toContain(':open="open"');
  });

  it('rejects native v-model on input, textarea, and select while allowing custom component v-model', () => {
    const sfc = `
      <template>
        <SuiteInput v-model="ok" label="Allowed" />
        <input v-model="badInput" type="text" />
        <textarea
          class="field"
          v-model.trim="badArea"
        />
        <select v-model="badSelect"><option value="a">A</option></select>
      </template>
    `;
    const violations = checkVueTemplateSource(sfc, 'NativeModel.vue');
    expect(violations).toHaveLength(3);
    expect(violations[0]).toContain('<input v-model>');
    expect(violations[1]).toContain('<textarea v-model>');
    expect(violations[2]).toContain('<select v-model>');
  });

  it('enforces the SFC line ceiling on packages/tools/**/*.vue', () => {
    const filler = Array.from({ length: MAX_TOOL_SFC_LINES + 5 }, (_, i) => `<!-- ${i} -->`).join(
      '\n',
    );
    const oversized = `<template>\n${filler}\n</template>`;
    const violations = checkVueTemplateSource(
      oversized,
      'packages/tools/tool-demo/src/DemoWorkbench.vue',
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain(`max ${MAX_TOOL_SFC_LINES}`);
  });

  it('ignores script blocks outside <template>', () => {
    const sfc = `
      <script setup lang="ts">
      const note = 'style="ignored" v-show v-html <input v-model="x" />';
      </script>
      <template>
        <p>{{ note }}</p>
      </template>
    `;
    expect(checkVueTemplateSource(sfc, 'ScriptOnly.vue')).toEqual([]);
  });
});
