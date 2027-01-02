export const NON_TOOL_SCOPED_PACKAGES = new Set(['core', 'ui', 'web']);

export function isToolPackageSlug(slug) {
  return Boolean(slug) && !NON_TOOL_SCOPED_PACKAGES.has(slug) && !slug.startsWith('engine-');
}

export const TOOL_PACKAGE_NAME_RE = /^@tools\/(?!(?:(?:core|ui|web)$|engine-))[a-z0-9-]+$/;

export const TOOL_PACKAGE_SPECIFIER_RE =
  /^@tools\/(?!(?:(?:core|ui|web)(?:\/|$)|engine-))[a-z0-9-]+(?:\/|$)/;

export const ENGINE_PACKAGE_SPECIFIER_RE = /^@tools\/engine-[a-z0-9-]+(?:\/|$)/;

export function toToolChunkName(pkgSlug) {
  return `tool-${pkgSlug}`;
}
