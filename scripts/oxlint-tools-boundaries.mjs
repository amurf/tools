import { definePlugin, defineRule } from 'vite-plus/lint/plugins';
import { ENGINE_PACKAGE_SPECIFIER_RE, TOOL_PACKAGE_SPECIFIER_RE } from './workspace-packages.mjs';

const TOOL_RELATIVE_SPECIFIER_RE = /^(?:\.\.\/)+(?:packages\/)?tools(?:\/|$)/;
const ENGINE_RELATIVE_SPECIFIER_RE =
  /^(?:(?:\.\.\/)+(?:packages\/)?engines(?:\/|$)|(?:\.\.\/)+engine-[^/]+\/)/;

function isToolSpecifier(value) {
  return TOOL_PACKAGE_SPECIFIER_RE.test(value) || TOOL_RELATIVE_SPECIFIER_RE.test(value);
}

function isEngineSpecifier(value) {
  return ENGINE_PACKAGE_SPECIFIER_RE.test(value) || ENGINE_RELATIVE_SPECIFIER_RE.test(value);
}

function isInsideFunction(node) {
  let cursor = node.parent;
  while (cursor) {
    if (
      cursor.type === 'ArrowFunctionExpression' ||
      cursor.type === 'FunctionExpression' ||
      cursor.type === 'FunctionDeclaration'
    ) {
      return true;
    }
    cursor = cursor.parent;
  }
  return false;
}

function isTypeOnlyImport(node) {
  if (node.importKind === 'type') return true;
  return (
    Array.isArray(node.specifiers) &&
    node.specifiers.length > 0 &&
    node.specifiers.every((spec) => spec.type === 'ImportSpecifier' && spec.importKind === 'type')
  );
}

function isTypeOnlyExport(node) {
  if (node.exportKind === 'type') return true;
  return (
    Array.isArray(node.specifiers) &&
    node.specifiers.length > 0 &&
    node.specifiers.every((spec) => spec.type === 'ExportSpecifier' && spec.exportKind === 'type')
  );
}

const noStaticToolImport = defineRule({
  meta: {
    type: 'problem',
    messages: {
      staticToolImport:
        'apps/web must import Tool packages exclusively via lazy dynamic () => import(...) calls.',
      eagerDynamicToolImport:
        'Tool dynamic import() in routes must be wrapped inside a lazy () => import(...) factory.',
    },
  },
  create(context) {
    function checkStaticSource(node) {
      const value = node.source?.value;
      if (typeof value === 'string' && isToolSpecifier(value)) {
        context.report({ node: node.source, messageId: 'staticToolImport' });
      }
    }
    return {
      ImportDeclaration: checkStaticSource,
      ExportNamedDeclaration: checkStaticSource,
      ExportAllDeclaration: checkStaticSource,
      ImportExpression(node) {
        const value = node.source?.value;
        if (typeof value === 'string' && isToolSpecifier(value) && !isInsideFunction(node)) {
          context.report({ node: node.source, messageId: 'eagerDynamicToolImport' });
        }
      },
    };
  },
});

const BANNED_TEST_IMPORTS = {
  vitest: 'Import Vitest APIs from "vite-plus/test" instead of "vitest".',
  '@vue/test-utils': 'Use "@testing-library/vue" and "@testing-library/user-event" instead.',
};

const noBannedTestImports = defineRule({
  meta: {
    type: 'problem',
    messages: {
      bannedTestImport: '{{message}}',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = node.source?.value;
        if (typeof source === 'string' && Object.hasOwn(BANNED_TEST_IMPORTS, source)) {
          context.report({
            node: node.source,
            messageId: 'bannedTestImport',
            data: { message: BANNED_TEST_IMPORTS[source] },
          });
        }
      },
    };
  },
});

const noRawPlaywrightLocator = defineRule({
  meta: {
    type: 'suggestion',
    messages: {
      rawLocator:
        'Prefer accessible Playwright queries (getByRole, getByLabel, getByText) over raw .locator() CSS selectors.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee?.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property?.type === 'Identifier' &&
          callee.property.name === 'locator'
        ) {
          context.report({ node: callee.property, messageId: 'rawLocator' });
        }
      },
    };
  },
});

const RAW_DOM_QUERY_METHODS = new Set(['querySelector', 'querySelectorAll']);

const noRawDomQuery = defineRule({
  meta: {
    type: 'suggestion',
    messages: {
      rawDomQuery:
        'Prefer accessible Testing Library queries (getByRole, getByLabelText, getByText, within) over raw .{{method}}() CSS selectors.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee?.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property?.type === 'Identifier' &&
          RAW_DOM_QUERY_METHODS.has(callee.property.name)
        ) {
          context.report({
            node: callee.property,
            messageId: 'rawDomQuery',
            data: { method: callee.property.name },
          });
        }
      },
    };
  },
});

const noStaticEngineImport = defineRule({
  meta: {
    type: 'problem',
    messages: {
      staticEngineImport:
        'Tool packages must import Engine packages lazily via dynamic import() (import type is allowed).',
      eagerDynamicEngineImport:
        'Engine dynamic import() must be deferred inside a function so heavy runtimes stay out of initial Tool chunks.',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        const value = node.source?.value;
        if (typeof value === 'string' && isEngineSpecifier(value) && !isTypeOnlyImport(node)) {
          context.report({ node: node.source, messageId: 'staticEngineImport' });
        }
      },
      ExportNamedDeclaration(node) {
        const value = node.source?.value;
        if (typeof value === 'string' && isEngineSpecifier(value) && !isTypeOnlyExport(node)) {
          context.report({ node: node.source, messageId: 'staticEngineImport' });
        }
      },
      ExportAllDeclaration(node) {
        const value = node.source?.value;
        if (typeof value === 'string' && isEngineSpecifier(value) && node.exportKind !== 'type') {
          context.report({ node: node.source, messageId: 'staticEngineImport' });
        }
      },
      ImportExpression(node) {
        const value = node.source?.value;
        if (typeof value === 'string' && isEngineSpecifier(value) && !isInsideFunction(node)) {
          context.report({ node: node.source, messageId: 'eagerDynamicEngineImport' });
        }
      },
    };
  },
});

