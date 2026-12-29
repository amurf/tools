import type { Component } from 'vue';
import type { RouteRecordRaw } from 'vue-router';
import { SUITE_TOOLS, type ToolId } from '@suite/core';
import { ToolLazyLoader } from '@suite/ui';

type ToolModule = { readonly default: Component };
type ToolLoader = () => Promise<ToolModule>;

interface ToolRouteDefinition {
  readonly path: `/${ToolId}`;
  readonly load: ToolLoader;
}

const TOOL_ROUTE_DEFS: readonly ToolRouteDefinition[] = [
  { path: '/pdf', load: () => import('@suite/tool-pdf') },
  { path: '/pdf-compress', load: () => import('@suite/tool-pdf-compress') },
  { path: '/pdf-to-image', load: () => import('@suite/tool-pdf-to-image') },
  { path: '/pdf-to-md', load: () => import('@suite/tool-pdf-to-md') },
  { path: '/sign', load: () => import('@suite/tool-sign') },
  { path: '/fill', load: () => import('@suite/tool-fill') },
  { path: '/invoice', load: () => import('@suite/tool-invoice') },
  { path: '/resume', load: () => import('@suite/tool-resume') },
  { path: '/ocr', load: () => import('@suite/tool-ocr') },
  { path: '/compress', load: () => import('@suite/tool-image-compress') },
  { path: '/edit', load: () => import('@suite/tool-image-edit') },
  { path: '/passport', load: () => import('@suite/tool-passport') },
  { path: '/stitch', load: () => import('@suite/tool-stitch') },
  { path: '/scan', load: () => import('@suite/tool-scan') },
  { path: '/bg', load: () => import('@suite/tool-bg') },
  { path: '/gif', load: () => import('@suite/tool-gif') },
  { path: '/video', load: () => import('@suite/tool-video') },
  { path: '/lock', load: () => import('@suite/tool-secret-locker') },
];

const TOOL_ID_BY_ROUTE = new Map<string, ToolId>(SUITE_TOOLS.map((tool) => [tool.route, tool.id]));
const TOOL_DEFS_BY_ID = new Map<ToolId, ToolRouteDefinition>();
for (const def of TOOL_ROUTE_DEFS) {
  const id = TOOL_ID_BY_ROUTE.get(def.path);
  if (id) TOOL_DEFS_BY_ID.set(id, def);
}

const loadedToolModules = new Map<ToolId, ToolModule>();
const inflightToolLoads = new Map<ToolId, Promise<ToolModule>>();

function getCachedToolComponent(toolId: ToolId): Component | null {
  if (import.meta.env.SSR) return null;
  return loadedToolModules.get(toolId)?.default ?? null;
}

function loadToolModule(toolId: ToolId, load: ToolLoader): Promise<ToolModule> {
  if (!import.meta.env.SSR) {
    const cached = loadedToolModules.get(toolId);
    if (cached) return Promise.resolve(cached);
    const inflight = inflightToolLoads.get(toolId);
    if (inflight) return inflight;
  }

  const promise = load().then(
    (mod) => {
      if (!import.meta.env.SSR) {
        loadedToolModules.set(toolId, mod);
        inflightToolLoads.delete(toolId);
      }
      return mod;
    },
    (error: unknown) => {
      if (!import.meta.env.SSR) {
        inflightToolLoads.delete(toolId);
      }
      throw error;
    },
  );

  if (!import.meta.env.SSR) {
    inflightToolLoads.set(toolId, promise);
  }
  return promise;
}

function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn: unknown = Reflect.get(navigator, 'connection');
  return typeof conn === 'object' && conn !== null && Reflect.get(conn, 'saveData') === true;
}

/**
 * Warms a Tool's lazy workbench chunk + shared UI assets on pointer/focus intent
 * so clicking from `/` transitions instantaneously without a loading flash.
 */
export function prefetchToolRoute(toolId: ToolId): void {
  if (import.meta.env.SSR || typeof window === 'undefined') return;
  if (!navigator.onLine || isSaveDataEnabled()) return;
  if (loadedToolModules.has(toolId) || inflightToolLoads.has(toolId)) return;
  const def = TOOL_DEFS_BY_ID.get(toolId);
  if (!def) return;
  void loadToolModule(toolId, def.load).catch(() => {
    // Ignore transient prefetch failures; navigation triggers normal Retry UX.
  });
}

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: () => import('./pages/IndexPage.vue'),
  },
  {
    path: '/about',
    component: () => import('./pages/AboutPage.vue'),
  },
  ...TOOL_ROUTE_DEFS.flatMap((def): RouteRecordRaw[] => {
    const toolId = TOOL_ID_BY_ROUTE.get(def.path);
    if (!toolId) return [];
    return [
      {
        path: def.path,
        component: ToolLazyLoader,
        props: () => ({
          toolId,
          load: () => loadToolModule(toolId, def.load),
          initialComponent: getCachedToolComponent(toolId),
        }),
      },
    ];
  }),
];
