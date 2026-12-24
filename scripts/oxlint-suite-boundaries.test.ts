import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { afterAll, describe, it } from 'vite-plus/test';
import plugin from './oxlint-suite-boundaries.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.afterAll = afterAll;

const ruleTester = new RuleTester();
const rule = plugin.rules['no-static-tool-import'];

ruleTester.run('no-static-tool-import', rule, {
  valid: [
    "import { SUITE_NAME } from '@suite/core';",
    "import { ShellLayout } from '@suite/ui';",
    "export const routes = [{ path: '/pdf', component: () => import('@suite/tool-pdf') }];",
    "export function loadLock() { return import('@suite/tool-secret-locker'); }",
  ],
  invalid: [
    {
      code: "import PdfTool from '@suite/tool-pdf';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "export { default } from '@suite/tool-image-compress';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "export * from '@suite/tool-image-edit';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "import x from '../../packages/tools/tool-pdf/src/index.ts';",
      errors: [{ messageId: 'staticToolImport' }],
    },
    {
      code: "const eager = import('@suite/tool-pdf');",
      errors: [{ messageId: 'eagerDynamicToolImport' }],
    },
  ],
});

ruleTester.run('no-banned-test-imports', plugin.rules['no-banned-test-imports'], {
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

ruleTester.run('no-raw-playwright-locator', plugin.rules['no-raw-playwright-locator'], {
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
