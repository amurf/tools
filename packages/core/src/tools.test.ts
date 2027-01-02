/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  TOOLS_NAME,
  TOOLS_ORIGIN,
  TOOLS_ROUTES,
  TOOLS_TAGLINE,
  TOOLS_VERSION,
  TOOLS,
  TOOL_CATEGORIES,
  getRouteTitle,
  getToolById,
  groupToolsByCategory,
  type ToolMeta,
} from './index.ts';

describe('tools registry and canonical Tool Categories', () => {
  it('keeps TOOLS Shell metadata lean without index-only summaries or formats', () => {
    for (const tool of TOOLS) {
      const keys = Object.keys(tool);
      expect(keys).toHaveLength(4);
      expect(new Set(keys)).toEqual(new Set(['category', 'id', 'name', 'route']));
    }
  });

  it('groups registered Tools in canonical category order and omits empty categories', () => {
    const allGroups = groupToolsByCategory();
    expect(allGroups.map((group) => group.category)).toEqual(TOOL_CATEGORIES);
    expect(allGroups.flatMap((group) => group.tools)).toHaveLength(TOOLS.length);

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
    expect(TOOLS_ORIGIN).toMatch(/^https:\/\/[^/]+$/);
    expect(TOOLS_ROUTES).toEqual(['/', '/about', ...TOOLS.map((tool) => tool.route)]);
    expect(getRouteTitle('/')).toBe(`${TOOLS_NAME} · ${TOOLS_TAGLINE}`);
    expect(getRouteTitle('/about')).toBe(`About · ${TOOLS_NAME}`);
    expect(getRouteTitle('/about/')).toBe(`About · ${TOOLS_NAME}`);
    expect(getRouteTitle('/lock/')).toBe(`Secret Locker — Free Local Tool · ${TOOLS_NAME}`);
    expect(getRouteTitle('/404')).toBe(`Page not found · ${TOOLS_NAME}`);
    expect(getRouteTitle('/unknown')).toBe(`Page not found · ${TOOLS_NAME}`);

    for (const tool of TOOLS) {
      expect(getRouteTitle(tool.route)).toBe(`${tool.name} — Free Local Tool · ${TOOLS_NAME}`);
      expect(getToolById(tool.id)).toBe(tool);
    }
  });

  it('keeps TOOLS_VERSION in sync with root package.json', () => {
    const rootPkgPath = path.resolve(import.meta.dirname, '../../../package.json');
    const rootPkg: unknown = JSON.parse(readFileSync(rootPkgPath, 'utf8'));
    expect(rootPkg).toMatchObject({ version: TOOLS_VERSION });
  });
});
