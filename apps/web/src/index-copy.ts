import type { ToolId } from '@suite/core';

export interface ToolIndexCopy {
  readonly summary: string;
  readonly label?: string;
}

/**
 * Index-row labels and per-Tool descriptions.
 * Imported only by `IndexPage.vue` (lazy route chunk) and build-time SSG metadata in
 * `apps/web/vite.config.ts` so per-Tool prose never enters the initial `app.js` Shell chunk.
 */
export const TOOL_COPY: Record<ToolId, ToolIndexCopy> = {
  pdf: {
    label: 'Organize & Redact',
    summary: 'Merge, reorder, split, strip metadata, and permanently rasterize-redact.',
  },
  'pdf-compress': {
    label: 'Compress',
    summary: 'Shrink losslessly or downsample images for portal caps.',
  },
  'pdf-to-image': {
    label: 'To Image',
    summary: 'Render pages to PNG, JPEG, or WebP with ZIP export.',
  },
  'pdf-to-md': {
    label: 'To Markdown',
    summary: 'Convert into structured Markdown with headings and tables.',
  },
  sign: {
    label: 'Sign & Stamp',
    summary: 'Draw, type, or stamp ink signatures and dates.',
  },
  fill: {
    label: 'Fill Forms',
    summary: 'Fill forms, type text, place marks, and sign.',
  },
  invoice: {
    label: 'Invoice & Receipt',
    summary: 'Build vector PDF invoices and receipts with JSON templates.',
  },
  resume: {
    label: 'Resume / CV',
    summary: 'Build ATS-clean PDF resumes with portable JSON files.',
  },
  ocr: {
    summary: 'Extract English text from images and scanned PDFs.',
  },
  compress: {
    label: 'Compress & Convert',
    summary: 'Batch compress, resize, convert formats, and strip EXIF.',
  },
  edit: {
    label: 'Edit & Redact',
    summary: 'Redact, annotate, crop, inspect, and losslessly strip photo metadata.',
  },
  passport: {
    label: 'Passport & ID Sheet',
    summary: 'Frame passport photos, hit KB limits, and tile 4×6 sheets.',
  },
  stitch: {
    label: 'Screenshot Stitcher',
    summary: 'Stitch screenshots, photo grids, or ID sheets.',
  },
  scan: {
    label: 'Document Scanner',
    summary: 'Dewarp document photos, clean shadows, and export PDFs.',
  },
  bg: {
    summary: 'Cut out portraits and objects to transparent PNG.',
  },
  gif: {
    label: 'To GIF & Frames',
    summary: 'Trim clips into GIFs or EXIF-free still frames.',
  },
  video: {
    label: 'Trim & Compress',
    summary: 'Trim, resize, mute, and compress MP4 clips.',
  },
  lock: {
    summary: 'Encrypt text into #fragment links or lock .enc files.',
  },
};
