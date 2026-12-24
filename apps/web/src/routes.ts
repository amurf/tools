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
    component: () => import('@suite/tool-pdf'),
  },
  {
    path: '/pdf-compress',
    component: () => import('@suite/tool-pdf-compress'),
  },
  {
    path: '/pdf-to-image',
    component: () => import('@suite/tool-pdf-to-image'),
  },
  {
    path: '/pdf-to-md',
    component: () => import('@suite/tool-pdf-to-md'),
  },
  {
    path: '/sign',
    component: () => import('@suite/tool-sign'),
  },
  {
    path: '/fill',
    component: () => import('@suite/tool-fill'),
  },
  {
    path: '/invoice',
    component: () => import('@suite/tool-invoice'),
  },
  {
    path: '/resume',
    component: () => import('@suite/tool-resume'),
  },
  {
    path: '/ocr',
    component: () => import('@suite/tool-ocr'),
  },
  {
    path: '/compress',
    component: () => import('@suite/tool-image-compress'),
  },
  {
    path: '/edit',
    component: () => import('@suite/tool-image-edit'),
  },
  {
    path: '/passport',
    component: () => import('@suite/tool-passport'),
  },
  {
    path: '/stitch',
    component: () => import('@suite/tool-stitch'),
  },
  {
    path: '/scan',
    component: () => import('@suite/tool-scan'),
  },
  {
    path: '/bg',
    component: () => import('@suite/tool-bg'),
  },
  {
    path: '/gif',
    component: () => import('@suite/tool-gif'),
  },
  {
    path: '/video',
    component: () => import('@suite/tool-video'),
  },
  {
    path: '/lock',
    component: () => import('@suite/tool-secret-locker'),
  },
];
