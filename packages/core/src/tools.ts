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

export const TOOLS_NAME = 'amrf/Tools';
export const TOOLS_VERSION = '1.0.0';
export const TOOLS_ORIGIN = 'https://tools.amrf.dev';
export const TOOLS_TAGLINE = 'Private, local-only browser tools';
export const TOOLS_REPO_URL = 'https://github.com/amurf/tools';
export const TOOLS_SPONSORS_URL = 'https://github.com/sponsors/amurf';

function defineTool(id: ToolId, name: string, category: ToolCategoryId): ToolMeta {
  return { id, route: `/${id}`, name, category };
}

export const TOOLS: readonly ToolMeta[] = [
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

export const TOOLS_ROUTES: readonly string[] = /* @__PURE__ */ (() => [
  '/',
  '/about',
  ...TOOLS.map((tool) => tool.route),
])();

export function getToolById(id: ToolId): ToolMeta {
  const found = TOOLS.find((tool) => tool.id === id);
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
    return `${TOOLS_NAME} · ${TOOLS_TAGLINE}`;
  }
  if (normalized === '/about') {
    return `About · ${TOOLS_NAME}`;
  }
  const tool = TOOLS.find((entry) => entry.route === normalized);
  return tool ? `${tool.name} — Free Local Tool · ${TOOLS_NAME}` : `Page not found · ${TOOLS_NAME}`;
}
