export type ToolId = 'pdf' | 'compress' | 'edit' | 'lock';

export interface ToolMeta {
  readonly id: ToolId;
  readonly route: `/${ToolId}`;
  readonly name: string;
  readonly summary: string;
  readonly formats: string;
}

export const SUITE_NAME = 'Suite';
export const SUITE_VERSION = '0.1.0';
export const SUITE_TAGLINE = 'Private, local-only browser tools. Zero uploads, zero accounts.';
export const SUITE_REPO_URL = 'https://github.com/amurf/privacy-apps';
export const SUITE_SPONSORS_URL = 'https://github.com/sponsors/amurf';

export const SUITE_TOOLS: readonly ToolMeta[] = [
  {
    id: 'pdf',
    route: '/pdf',
    name: 'PDF Organizer & Redactor',
    summary:
      'Merge, reorder, rotate, split, strip metadata, and permanently rasterize-redact PDFs.',
    formats: 'PDF, JPEG, PNG',
  },
  {
    id: 'compress',
    route: '/compress',
    name: 'Image Compress & Convert',
    summary:
      'Batch optimize, resize, convert between JPEG, PNG, and WebP, and strip EXIF metadata.',
    formats: 'JPEG, PNG, WebP',
  },
  {
    id: 'edit',
    route: '/edit',
    name: 'Image Editor & Redactor',
    summary: 'Redact, annotate, crop, inspect EXIF metadata, and losslessly strip photo metadata.',
    formats: 'PNG, JPEG, WebP',
  },
  {
    id: 'lock',
    route: '/lock',
    name: 'Secret Locker',
    summary:
      'Encrypt text into zero-server #fragment links or lock any file into an encrypted .enc archive.',
    formats: 'Text or any local file (.enc)',
  },
] as const;

export const SUITE_ROUTES: readonly string[] = [
  '/',
  '/about',
  ...SUITE_TOOLS.map((tool) => tool.route),
];

export function getToolById(id: ToolId): ToolMeta {
  const found = SUITE_TOOLS.find((tool) => tool.id === id);
  if (!found) {
    throw new Error(`Unknown tool id: ${id}`);
  }
  return found;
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
