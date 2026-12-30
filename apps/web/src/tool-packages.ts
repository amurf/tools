import type { ToolId } from '@suite/core';

/**
 * Exhaustive compile-time map from Tool ID to workspace package directory name (`packages/tools/<pkg>`).
 * Consumed at build time by `vite.config.ts` to emit `toolPackagesByRoute` into `dist-graph.json`
 * without regex-scraping `toolLoaders.ts` and without adding any bytes to the client Shell bundle.
 */
export const TOOL_PACKAGE_BY_ID: Readonly<Record<ToolId, string>> = {
  pdf: 'tool-pdf',
  'pdf-compress': 'tool-pdf-compress',
  'pdf-to-image': 'tool-pdf-to-image',
  'pdf-to-md': 'tool-pdf-to-md',
  sign: 'tool-sign',
  fill: 'tool-fill',
  invoice: 'tool-invoice',
  resume: 'tool-resume',
  ocr: 'tool-ocr',
  compress: 'tool-image-compress',
  edit: 'tool-image-edit',
  passport: 'tool-passport',
  stitch: 'tool-stitch',
  scan: 'tool-scan',
  bg: 'tool-bg',
  gif: 'tool-gif',
  video: 'tool-video',
  lock: 'tool-secret-locker',
};
