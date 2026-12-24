import { describe, expect, it } from 'vite-plus/test';
import { checkVueTemplateSource } from './check-vue-templates.mjs';

describe('Vue template CSP/XSS guardrail', () => {
  it('passes clean templates without inline styles or v-html', () => {
    const sfc = `
      <template>
        <div v-if="ready" class="bg-canvas text-ink">Ready</div>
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

  it('ignores script blocks outside <template>', () => {
    const sfc = `
      <script setup lang="ts">
      const note = 'style="ignored" v-show v-html';
      </script>
      <template>
        <p>{{ note }}</p>
      </template>
    `;
    expect(checkVueTemplateSource(sfc, 'ScriptOnly.vue')).toEqual([]);
  });
});
