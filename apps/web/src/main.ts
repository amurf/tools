import { ViteSSG } from 'vite-ssg';
import '@tools/ui/styles/font.css';
import './styles/app.css';
import App from './App.vue';
import { createPwaState, PWA_STATE_KEY } from './pwa.ts';
import { routes } from './routes.ts';

export const createApp = ViteSSG(
  App,
  {
    routes,
    scrollBehavior: (to, from, savedPosition) => {
      if (savedPosition) return savedPosition;
      if (to.path === from.path) return false;
      return { top: 0, left: 0 };
    },
  },
  ({ app }) => {
    app.provide(PWA_STATE_KEY, createPwaState());
  },
  {
    hydration: import.meta.env.PROD,
    transformState: () => '',
    useHead: false,
    registerComponents: false,
  },
);
