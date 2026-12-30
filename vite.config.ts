import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite-plus';

function discoverToolPackages(): { patterns: string[]; dirNames: string[] } {
  const toolsDir = path.resolve(import.meta.dirname, 'packages/tools');
  if (!existsSync(toolsDir)) return { patterns: [], dirNames: [] };
  const patterns: string[] = [];
  const dirNames: string[] = [];
  for (const entry of readdirSync(toolsDir).toSorted()) {
    const manifestPath = path.join(toolsDir, entry, 'package.json');
    if (!statSync(path.join(toolsDir, entry)).isDirectory() || !existsSync(manifestPath)) continue;
    const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'name' in parsed &&
      typeof parsed.name === 'string' &&
      parsed.name.length > 0
    ) {
      patterns.push(parsed.name, `${parsed.name}/*`);
      dirNames.push(entry);
    }
  }
  return { patterns, dirNames };
}

const { patterns: TOOL_PACKAGE_PATTERNS, dirNames: TOOL_DIR_NAMES } = discoverToolPackages();
const TOOL_DIR_ALTERNATION = TOOL_DIR_NAMES.map((name) =>
  name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
).join('|');
const SIBLING_TOOL_RELATIVE_REGEX = TOOL_DIR_ALTERNATION
  ? `^(\\.\\./)+(?:packages/)?(?:tools|apps)(?:/|$)|^(\\.\\./){2,}(?:${TOOL_DIR_ALTERNATION})(?:/|$)`
  : '^(\\.\\./)+(?:packages/)?(?:tools|apps)(?:/|$)';

const DOM_PACKAGE_TEST_GLOBS = [
  'packages/core/src/keyboard.test.ts',
  'packages/ui/**/*.test.ts',
  'packages/tools/**/*Workbench.test.ts',
];

