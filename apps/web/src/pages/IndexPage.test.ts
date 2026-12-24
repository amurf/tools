import { SUITE_TOOLS } from '@suite/core';
import { cleanup, render, screen, within } from '@testing-library/vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import IndexPage from './IndexPage.vue';

afterEach(() => {
  cleanup();
});

async function renderIndexPage() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: IndexPage },
      ...SUITE_TOOLS.map((tool) => ({ path: tool.route, component: { template: '<div />' } })),
    ],
  });
  await router.push('/');
  await router.isReady();
  return render(IndexPage, {
    global: {
      plugins: [router],
    },
  });
}

describe('IndexPage', () => {
  it('renders static Tool Category headings and omits empty categories', async () => {
    await renderIndexPage();

    const categoryHeadings = screen.getAllByRole('heading', { level: 2 });
    expect(categoryHeadings.map((el) => el.textContent.trim())).toEqual([
      'PDF',
      'Documents & Text',
      'Images & Photos',
      'Video',
      'Privacy & Security',
    ]);
  });

  it('groups each Tool inside its category section with its summary and zero search chrome', async () => {
    await renderIndexPage();

    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();

    const pdfRegion = screen.getByRole('region', { name: 'PDF' });
    expect(within(pdfRegion).getByRole('link', { name: /PDF Organizer & Redactor/i })).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /PDF to Image/i })).toBeTruthy();
    expect(within(pdfRegion).getByText(/rasterize-redact PDFs/i)).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /PDF to Markdown/i })).toBeTruthy();
    expect(
      within(pdfRegion).getByRole('link', { name: /PDF Signer & Date Stamper/i }),
    ).toBeTruthy();
    expect(within(pdfRegion).getByRole('link', { name: /PDF Form Filler/i })).toBeTruthy();

    const documentsRegion = screen.getByRole('region', { name: 'Documents & Text' });
    expect(
      within(documentsRegion).getByRole('link', { name: /Invoice & Receipt Generator/i }),
    ).toBeTruthy();
    expect(
      within(documentsRegion).getByRole('link', { name: /Resume \/ CV Builder/i }),
    ).toBeTruthy();

    const imagesRegion = screen.getByRole('region', { name: 'Images & Photos' });
    expect(
      within(imagesRegion).getByRole('link', { name: /Image Compress & Convert/i }),
    ).toBeTruthy();
    expect(
      within(imagesRegion).getByRole('link', { name: /Image Editor & Redactor/i }),
    ).toBeTruthy();
    expect(
      within(imagesRegion).getByRole('link', { name: /Document & Receipt Scanner/i }),
    ).toBeTruthy();

    const videoRegion = screen.getByRole('region', { name: 'Video' });
    expect(within(videoRegion).getByRole('link', { name: /Video to GIF & Frames/i })).toBeTruthy();
    expect(
      within(videoRegion).getByRole('link', { name: /Video Trimmer & Compressor/i }),
    ).toBeTruthy();

    const privacyRegion = screen.getByRole('region', { name: 'Privacy & Security' });
    expect(within(privacyRegion).getByRole('link', { name: /Secret Locker/i })).toBeTruthy();
  });
});
