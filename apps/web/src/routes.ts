import type { Component } from 'vue';
import type { RouteRecordRaw } from 'vue-router';
import { SUITE_TOOLS, type ToolId } from '@suite/core';
import { ToolLazyLoader } from '@suite/ui';

type ToolModule = { readonly default: Component };
type ToolLoader = () => Promise<ToolModule>;

const TOOL_LOADERS: Readonly<Record<ToolId, ToolLoader>> = {
  pdf: () => import('@suite/tool-pdf'),
  'pdf-compress': () => import('@suite/tool-pdf-compress'),
  'pdf-to-image': () => import('@suite/tool-pdf-to-image'),
  'pdf-to-md': () => import('@suite/tool-pdf-to-md'),
  sign: () => import('@suite/tool-sign'),
  fill: () => import('@suite/tool-fill'),
  invoice: () => import('@suite/tool-invoice'),
  resume: () => import('@suite/tool-resume'),
  ocr: () => import('@suite/tool-ocr'),
  compress: () => import('@suite/tool-image-compress'),
  edit: () => import('@suite/tool-image-edit'),
  passport: () => import('@suite/tool-passport'),
  stitch: () => import('@suite/tool-stitch'),
  scan: () => import('@suite/tool-scan'),
  bg: () => import('@suite/tool-bg'),
  gif: () => import('@suite/tool-gif'),
  video: () => import('@suite/tool-video'),
  lock: () => import('@suite/tool-secret-locker'),
};

const loadedToolModules = new Map<ToolId, ToolModule>();
const inflightToolLoads = new Map<ToolId, Promise<ToolModule>>();

function getCachedToolComponent(toolId: ToolId): Component | null {
  if (import.meta.env.SSR) return null;
  return loadedToolModules.get(toolId)?.default ?? null;
}

function loadToolModule(toolId: ToolId): Promise<ToolModule> {
  if (!import.meta.env.SSR) {
    const cached = loadedToolModules.get(toolId);
    if (cached) return Promise.resolve(cached);
    const inflight = inflightToolLoads.get(toolId);
    if (inflight) return inflight;
  }

  const promise = TOOL_LOADERS[toolId]().then(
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
  void loadToolModule(toolId).catch(() => {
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
  ...SUITE_TOOLS.map((tool): RouteRecordRaw => ({
    path: tool.route,
    component: ToolLazyLoader,
    props: () => ({
      toolId: tool.id,
      load: () => loadToolModule(tool.id),
      initialComponent: getCachedToolComponent(tool.id),
    }),
  })),
];
