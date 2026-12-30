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
    const pwa = createPwaState();
    app.provide(PWA_STATE_KEY, pwa);
    if (!import.meta.env.SSR) {
      pwa.start();
    }
  },
  {
    // Strip window.__INITIAL_STATE__ inline <script> from pre-rendered static HTML.
    transformState: () => '',
    useHead: false,
    registerComponents: false,
  },
);
