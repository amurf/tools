import { SUITE_TOOLS, type ToolCategoryId, type ToolMeta } from './tools.ts';

export interface ToolCategoryMeta {
  readonly id: ToolCategoryId;
  readonly label: string;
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

export function groupToolsByCategory(
  tools: readonly ToolMeta[] = SUITE_TOOLS,
): readonly ToolCategoryGroup[] {
  return SUITE_TOOL_CATEGORIES.flatMap((category) => {
    const entries = tools.filter((tool) => tool.category === category.id);
    return entries.length > 0 ? [{ category, tools: entries }] : [];
  });
}
