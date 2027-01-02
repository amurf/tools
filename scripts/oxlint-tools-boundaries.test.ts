import type { Rule } from 'vite-plus/lint/plugins';
import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { afterAll, describe, it } from 'vite-plus/test';
import plugin from './oxlint-tools-boundaries.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
Reflect.set(RuleTester, 'afterAll', afterAll);

function getRule(name: string): Rule {
  const rule = plugin.rules[name];
  if (!rule) throw new Error(`Missing plugin rule: ${name}`);
  return rule;
}

const ruleTester = new RuleTester();

ruleTester.run('no-static-tool-import', getRule('no-static-tool-import'), {
  valid: [
    "import { TOOLS_NAME } from '@tools/core';",
    "import { ShellLayout } from '@tools/ui';",
    {
      code: "import type { PdfPageGeometry } from '@tools/engine-pdf';",
      filename: 'app.ts',
    },
    "import { stripPdfMetadata } from '@tools/engine-pdf';",
    "import { TOOL_COPY } from '../tool-copy.ts';",
    "export const routes = [{ path: '/pdf', component: () => import('@tools/pdf') }];",
    "export function loadLock() { return import('@tools/secret-locker'); }",
  ],
  invalid: [
    {
      code: "import PdfTool from '@tools/pdf';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "import WebpTool from '@tools/webp';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "export { default } from '@tools/image-compress';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "export * from '@tools/image-edit';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "import x from '../../packages/tools/pdf/src/index.ts';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "const eager = import('@tools/pdf');",
      errors: [{ messageId: 'eagerDynamicToolImport' }],
    },
  ],
});

ruleTester.run('no-banned-test-imports', getRule('no-banned-test-imports'), {
  valid: [
    "import { describe, expect, it } from 'vite-plus/test';",
    "import { render } from '@testing-library/vue';",
  ],
  invalid: [
    {
      code: "import { describe } from 'vitest';",
      errors: [{ messageId: 'bannedTestImport' }],
    },
    {
      code: "import { mount } from '@vue/test-utils';",
      errors: [{ messageId: 'bannedTestImport' }],
    },
  ],
});

ruleTester.run('no-raw-playwright-locator', getRule('no-raw-playwright-locator'), {
  valid: [
    "page.getByRole('button', { name: 'Export' });",
    "page.getByLabel('Passphrase');",
    "page.getByText('Ready');",
  ],
  invalid: [
    {
      code: 'page.locator(\'input[type="file"]\');',
      errors: [{ messageId: 'rawLocator' }],
    },
  ],
});

ruleTester.run('no-raw-dom-query', getRule('no-raw-dom-query'), {
  valid: [
    "screen.getByRole('button', { name: 'Reset' });",
    "within(group).getAllByRole('radio');",
    "screen.getByLabelText('Passphrase');",
  ],
  invalid: [
    {
      code: "view.container.querySelector('.tabular-nums');",
      errors: [{ messageId: 'rawDomQuery' }],
    },
    {
      code: 'group.querySelectorAll(\'[role="radio"]\');',
      errors: [{ messageId: 'rawDomQuery' }],
    },
  ],
});

ruleTester.run('no-static-engine-import', getRule('no-static-engine-import'), {
  valid: [
    "import { formatByteSize } from '@tools/core';",
    {
      code: "import type { PdfPageGeometry } from '@tools/engine-pdf';",
      filename: 'tool.ts',
    },
    {
      code: "import { type PdfPageGeometry } from '@tools/engine-pdf';",
      filename: 'tool.ts',
    },
    {
      code: "export type { PdfPageGeometry } from '@tools/engine-pdf';",
      filename: 'tool.ts',
    },
    "export async function loadPdfEngine() { return import('@tools/engine-pdf'); }",
    "export const loadImageEngine = () => import('@tools/engine-image');",
  ],
  invalid: [
    {
      code: "import { stripPdfMetadata } from '@tools/engine-pdf';",
      errors: [{ messageId: 'staticEngineImport' }],
    },
    {
      code: "import '@tools/engine-image';",
      errors: [{ messageId: 'staticEngineImport' }],
    },
    {
      code: "import { type PdfPageGeometry, stripPdfMetadata } from '@tools/engine-pdf';",
      filename: 'tool.ts',
      errors: [{ messageId: 'staticEngineImport' }],
    },
    {
      code: "export { stripPdfMetadata } from '@tools/engine-pdf';",
      errors: [{ messageId: 'staticEngineImport' }],
    },
    {
      code: "export * from '@tools/engine-image';",
      errors: [{ messageId: 'staticEngineImport' }],
    },
    {
      code: "import x from '../../../engines/engine-pdf/src/index.ts';",
      errors: [{ messageId: 'staticEngineImport' }],
    },
    {
      code: "const eager = import('@tools/engine-pdf');",
      errors: [{ messageId: 'eagerDynamicEngineImport' }],
    },
  ],
});

