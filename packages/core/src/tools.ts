export type ToolId =
  | 'pdf'
  | 'pdf-compress'
  | 'pdf-to-image'
  | 'pdf-to-md'
  | 'sign'
  | 'fill'
  | 'invoice'
  | 'resume'
  | 'ocr'
  | 'compress'
  | 'edit'
  | 'passport'
  | 'stitch'
  | 'scan'
  | 'bg'
  | 'gif'
  | 'video'
  | 'lock';

export type ToolCategoryId = 'pdf' | 'documents' | 'images' | 'video' | 'privacy';

export interface ToolMeta {
  readonly id: ToolId;
  readonly route: `/${ToolId}`;
  readonly name: string;
  readonly category: ToolCategoryId;
}

export const SUITE_NAME = 'amrf/Tools';
export const SUITE_VERSION = '0.1.0';
export const SUITE_ORIGIN = 'https://tools.amrf.dev';
export const SUITE_TAGLINE = 'Private, local-only browser tools.';
export const SUITE_REPO_URL = 'https://github.com/amurf/tools';
export const SUITE_SPONSORS_URL = 'https://github.com/sponsors/amurf';

function defineTool(id: ToolId, name: string, category: ToolCategoryId): ToolMeta {
  return { id, route: `/${id}`, name, category };
}

export const SUITE_TOOLS: readonly ToolMeta[] = [
  defineTool('pdf', 'PDF Organizer & Redactor', 'pdf'),
  defineTool('pdf-compress', 'PDF Size Compressor', 'pdf'),
  defineTool('pdf-to-image', 'PDF to Image', 'pdf'),
  defineTool('pdf-to-md', 'PDF to Markdown', 'pdf'),
  defineTool('sign', 'PDF Signer & Date Stamper', 'pdf'),
  defineTool('fill', 'PDF Form Filler', 'pdf'),
  defineTool('invoice', 'Invoice & Receipt Generator', 'documents'),
  defineTool('resume', 'Resume / CV Builder', 'documents'),
  defineTool('ocr', 'Image & PDF OCR', 'documents'),
  defineTool('compress', 'Image Compress & Convert', 'images'),
  defineTool('edit', 'Image Editor & Redactor', 'images'),
  defineTool('passport', 'Passport & ID Photo Sheet Maker', 'images'),
  defineTool('stitch', 'Screenshot Stitcher & ID Sheet', 'images'),
  defineTool('scan', 'Document & Receipt Scanner', 'images'),
  defineTool('bg', 'Background Remover', 'images'),
  defineTool('gif', 'Video to GIF & Frames', 'video'),
  defineTool('video', 'Video Trimmer & Compressor', 'video'),
  defineTool('lock', 'Secret Locker', 'privacy'),
];

export const SUITE_ROUTES: readonly string[] = /* @__PURE__ */ (() => [
  '/',
  '/about',
  ...SUITE_TOOLS.map((tool) => tool.route),
])();

export function getToolById(id: ToolId): ToolMeta {
  const found = SUITE_TOOLS.find((tool) => tool.id === id);
  if (!found) {
    throw new Error(`Unknown tool id: ${id}`);
  }
  return found;
}

export function normalizeRoutePath(route: string): string {
  const trimmed = route.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  return trimmed.replace(/\/+$/, '') || '/';
}

export function getRouteTitle(route: string): string {
  const normalized = normalizeRoutePath(route);
  if (normalized === '/') {
    return SUITE_NAME;
  }
  if (normalized === '/about') {
    return `About · ${SUITE_NAME}`;
  }
  const tool = SUITE_TOOLS.find((entry) => entry.route === normalized);
  return tool ? `${tool.name} · ${SUITE_NAME}` : `Page not found · ${SUITE_NAME}`;
}
