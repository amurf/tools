import { describe, expect, it } from 'vite-plus/test';
import {
  SUITE_NAME,
  SUITE_ORIGIN,
  SUITE_ROUTES,
  SUITE_TOOLS,
  SUITE_TOOL_CATEGORIES,
  getRouteTitle,
  getToolById,
  groupToolsByCategory,
  type ToolMeta,
} from './index.ts';

describe('tools registry and canonical Tool Categories', () => {
  it('keeps SUITE_TOOLS Shell metadata lean without index-only summaries or formats', () => {
    for (const tool of SUITE_TOOLS) {
      const keys = Object.keys(tool);
      expect(keys).toHaveLength(4);
      expect(new Set(keys)).toEqual(new Set(['category', 'id', 'name', 'route']));
    }
  });

  it('groups registered Tools in canonical category order and omits empty categories', () => {
    const allGroups = groupToolsByCategory();
    expect(allGroups.map((group) => group.category)).toEqual(SUITE_TOOL_CATEGORIES);
    expect(allGroups.flatMap((group) => group.tools)).toHaveLength(SUITE_TOOLS.length);

    const subset: readonly ToolMeta[] = [
      { id: 'lock', route: '/lock', name: 'Secret Locker', category: 'privacy' },
      { id: 'pdf', route: '/pdf', name: 'PDF Organizer & Redactor', category: 'pdf' },
      { id: 'gif', route: '/gif', name: 'Video to GIF & Frames', category: 'video' },
    ];
    const partialGroups = groupToolsByCategory(subset);
    expect(partialGroups.map((group) => group.category.id)).toEqual(['pdf', 'video', 'privacy']);
    expect(partialGroups[0]?.tools.map((tool) => tool.id)).toEqual(['pdf']);
  });

  it('derives canonical routes, route titles, and tool lookups across every registered Tool', () => {
    expect(SUITE_ORIGIN).toMatch(/^https:\/\/[^/]+$/);
    expect(SUITE_ROUTES).toEqual(['/', '/about', ...SUITE_TOOLS.map((tool) => tool.route)]);
    expect(getRouteTitle('/')).toBe(SUITE_NAME);
    expect(getRouteTitle('/about')).toBe(`About · ${SUITE_NAME}`);
    expect(getRouteTitle('/about/')).toBe(`About · ${SUITE_NAME}`);
    expect(getRouteTitle('/lock/')).toBe(`Secret Locker · ${SUITE_NAME}`);
    expect(getRouteTitle('/404')).toBe(`Page not found · ${SUITE_NAME}`);
    expect(getRouteTitle('/unknown')).toBe(`Page not found · ${SUITE_NAME}`);

    for (const tool of SUITE_TOOLS) {
      expect(getRouteTitle(tool.route)).toBe(`${tool.name} · ${SUITE_NAME}`);
      expect(getToolById(tool.id)).toBe(tool);
    }
  });
});
