import type { RouteRecordRaw } from 'vue-router';
import { TOOLS, type ToolId } from '@tools/core';

const loadToolRoute = () => import('./toolRoute.ts');
const loadNotFoundPage = () => import('./pages/NotFoundPage.vue');

function isSaveDataEnabled(): boolean {
  const conn: unknown =
    typeof navigator === 'undefined' ? null : Reflect.get(navigator, 'connection');
  return typeof conn === 'object' && conn !== null && Reflect.get(conn, 'saveData') === true;
}

export function prefetchToolRoute(toolId: ToolId): void {
  if (
    import.meta.env.SSR ||
    typeof window === 'undefined' ||
    !navigator.onLine ||
    isSaveDataEnabled()
  ) {
    return;
  }
  void loadToolRoute()
    .then((mod) => mod.loadToolModule(toolId))
    .catch(() => {});
}

export const routes: RouteRecordRaw[] = [
  { path: '/', component: () => import('./pages/IndexPage.vue') },
  { path: '/about', component: () => import('./pages/AboutPage.vue') },
  ...TOOLS.map((tool): RouteRecordRaw => ({
    path: tool.route,
    component: loadToolRoute,
    props: { toolId: tool.id },
  })),
  { path: '/404', component: loadNotFoundPage },
  { path: '/:pathMatch(.*)*', component: loadNotFoundPage },
];
