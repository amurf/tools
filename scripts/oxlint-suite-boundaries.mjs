import { definePlugin, defineRule } from 'vite-plus/lint/plugins';

const TOOL_SPECIFIER_REGEX =
  /^(?:@suite\/tool-|(?:\.\.\/)+(?:packages\/)?(?:tools|tool-[^/]+)(?:\/|$))/;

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
      if (typeof value === 'string' && TOOL_SPECIFIER_REGEX.test(value)) {
        context.report({ node: node.source, messageId: 'staticToolImport' });
      }
    }
    return {
      ImportDeclaration: checkStaticSource,
      ExportNamedDeclaration: checkStaticSource,
      ExportAllDeclaration: checkStaticSource,
      ImportExpression(node) {
        const value = node.source?.value;
        if (
          typeof value === 'string' &&
          TOOL_SPECIFIER_REGEX.test(value) &&
          !isInsideFunction(node)
        ) {
          context.report({ node: node.source, messageId: 'eagerDynamicToolImport' });
        }
      },
    };
  },
});

export default definePlugin({
  meta: { name: 'suite' },
  rules: {
    'no-static-tool-import': noStaticToolImport,
  },
});
