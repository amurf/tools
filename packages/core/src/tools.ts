export type ToolId = 'pdf' | 'pdf-to-image' | 'pdf-to-md' | 'sign' | 'compress' | 'edit' | 'lock';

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

export const SUITE_NAME = 'Suite';
export const SUITE_VERSION = '0.1.0';
export const SUITE_TAGLINE = 'Private, local-only browser tools. Zero uploads, zero accounts.';
export const SUITE_REPO_URL = 'https://github.com/amurf/privacy-apps';
export const SUITE_SPONSORS_URL = 'https://github.com/sponsors/amurf';

export const SUITE_TOOL_CATEGORIES: readonly ToolCategoryMeta[] = [
  { id: 'pdf', label: 'PDF' },
  { id: 'documents', label: 'Documents & Text' },
  { id: 'images', label: 'Images & Photos' },
  { id: 'video', label: 'Video' },
  { id: 'privacy', label: 'Privacy & Security' },
] as const;

export const SUITE_TOOLS: readonly ToolMeta[] = [
  {
    id: 'pdf',
    route: '/pdf',
    name: 'PDF Organizer & Redactor',
    category: 'pdf',
  },
  {
    id: 'pdf-to-image',
    route: '/pdf-to-image',
    name: 'PDF to Image',
    category: 'pdf',
  },
  {
    id: 'pdf-to-md',
    route: '/pdf-to-md',
    name: 'PDF to Markdown',
    category: 'pdf',
  },
  {
    id: 'sign',
    route: '/sign',
    name: 'PDF Signer & Date Stamper',
    category: 'pdf',
  },
  {
    id: 'compress',
    route: '/compress',
    name: 'Image Compress & Convert',
    category: 'images',
  },
  {
    id: 'edit',
    route: '/edit',
    name: 'Image Editor & Redactor',
    category: 'images',
  },
  {
    id: 'lock',
    route: '/lock',
    name: 'Secret Locker',
    category: 'privacy',
  },
] as const;

export const SUITE_ROUTES: readonly string[] = [
  '/',
  '/about',
  ...SUITE_TOOLS.map((tool) => tool.route),
];

export function groupToolsByCategory(
  tools: readonly ToolMeta[] = SUITE_TOOLS,
): readonly ToolCategoryGroup[] {
  const byCategory = new Map<ToolCategoryId, ToolMeta[]>();
  for (const tool of tools) {
    const existing = byCategory.get(tool.category);
    if (existing) {
      existing.push(tool);
    } else {
      byCategory.set(tool.category, [tool]);
    }
  }

  const groups: ToolCategoryGroup[] = [];
  for (const category of SUITE_TOOL_CATEGORIES) {
    const entries = byCategory.get(category.id);
    if (entries && entries.length > 0) {
      groups.push({ category, tools: entries });
    }
  }
  return groups;
}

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
