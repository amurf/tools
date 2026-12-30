import type { ToolId } from '@tools/core';

export type ToolIndexCopy = Readonly<{ summary: string; label?: string }>;

const copy = (summary: string, label?: string): ToolIndexCopy =>
  label ? { label, summary } : { summary };

export const TOOL_COPY: Record<ToolId, ToolIndexCopy> = {
  pdf: copy('Merge, reorder, split, strip metadata, and permanently redact.', 'Organize & Redact'),
  'pdf-compress': copy('Shrink losslessly or downsample images for portal caps.', 'Compress'),
  'pdf-to-image': copy('Render pages to PNG, JPEG, or WebP with ZIP export.', 'To Image'),
  'pdf-to-md': copy('Convert into structured Markdown with headings and tables.', 'To Markdown'),
  sign: copy('Draw, type, or stamp ink signatures and dates.', 'Sign & Stamp'),
  fill: copy('Fill forms, type text, place marks, and sign.', 'Fill Forms'),
  invoice: copy('Build vector PDF invoices and receipts with JSON templates.', 'Invoice & Receipt'),
  resume: copy('Build ATS-clean PDF resumes with portable JSON files.', 'Resume / CV'),
  ocr: copy('Extract English text from images and scanned PDFs.'),
  compress: copy('Batch compress, resize, convert formats, and strip EXIF.', 'Compress & Convert'),
  edit: copy(
    'Redact, annotate, crop, inspect, and losslessly strip photo metadata.',
    'Edit & Redact',
  ),
  passport: copy(
    'Frame passport photos, hit KB limits, and tile 4×6 sheets.',
    'Passport & ID Sheet',
  ),
  stitch: copy('Stitch screenshots, photo grids, or ID sheets.', 'Screenshot Stitcher'),
  scan: copy('Dewarp document photos, clean shadows, and export PDFs.', 'Document Scanner'),
  bg: copy('Cut out portraits and objects to transparent PNG.'),
  gif: copy('Trim clips into GIFs or EXIF-free still frames.', 'To GIF & Frames'),
  video: copy('Trim, resize, mute, and compress MP4 clips.', 'Trim & Compress'),
  lock: copy('Encrypt text into #fragment links or lock .enc files.'),
};
