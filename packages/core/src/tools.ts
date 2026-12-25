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

export interface ToolCategoryMeta {
  readonly id: ToolCategoryId;
  readonly label: string;
}

export interface ToolMeta {
  readonly id: ToolId;
  readonly route: `/${ToolId}`;
  readonly name: string;
  readonly category: ToolCategoryId;
}

export interface ToolCategoryGroup {
  readonly category: ToolCategoryMeta;
  readonly tools: readonly ToolMeta[];
}

export const SUITE_TOOL_CATEGORIES: readonly ToolCategoryMeta[] = [
  { id: 'pdf', label: 'PDF' },
  { id: 'documents', label: 'Documents & Text' },
  { id: 'images', label: 'Images & Photos' },
  { id: 'video', label: 'Video' },
  { id: 'privacy', label: 'Privacy & Security' },
] as const;

export const SUITE_NAME = 'Suite';
export const SUITE_VERSION = '0.1.0';
export const SUITE_TAGLINE = 'Private, local-only browser tools. Zero uploads, zero accounts.';
export const SUITE_REPO_URL = 'https://github.com/amurf/privacy-apps';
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

export function groupToolsByCategory(
  tools: readonly ToolMeta[] = SUITE_TOOLS,
): readonly ToolCategoryGroup[] {
  return SUITE_TOOL_CATEGORIES.flatMap((category) => {
    const entries = tools.filter((tool) => tool.category === category.id);
    return entries.length > 0 ? [{ category, tools: entries }] : [];
  });
}

export function getRouteTitle(route: string): string {
  if (route === '/') {
    return SUITE_NAME;
  }
  if (route === '/about') {
    return `About · ${SUITE_NAME}`;
  }
  const tool = SUITE_TOOLS.find((entry) => entry.route === route);
  return tool ? `${tool.name} · ${SUITE_NAME}` : SUITE_NAME;
}
