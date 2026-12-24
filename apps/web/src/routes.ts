import type { RouteRecordRaw } from 'vue-router';

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'index',
    component: () => import('./pages/IndexPage.vue'),
  },
  {
    path: '/about',
    name: 'about',
    component: () => import('./pages/AboutPage.vue'),
    meta: {
      isAboutPage: true,
    },
  },
  {
    path: '/pdf',
    name: 'tool-pdf',
    component: () => import('@suite/tool-pdf'),
  },
  {
    path: '/pdf-to-image',
    name: 'tool-pdf-to-image',
    component: () => import('@suite/tool-pdf-to-image'),
  },
  {
    path: '/pdf-to-md',
    name: 'tool-pdf-to-md',
    component: () => import('@suite/tool-pdf-to-md'),
  },
  {
    path: '/sign',
    name: 'tool-sign',
    component: () => import('@suite/tool-sign'),
  },
  {
    path: '/compress',
    name: 'tool-compress',
    component: () => import('@suite/tool-image-compress'),
  },
  {
    path: '/edit',
    name: 'tool-edit',
    component: () => import('@suite/tool-image-edit'),
  },
  {
    path: '/lock',
    name: 'tool-lock',
    component: () => import('@suite/tool-secret-locker'),
  },
];
