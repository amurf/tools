import type { ToolId } from '@tools/core';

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