ruleTester.run('no-non-legacy-pdfjs', getRule('no-non-legacy-pdfjs'), {
  valid: [
    "import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';",
    {
      code: "import type * as PdfJsNs from 'pdfjs-dist/legacy/build/pdf.mjs';",
      filename: 'pdfjs-runner.ts',
    },
    "export const loadPdf = () => import('pdfjs-dist/legacy/build/pdf.mjs');",
    "export const loadWorker = () => import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');",
  ],
  invalid: [
    {
      code: "import { getDocument } from 'pdfjs-dist';",
      errors: [{ messageId: 'nonLegacyPdfjs' }],
    },
    {
      code: "export const loadPdf = () => import('pdfjs-dist');",
      errors: [{ messageId: 'nonLegacyPdfjs' }],
    },
    {
      code: "export const loadWorker = () => import('pdfjs-dist/build/pdf.worker.min.mjs?url');",
      errors: [{ messageId: 'nonLegacyPdfjs' }],
    },
  ],
});

ruleTester.run('no-shell-hoisted-vue-imports', getRule('no-shell-hoisted-vue-imports'), {
  valid: [
    "import { computed, reactive, readonly, ref, shallowRef } from 'vue';",
    {
      code: "const value = defineModel<string>('value');",
      filename: 'Inspector.ts',
    },
    {
      code: "import type { TeleportProps } from 'vue';",
      filename: 'component.ts',
    },
  ],
  invalid: [
    {
      code: "import { Teleport, ref } from 'vue';",
      errors: [{ messageId: 'shellHoistedVueImport' }],
    },
    {
      code: "import { TransitionGroup } from 'vue';",
      errors: [{ messageId: 'shellHoistedVueImport' }],
    },
    {
      code: "import { defineAsyncComponent } from 'vue';",
      errors: [{ messageId: 'shellHoistedVueImport' }],
    },
  ],
});

ruleTester.run('safe-window-keydown', getRule('safe-window-keydown'), {
  valid: [
    "import { isComposingEvent, isEditableTarget } from '@tools/core'; window.addEventListener('keydown', onKeydown);",
    "window.addEventListener('keyup', onKeyup);",
  ],
  invalid: [
    {
      code: "window.addEventListener('keydown', onKeydown);",
      errors: [{ messageId: 'missingGuards' }],
    },
    {
      code: "import { isEditableTarget } from '@tools/core'; window.addEventListener('keydown', onKeydown);",
      errors: [{ messageId: 'missingGuards' }],
    },
    {
      code: "import { isComposingEvent } from '@tools/core'; globalThis.addEventListener('keydown', onKeydown);",
      errors: [{ messageId: 'missingGuards' }],
    },
  ],
});

ruleTester.run('no-unsanitized-download-sink', getRule('no-unsanitized-download-sink'), {
  valid: [
    "import { triggerBrowserDownload } from '@tools/core'; triggerBrowserDownload(url, filename);",
    "const download = 'report.pdf';",
    "anchor.downloadName = 'report.pdf';",
  ],
  invalid: [
    {
      code: 'anchor.download = filename;',
      errors: [{ messageId: 'unsanitizedDownloadSink' }],
    },
    {
      code: "el['download'] = 'evil.pdf';",
      errors: [{ messageId: 'unsanitizedDownloadSink' }],
    },
  ],
});