const NON_LEGACY_PDFJS_REGEX = /^pdfjs-dist(?:\/build\/.*)?$/;
const SHELL_HOISTED_VUE_IMPORTS = new Set(['Teleport', 'TransitionGroup', 'defineAsyncComponent']);

const noNonLegacyPdfjs = defineRule({
  meta: {
    type: 'problem',
    messages: {
      nonLegacyPdfjs:
        'Import pdfjs-dist from "pdfjs-dist/legacy/build/pdf.mjs" (or "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url") for Node 24 and Safari 17/18 compatibility.',
    },
  },
  create(context) {
    function checkSource(node) {
      const value = node.source?.value;
      if (typeof value === 'string' && NON_LEGACY_PDFJS_REGEX.test(value)) {
        context.report({ node: node.source, messageId: 'nonLegacyPdfjs' });
      }
    }
    return {
      ImportDeclaration: checkSource,
      ExportNamedDeclaration: checkSource,
      ExportAllDeclaration: checkSource,
      ImportExpression: checkSource,
    };
  },
});

const noShellHoistedVueImports = defineRule({
  meta: {
    type: 'problem',
    messages: {
      shellHoistedVueImport:
        'Avoid importing "{{name}}" from "vue" — prefer native <dialog>, CSS layout, or dynamic () => import() to keep heavy Vue subsystems out of Shell app.js (ADR-0001, ADR-0009).',
    },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source?.value !== 'vue' || node.importKind === 'type') return;
        for (const spec of node.specifiers ?? []) {
          if (spec.type !== 'ImportSpecifier' || spec.importKind === 'type') continue;
          const importedName = spec.imported?.name;
          if (typeof importedName === 'string' && SHELL_HOISTED_VUE_IMPORTS.has(importedName)) {
            context.report({
              node: spec,
              messageId: 'shellHoistedVueImport',
              data: { name: importedName },
            });
          }
        }
      },
    };
  },
});

const safeWindowKeydown = defineRule({
  meta: {
    type: 'problem',
    messages: {
      missingGuards:
        'Global window "keydown" listeners must guard against editable targets and IME composition using isEditableTarget and isComposingEvent from "@tools/core" (or useKeyboardShortcuts from "@tools/ui").',
    },
  },
  create(context) {
    let hasEditableGuard = false;
    let hasComposingGuard = false;
    const keydownCalls = [];

    return {
      ImportDeclaration(node) {
        for (const spec of node.specifiers ?? []) {
          if (spec.type !== 'ImportSpecifier') continue;
          const importedName = spec.imported?.name;
          if (importedName === 'isEditableTarget') hasEditableGuard = true;
          if (importedName === 'isComposingEvent') hasComposingGuard = true;
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee?.type === 'MemberExpression' &&
          !callee.computed &&
          callee.object?.type === 'Identifier' &&
          (callee.object.name === 'window' || callee.object.name === 'globalThis') &&
          callee.property?.type === 'Identifier' &&
          callee.property.name === 'addEventListener' &&
          node.arguments?.[0]?.type === 'Literal' &&
          node.arguments[0].value === 'keydown'
        ) {
          keydownCalls.push(node);
        }
      },
      'Program:exit'() {
        if (keydownCalls.length === 0) return;
        if (hasEditableGuard && hasComposingGuard) return;
        for (const callNode of keydownCalls) {
          context.report({ node: callNode, messageId: 'missingGuards' });
        }
      },
    };
  },
});

const noUnsanitizedDownloadSink = defineRule({
  meta: {
    type: 'problem',
    messages: {
      unsanitizedDownloadSink:
        'Do not assign ".download =" directly; use triggerBrowserDownload() from "@tools/core" (or <ActionExportBar>) so download filenames are sanitized.',
    },
  },
  create(context) {
    return {
      AssignmentExpression(node) {
        const left = node.left;
        if (
          left?.type === 'MemberExpression' &&
          !left.computed &&
          left.property?.type === 'Identifier' &&
          left.property.name === 'download'
        ) {
          context.report({ node: left.property, messageId: 'unsanitizedDownloadSink' });
        } else if (
          left?.type === 'MemberExpression' &&
          left.computed &&
          left.property?.type === 'Literal' &&
          left.property.value === 'download'
        ) {
          context.report({ node: left.property, messageId: 'unsanitizedDownloadSink' });
        }
      },
    };
  },
});

export default definePlugin({
  meta: { name: 'tools' },
  rules: {
    'no-static-tool-import': noStaticToolImport,
    'no-static-engine-import': noStaticEngineImport,
    'no-banned-test-imports': noBannedTestImports,
    'no-raw-playwright-locator': noRawPlaywrightLocator,
    'no-raw-dom-query': noRawDomQuery,
    'no-non-legacy-pdfjs': noNonLegacyPdfjs,
    'no-shell-hoisted-vue-imports': noShellHoistedVueImports,
    'safe-window-keydown': safeWindowKeydown,
    'no-unsanitized-download-sink': noUnsanitizedDownloadSink,
  },
});
