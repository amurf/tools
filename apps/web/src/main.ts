import { ViteSSG } from 'vite-ssg';
import '@tools/ui/styles/font.css';
import './styles/app.css';
import App from './App.vue';
import { createPwaState, PWA_STATE_KEY } from './pwa.ts';
import { routes } from './routes.ts';

export const createApp = ViteSSG(
  App,
  { routes },
  ({ app }) => {
    app.provide(PWA_STATE_KEY, createPwaState());
  },
  {
    hydration: import.meta.env.PROD,
    // Strip window.__INITIAL_STATE__ inline <script> from pre-rendered static HTML.
    transformState: () => '',
    useHead: false,
    registerComponents: false,
  },
);
