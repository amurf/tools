import {
  SUITE_TOOLS,
  type ToolCategoryGroup,
  type ToolCategoryId,
  type ToolCategoryMeta,
  type ToolMeta,
} from './tools.ts';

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
