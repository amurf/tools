import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  checkShellCssSources,
  checkVueTemplateSource,
  MAX_TOOL_SFC_LINES,
} from './check-vue-templates.mjs';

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

  it('rejects manual -mx-4 sticky bottom action-bar wrappers in Tool templates while allowing sticky top previews and ActionExportBar itself', () => {
    const violating = `
      <template>
        <div class="sticky bottom-0 -mx-4 border-t bg-surface px-4 py-3">
          <ActionExportBar clear-label="Reset" />
        </div>
        <div class="-mx-4 sticky bottom-0 z-10">
          <ActionExportBar clear-label="Reset" />
        </div>
      </template>
    `;
    const toolViolations = checkVueTemplateSource(
      violating,
      'packages/tools/tool-demo/src/DemoWorkbench.vue',
    );
    expect(toolViolations).toHaveLength(2);
    expect(toolViolations[0]).toContain('sticky bottom');
    expect(toolViolations[1]).toContain('sticky bottom');

    const compliantTool = `
      <template>
        <div class="lg:sticky lg:top-4">Preview</div>
        <ActionExportBar clear-label="Reset" />
      </template>
    `;
    expect(
      checkVueTemplateSource(compliantTool, 'packages/tools/tool-demo/src/DemoWorkbench.vue'),
    ).toEqual([]);

    const uiPrimitive = `
      <template>
        <div class="sticky bottom-0 z-20 -mx-5 border-t bg-surface px-5 py-3">
          <slot />
        </div>
      </template>
    `;
    expect(
      checkVueTemplateSource(uiPrimitive, 'packages/ui/src/components/ActionExportBar.vue'),
    ).toEqual([]);
  });

  it('rejects clear-label="Wipe" outside Secret Locker while allowing it inside tool-secret-locker', () => {
    const violating = `
      <template>
        <ActionExportBar clear-label="Wipe" />
        <ActionExportBar :clear-label="'Wipe'" />
        <ActionExportBar clear-label="Clear / Wipe" />
      </template>
    `;
    const otherToolViolations = checkVueTemplateSource(
      violating,
      'packages/tools/tool-pdf/src/PdfWorkbench.vue',
    );
    expect(otherToolViolations).toHaveLength(3);
    expect(otherToolViolations[0]).toContain('clear-label="Wipe"');
    expect(otherToolViolations[1]).toContain('clear-label="Wipe"');
    expect(otherToolViolations[2]).toContain('clear-label="Wipe"');

    expect(
      checkVueTemplateSource(violating, 'packages/tools/tool-secret-locker/src/LockWorkbench.vue'),
    ).toEqual([]);

    const compliant = `
      <template>
        <ActionExportBar clear-label="Reset" />
      </template>
    `;
    expect(
      checkVueTemplateSource(compliant, 'packages/tools/tool-pdf/src/PdfWorkbench.vue'),
    ).toEqual([]);
  });

  it('rejects InspectorPanel usages omitting collapsible or setting collapsible=false', () => {
    const violating = `
      <template>
        <InspectorPanel
          title="Export settings"
          :mobile-open="mobileInspectorOpen"
          @update:mobile-open="(open) => (mobileInspectorOpen = open)"
        >
          <p>Body</p>
        </InspectorPanel>
        <InspectorPanel title="Locked" :collapsible="false">
          <p>Body</p>
        </InspectorPanel>
      </template>
    `;
    const violations = checkVueTemplateSource(
      violating,
      'packages/tools/tool-video/src/VideoInspector.vue',
    );
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain('collapsible');
    expect(violations[1]).toContain('collapsible');

    const compliant = `
      <template>
        <InspectorPanel
          title="Export settings"
          collapsible
          @update:mobile-open="(open) => (mobileInspectorOpen = open)"
        >
          <p>Body</p>
        </InspectorPanel>
        <InspectorPanel title="Other" :collapsible="true">
          <p>Body</p>
        </InspectorPanel>
      </template>
    `;
    expect(
      checkVueTemplateSource(compliant, 'packages/tools/tool-video/src/VideoInspector.vue'),
    ).toEqual([]);
  });

  it('rejects compact on SegmentedControl inside InspectorPanel and inspector subcomponents while allowing header/stage compact controls', () => {
    const workbenchWithMixed = `
      <template>
        <WorkbenchHeader title="Demo">
          <template #actions>
            <SegmentedControl :model-value="mode" :options="opts" label="Workspace mode" compact />
          </template>
        </WorkbenchHeader>
        <InspectorPanel title="Options" collapsible>
          <SegmentedControl :model-value="fmt" :options="fmtOpts" label="Format" compact />
          <SegmentedControl :model-value="size" :options="sizeOpts" label="Size" :compact="true" />
          <SegmentedControl :model-value="fit" :options="fitOpts" label="Fit" />
        </InspectorPanel>
        <SegmentedControl :model-value="view" :options="viewOpts" label="Stage view" compact />
      </template>
    `;
    const inlineViolations = checkVueTemplateSource(
      workbenchWithMixed,
      'packages/tools/tool-demo/src/DemoWorkbench.vue',
    );
    expect(inlineViolations).toHaveLength(2);
    expect(inlineViolations[0]).toContain('compact');
    expect(inlineViolations[1]).toContain('compact');

    const inspectorChildViolating = `
      <template>
        <div class="space-y-3">
          <SegmentedControl :model-value="bg" :options="bgOpts" label="Backdrop" compact />
          <SegmentedControl :model-value="fmt" :options="fmtOpts" label="Format" />
        </div>
      </template>
    `;
    expect(
      checkVueTemplateSource(inspectorChildViolating, 'packages/tools/tool-bg/src/BgInspector.vue'),
    ).toHaveLength(1);
    expect(
      checkVueTemplateSource(
        inspectorChildViolating,
        'packages/tools/tool-sign/src/SignatureCreatorPanel.vue',
      ),
    ).toHaveLength(1);
    expect(
      checkVueTemplateSource(
        inspectorChildViolating,
        'packages/tools/tool-fill/src/FillSignaturePanel.vue',
      ),
    ).toHaveLength(1);
    expect(
      checkVueTemplateSource(
        inspectorChildViolating,
        'packages/tools/tool-fill/src/FillInspectorControls.vue',
      ),
    ).toHaveLength(1);
    expect(
      checkVueTemplateSource(
        inspectorChildViolating,
        'packages/tools/tool-passport/src/PassportInspectorControls.vue',
      ),
    ).toHaveLength(1);

    const stageChildCompliant = `
      <template>
        <SegmentedControl :model-value="tab" :options="tabOpts" label="Preview view" compact />
      </template>
    `;
    expect(
      checkVueTemplateSource(stageChildCompliant, 'packages/tools/tool-gif/src/GifStage.vue'),
    ).toEqual([]);
  });

  it('rejects conditional named slots (<template v-if #...>) while allowing plain v-if templates and unconditional named slots', () => {
    const violating = `
      <template>
        <WorkbenchHeader title="Demo">
          <template v-if="ready" #actions>
            <SuiteButton>Run</SuiteButton>
          </template>
          <template v-else-if="pending" v-slot:meta>
            <span>Pending</span>
          </template>
        </WorkbenchHeader>
      </template>
    `;
    const violations = checkVueTemplateSource(
      violating,
      'packages/tools/tool-demo/src/DemoWorkbench.vue',
    );
    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain('createSlots');
    expect(violations[1]).toContain('createSlots');

    const compliant = `
      <template>
        <template v-if="ready">
          <WorkbenchHeader title="Demo">
            <template #actions>
              <SuiteButton v-if="canRun">Run</SuiteButton>
            </template>
          </WorkbenchHeader>
        </template>
      </template>
    `;
    expect(
      checkVueTemplateSource(compliant, 'packages/tools/tool-demo/src/DemoWorkbench.vue'),
    ).toEqual([]);
  });

  it('rejects internal implementation jargon in Tool and Shell component UI copy while ignoring JS identifiers and AboutPage', () => {
    const violating = `
      <template>
        <p>Encrypt locally with Argon2id and WebCodecs.</p>
        <HeavyAssetCue asset-label="Model (U2-Net-P + WASM)" />
        <SuiteSwitch
          label="Strip metadata"
          description="Remove Info dictionary and XMP tags."
        />
        <SuiteInput
          label="Target"
          :hint="capped ? 'Binary-searches JPEG quality' : ''"
        />
        <p>{{ busy ? 'Encoding in Worker…' : 'Done' }}</p>
      </template>
    `;
    const violations = checkVueTemplateSource(
      violating,
      'packages/tools/tool-demo/src/DemoWorkbench.vue',
    );
    expect(violations.map((v) => v.match(/"([^"]+)"/)?.[1])).toEqual([
      'Argon2id',
      'WebCodecs',
      'in Worker',
      'U2-Net-P',
      'WASM / WebAssembly',
      'Info dictionary',
      'binary-search',
    ]);

    const shellComponentViolating = `
      <template>
        <p>{{ ready ? \`All \${count} tools, workers, and WASM modules cached.\` : '' }}</p>
      </template>
    `;
    expect(
      checkVueTemplateSource(
        shellComponentViolating,
        'apps/web/src/components/OfflineWarmupPanel.vue',
      ),
    ).toHaveLength(1);

    const identifierOnly = `
      <template>
        <div v-if="wasmUnavailableOffline">
          <p>{{ capabilities.unsupportedReason || WEBCODECS_UNSUPPORTED_NOTICE }}</p>
        </div>
      </template>
    `;
    expect(
      checkVueTemplateSource(identifierOnly, 'packages/tools/tool-video/src/VideoWorkbench.vue'),
    ).toEqual([]);

    expect(checkVueTemplateSource(violating, 'apps/web/src/pages/AboutPage.vue')).toEqual([]);
  });

  it('verifies every apps/web/src/pages/*.vue is covered by @source in apps/web/src/styles/app.css', () => {
    expect(checkShellCssSources()).toEqual([]);

    const tempRoot = mkdtempSync(path.join(tmpdir(), 'suite-shell-css-'));
    try {
      mkdirSync(path.join(tempRoot, 'apps', 'web', 'src', 'styles'), { recursive: true });
      mkdirSync(path.join(tempRoot, 'apps', 'web', 'src', 'pages'), { recursive: true });
      writeFileSync(
        path.join(tempRoot, 'apps', 'web', 'src', 'pages', 'IndexPage.vue'),
        '<template><div /></template>',
      );
      writeFileSync(
        path.join(tempRoot, 'apps', 'web', 'src', 'pages', 'MissingPage.vue'),
        '<template><div /></template>',
      );
      writeFileSync(
        path.join(tempRoot, 'apps', 'web', 'src', 'styles', 'app.css'),
        '@source "../pages/IndexPage.vue";\n@source "../pages/GhostPage.vue";\n',
      );
      const violations = checkShellCssSources(tempRoot);
      expect(violations).toHaveLength(2);
      expect(violations[0]).toContain('GhostPage.vue');
      expect(violations[1]).toContain('MissingPage.vue');
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});
