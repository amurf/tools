import { readFileSync } from 'node:fs';
import path from 'node:path';
import { computed, ref, shallowRef } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { cleanup, render, screen } from '@testing-library/vue';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { TOOLS_NAME } from '@tools/core';
import { PWA_STATE_KEY, type PwaState } from '../pwa.ts';
import AboutPage from './AboutPage.vue';

async function renderAbout(canInstallValue = false) {
  const canInstallRef = ref(canInstallValue);
  const pwaState: PwaState = {
    status: computed(() => 'idle'),
    canInstall: computed(() => canInstallRef.value),
    offlineUi: shallowRef(null),
    loadOfflineUi: vi.fn(async () => null),
    reloadForUpdate: vi.fn(async () => {}),
    promptInstall: vi.fn(async () => {}),
    start: vi.fn(),
  };

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/about', component: AboutPage },
    ],
  });
  await router.push('/about');
  await router.isReady();

  const view = render(AboutPage, {
    global: {
      plugins: [router],
      provide: { [PWA_STATE_KEY]: pwaState },
    },
  });

  return { view, canInstallRef, pwaState };
}

afterEach(() => {
  cleanup();
});

describe('AboutPage', () => {
  it('renders 3 semantic regions, a quiet index link, and keeps Install as a single secondary outline CTA', async () => {
    await renderAbout(true);

    expect(screen.getAllByRole('region')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Browse all tools' }).getAttribute('href')).toBe('/');

    const warmupBtn = screen.getByRole('button', {
      name: /download all tools for offline use/i,
    });
    const installBtn = screen.getByRole('button', { name: `Install ${TOOLS_NAME}` });

    expect(warmupBtn.className).toContain('ui-btn-primary');
    expect(installBtn.className).not.toContain('ui-btn-primary');
    expect(
      screen.getAllByRole('button').filter((b) => b.className.includes('ui-btn-primary')),
    ).toHaveLength(1);
  });

  it('hides the Install card when beforeinstallprompt has not fired', async () => {
    await renderAbout(false);

    expect(screen.queryByRole('button', { name: `Install ${TOOLS_NAME}` })).toBeNull();
  });

  it('resets ol list markers and button UA padding in tokens.css', () => {
    const repoRoot = path.resolve(import.meta.dirname, '../../../..');
    const tokensCss = readFileSync(
      path.join(repoRoot, 'packages/ui/src/styles/tokens.css'),
      'utf8',
    );

    expect(tokensCss).toMatch(/ul,\s*ol\s*\{[^}]*list-style:\s*none;/s);
    expect(tokensCss).toMatch(/button\s*\{[^}]*padding:\s*0;/s);
  });
});
