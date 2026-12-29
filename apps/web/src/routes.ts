import type { RouteRecordRaw } from 'vue-router';
import { SUITE_TOOLS, type ToolId } from '@suite/core';

// Keep ToolLazyLoader + TOOL_LOADERS split out of app.js so / and /about stay lean (ADR-0001).
const loadToolRoute = () => import('./toolRoute.ts');
const loadNotFoundPage = () => import('./pages/NotFoundPage.vue');

function isSaveDataEnabled(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn: unknown = Reflect.get(navigator, 'connection');
  return typeof conn === 'object' && conn !== null && Reflect.get(conn, 'saveData') === true;
}

/**
 * Warms the lazy Tool route loader + requested Tool workbench chunk on pointer/focus intent
 * so clicking from `/` transitions instantaneously without a loading flash.
 */
export function prefetchToolRoute(toolId: ToolId): void {
  if (import.meta.env.SSR || typeof window === 'undefined') return;
  if (!navigator.onLine || isSaveDataEnabled()) return;
  void loadToolRoute()
    .then((mod) => mod.loadToolModule(toolId))
    .catch(() => {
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
    component: loadToolRoute,
    props: { toolId: tool.id },
  })),
  {
    path: '/404',
    component: loadNotFoundPage,
  },
  {
    path: '/:pathMatch(.*)*',
    component: loadNotFoundPage,
  },
];
