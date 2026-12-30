export const NON_TOOL_SCOPED_PACKAGES = new Set(['core', 'ui', 'web']);

/**
 * Returns `true` when an unscoped `@tools/<slug>` package slug represents a Tool package
 * (rather than `@tools/core`, `@tools/ui`, `@tools/web`, or `@tools/engine-*`).
 *
 * @param {string | undefined} slug
 * @returns {boolean}
 */
export function isToolPackageSlug(slug) {
  return Boolean(slug) && !NON_TOOL_SCOPED_PACKAGES.has(slug) && !slug.startsWith('engine-');
}

/**
 * Exact package-name matcher for `@tools/<tool>` entries in `package.json` manifests.
 * Anchors `core|ui|web` to `$` so future Tool slugs like `@tools/webp` or `@tools/core-diff`
 * are never misclassified as non-Tool packages.
 */
export const TOOL_PACKAGE_NAME_RE = /^@tools\/(?!(?:(?:core|ui|web)$|engine-))[a-z0-9-]+$/;

/**
 * Import/export specifier matcher for `@tools/<tool>` (and subpaths) without matching
 * `@tools/core`, `@tools/ui`, `@tools/web`, or `@tools/engine-*`.
 */
export const TOOL_PACKAGE_SPECIFIER_RE =
  /^@tools\/(?!(?:(?:core|ui|web)(?:\/|$)|engine-))[a-z0-9-]+(?:\/|$)/;

/**
 * Import/export specifier matcher for `@tools/engine-*` (and subpaths).
 */
export const ENGINE_PACKAGE_SPECIFIER_RE = /^@tools\/engine-[a-z0-9-]+(?:\/|$)/;

/**
 * Maps a Tool package slug (e.g. `pdf`, `image-compress`) to its emitted Rollup/Rolldown
 * chunk prefix (`tool-pdf`, `tool-image-compress`).
 *
 * @param {string} pkgSlug
 * @returns {string}
 */
export function toToolChunkName(pkgSlug) {
  return `tool-${pkgSlug}`;
}
