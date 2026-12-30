import type { ToolId } from '@tools/core';

/**
 * Exhaustive compile-time map from Tool ID to workspace package directory name (`packages/tools/<pkg>`).
 * Consumed at build time by `vite.config.ts` to emit `toolPackagesByRoute` into `dist-graph.json`
 * without regex-scraping `toolLoaders.ts` and without adding any bytes to the client Shell bundle.
 */
export const TOOL_PACKAGE_BY_ID: Readonly<Record<ToolId, string>> = {
  pdf: 'pdf',
  'pdf-compress': 'pdf-compress',
  'pdf-to-image': 'pdf-to-image',
  'pdf-to-md': 'pdf-to-md',
  sign: 'sign',
  fill: 'fill',
  invoice: 'invoice',
  resume: 'resume',
  ocr: 'ocr',
  compress: 'image-compress',
  edit: 'image-edit',
  passport: 'passport',
  stitch: 'stitch',
  scan: 'scan',
  bg: 'bg',
  gif: 'gif',
  video: 'video',
  lock: 'secret-locker',
};