export default defineConfig({
  plugins: [vue()],
  staged: {
    '*': 'vp check --fix',
  },
  fmt: {
    singleQuote: true,
    semi: true,
    printWidth: 100,
    ignorePatterns: [
      'pnpm-lock.yaml',
      '**/dist/**',
      '.cache/**',
      'playwright-report/**',
      'test-results/**',
      'docs/**/*.md',
      'GLOSSARY.md',
      'CODING_STANDARDS.md',
      'AGENTS.md',
    ],
  },
  lint: {
    ignorePatterns: [
      '**/dist/**',
      '**/node_modules/**',
      'playwright-report/**',
      'test-results/**',
      '.scratch/**',
      '.cache/**',
    ],
    options: {
      typeAware: true,
    },
    plugins: ['typescript', 'vue', 'oxc', 'unicorn'],
    jsPlugins: ['./scripts/oxlint-tools-boundaries.mjs'],
    categories: {
      correctness: 'error',
      suspicious: 'error',
    },
    rules: {
      // Core JS / OXC strictness
      'no-unused-vars': 'error',
      'unicorn/no-empty-file': 'error',
      'tools/no-banned-test-imports': 'error',
      'tools/no-non-legacy-pdfjs': 'error',
      'tools/no-shell-hoisted-vue-imports': 'error',

      // Strict Vue 3.5+ <script setup> conventions
      'vue/define-props-declaration': ['error', 'type-based'],
      'vue/define-emits-declaration': ['error', 'type-based'],
      'vue/define-props-destructuring': 'error',
      'vue/require-typed-ref': 'error',
      'vue/no-required-prop-with-default': 'error',
      'vue/no-multiple-slot-args': 'error',
      'vue/no-import-compiler-macros': 'error',
      'vue/prefer-import-from-vue': 'error',
      'vue/next-tick-style': ['error', 'promise'],
      'vue/prop-name-casing': ['error', 'camelCase'],
      'vue/require-prop-types': 'error',
      'vue/require-default-prop': 'error',

      // Strict Type-Aware TypeScript rules (strictTypeChecked parity)
      'typescript/no-explicit-any': 'error',
      'typescript/no-non-null-assertion': 'error',
      'typescript/no-empty-object-type': 'error',
      'typescript/no-unsafe-argument': 'error',
      'typescript/no-unsafe-assignment': 'error',
      'typescript/no-unsafe-call': 'error',
      'typescript/no-unsafe-member-access': 'error',
      'typescript/no-unsafe-return': 'error',
      'typescript/no-unsafe-function-type': 'error',
      'typescript/no-unsafe-type-assertion': 'error',
      'typescript/no-misused-promises': 'error',
      'typescript/no-floating-promises': 'error',
      'typescript/await-thenable': 'error',
      'typescript/no-deprecated': 'error',
      'typescript/no-unnecessary-condition': 'error',
      'typescript/no-unnecessary-type-assertion': 'error',
      'typescript/no-unnecessary-type-arguments': 'error',
      'typescript/no-unnecessary-boolean-literal-compare': 'error',
      'typescript/no-unnecessary-template-expression': 'error',
      'typescript/no-unnecessary-type-conversion': 'error',
      'typescript/no-unnecessary-type-parameters': 'error',
      'typescript/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      'typescript/consistent-type-exports': 'error',
      'typescript/no-import-type-side-effects': 'error',
      'typescript/prefer-nullish-coalescing': 'error',
      'typescript/prefer-optional-chain': 'error',
      'typescript/prefer-includes': 'error',
      'typescript/prefer-string-starts-ends-with': 'error',
      'typescript/switch-exhaustiveness-check': 'error',
      'typescript/use-unknown-in-catch-callback-variable': 'error',
      'typescript/return-await': ['error', 'in-try-catch'],
      'typescript/prefer-promise-reject-errors': 'error',
    },
    overrides: [
      // Plain JS/MJS scripts in scripts/ don't have TS type annotations
      {
        files: ['scripts/**/*.mjs'],
        env: { node: true },
        rules: {
          'typescript/no-unsafe-argument': 'off',
          'typescript/no-unsafe-assignment': 'off',
          'typescript/no-unsafe-call': 'off',
          'typescript/no-unsafe-member-access': 'off',
          'typescript/no-unsafe-return': 'off',
          'typescript/consistent-type-exports': 'off',
          'typescript/prefer-nullish-coalescing': 'off',
          'typescript/prefer-optional-chain': 'off',
          'typescript/no-unnecessary-condition': 'off',
        },
      },
      // Enforce v1 zero-storage constraint, safe global keydown guards, and sanitized download sinks across all browser code
      {
        files: ['apps/**/*.{ts,vue}', 'packages/**/*.{ts,vue}'],
        env: { browser: true },
        rules: {
          'tools/safe-window-keydown': 'error',
          'tools/no-unsanitized-download-sink': 'error',
          'no-restricted-globals': [
            'error',
            {
              name: 'localStorage',
              message: 'v1 forbids localStorage writes or reads; keep all tools stateless.',
            },
            {
              name: 'sessionStorage',
              message: 'v1 forbids sessionStorage writes or reads; keep all tools stateless.',
            },
            {
              name: 'indexedDB',
              message:
                'v1 forbids IndexedDB writes; use Service Worker Cache Storage for static assets only.',
            },
          ],
        },
      },
      // Sole authorized download sink that applies sanitizeDownloadFilename()
      {
        files: ['packages/core/src/filename.ts'],
        rules: {
          'tools/no-unsanitized-download-sink': 'off',
        },
      },
      // Node configs and Playwright tests
      {
        files: ['scripts/**/*.ts', 'e2e/**/*.ts', '*.config.{ts,mjs}', 'apps/web/vite.config.ts'],
        env: { node: true },
      },
      // Accessible Playwright queries only (no raw CSS .locator() calls) & no MediaRecorder (unsupported in Linux WebKit CI)
      {
        files: ['e2e/**/*.ts'],
        rules: {
          'tools/no-raw-playwright-locator': 'error',
          'no-restricted-globals': [
            'error',
            {
              name: 'MediaRecorder',
              message:
                'Linux WebKit CI does not support MediaRecorder; use pre-encoded media fixtures in e2e/fixtures/ instead.',
            },
          ],
        },
      },
      // Accessible Testing Library queries only in DOM unit tests (no raw .querySelector()/.querySelectorAll())
      {
        files: ['apps/**/*.test.ts', 'packages/**/*.test.ts'],
        rules: {
          'tools/no-raw-dom-query': 'error',
        },
      },
      // Worker.postMessage & ServiceWorker.postMessage take Transferable[], not targetOrigin
      {
        files: ['**/*.worker.ts', 'packages/core/src/worker-runner.ts', 'apps/web/src/pwa.ts'],
        rules: {
          'unicorn/require-post-message-target-origin': 'off',
        },
      },
      // Boundary Tier 1: packages/core cannot depend on UI, Engines, Tools, or Web entry
      {
        files: ['packages/core/**/*.{ts,vue}'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: [
                    '@tools/ui',
                    '@tools/ui/*',
                    '@tools/web',
                    '@tools/engine-*',
                    '@tools/engine-*/*',
                    ...TOOL_PACKAGE_PATTERNS,
                  ],
                  message:
                    'packages/core must remain zero-UI and cannot import @tools/ui, @tools/web, or any Engine/Tool package.',
                },
                {
                  regex: '^(\\.\\./)+(?:packages/)?(?:ui|engines|engine-[^/]+|tools|apps)(?:/|$)',
                  message:
                    'packages/core cannot import across workspace boundaries via relative paths.',
                },
              ],
            },
          ],
        },
      },
      // Boundary Tier 2: packages/ui cannot depend on Engines, Tools, or Web entry
      {
        files: ['packages/ui/**/*.{ts,vue}'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: [
                    '@tools/web',
                    '@tools/engine-*',
                    '@tools/engine-*/*',
                    ...TOOL_PACKAGE_PATTERNS,
                  ],
                  message: 'packages/ui must never import @tools/web or any Engine/Tool package.',
                },
                {
                  regex: '^(\\.\\./)+(?:packages/)?(?:engines|engine-[^/]+|tools|apps)(?:/|$)',
                  message:
                    'packages/ui cannot import Engines, Tools, or apps/web via relative paths.',
                },
                {
                  group: ['client-zip', 'client-zip/*'],
                  message:
                    'Import buildSafeZipBlob from "@tools/core" instead of importing "client-zip" directly.',
                },
              ],
            },
          ],
        },
      },
      // Boundary Tier 3: packages/engines/* may depend only on @tools/core (ADR-0003)
      {
        files: ['packages/engines/*/**/*.{ts,vue}'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: [
                    '@tools/ui',
                    '@tools/ui/*',
                    '@tools/web',
                    '@tools/engine-*',
                    '@tools/engine-*/*',
                    ...TOOL_PACKAGE_PATTERNS,
                  ],
                  message:
                    'Engine packages may depend only on @tools/core (never @tools/ui, @tools/web, Tools, or sibling Engines).',
                },
                {
                  regex: '^(\\.\\./)+(?:packages/)?(?:ui|engines|engine-[^/]+|tools|apps)(?:/|$)',
                  message:
                    'Engine packages cannot import UI, Tools, sibling Engines, or apps/web via relative paths.',
                },
                {
                  group: ['client-zip', 'client-zip/*'],
                  message:
                    'Import buildSafeZipBlob from "@tools/core" instead of importing "client-zip" directly.',
                },
              ],
            },
          ],
        },
      },
      // Boundary Tier 4: packages/tools/* cannot import sibling Tools, Web entry, or static Engines
      {
        files: ['packages/tools/*/**/*.{ts,vue}'],
        rules: {
          'tools/no-static-engine-import': 'error',
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: ['@tools/web', ...TOOL_PACKAGE_PATTERNS],
                  message:
                    'Tool packages may depend only on @tools/ui, @tools/core, and lazily imported @tools/engine-* (never sibling Tools or @tools/web).',
                },
                {
                  regex: SIBLING_TOOL_RELATIVE_REGEX,
                  message:
                    'Tool packages cannot import sibling Tools or apps/web via relative paths.',
                },
                {
                  group: ['client-zip', 'client-zip/*'],
                  message:
                    'Import buildSafeZipBlob from "@tools/core" instead of importing "client-zip" directly.',
                },
              ],
            },
          ],
        },
      },
      // Boundary Tier 5: apps/web must only import Tools lazily via dynamic import() in routes.ts and never Engines
      {
        files: ['apps/web/**/*.{ts,vue}'],
        rules: {
          'tools/no-static-tool-import': 'error',
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: TOOL_PACKAGE_PATTERNS,
                  message:
                    'Only apps/web/src/toolLoaders.ts (or routes.ts) may lazily import Tool packages via () => import(...).',
                },
                {
                  group: ['@tools/engine-*', '@tools/engine-*/*'],
                  message: 'apps/web must never import Engine packages directly (ADR-0003).',
                },
                {
                  regex:
                    '^(\\.\\./)+(?:packages/)?(?:engines|tools)(?:/|$)|^(\\.\\./)+engine-[^/]+/',
                  message: 'apps/web cannot import Engine or Tool packages via relative paths.',
                },
                {
                  group: ['client-zip', 'client-zip/*'],
                  message:
                    'Import buildSafeZipBlob from "@tools/core" instead of importing "client-zip" directly.',
                },
              ],
            },
          ],
        },
      },
      {
        files: ['apps/web/src/routes.ts', 'apps/web/src/toolLoaders.ts'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  group: ['@tools/engine-*', '@tools/engine-*/*'],
                  message: 'apps/web must never import Engine packages directly (ADR-0003).',
                },
                {
                  regex: '^(\\.\\./)+(?:packages/)?(?:engines|engine-[^/]+)(?:/|$)',
                  message: 'apps/web cannot import Engine packages via relative paths.',
                },
                {
                  group: ['client-zip', 'client-zip/*'],
                  message:
                    'Import buildSafeZipBlob from "@tools/core" instead of importing "client-zip" directly.',
                },
              ],
            },
          ],
          'tools/no-static-tool-import': 'error',
        },
      },
    ],
  },
  test: {
    pool: 'threads',
    projects: [
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: ['apps/**/*.test.ts', ...DOM_PACKAGE_TEST_GLOBS],
        },
      },
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['packages/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**', ...DOM_PACKAGE_TEST_GLOBS],
        },
      },
    ],
  },
});
