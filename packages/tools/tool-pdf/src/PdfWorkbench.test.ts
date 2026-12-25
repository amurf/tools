import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as PdfEngineModule from './pdf-engine.ts';

const {
  mockGetPageCount,
  mockRenderThumbnails,
  mockRenderPreview,
  mockBuildOrganizedPdf,
  mockBuildSplitZip,
} = vi.hoisted(() => ({
  mockGetPageCount: vi.fn(),
  mockRenderThumbnails: vi.fn(),
  mockRenderPreview: vi.fn(),
  mockBuildOrganizedPdf: vi.fn(),
  mockBuildSplitZip: vi.fn(),
}));

vi.mock('./pdf-engine.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PdfEngineModule>();
  return {
    ...actual,
    getPdfPageCount: mockGetPageCount,
    renderPdfThumbnailsSequential: mockRenderThumbnails,
    renderPdfPagePreview: mockRenderPreview,
    buildOrganizedPdf: mockBuildOrganizedPdf,
    buildSplitPdfZip: mockBuildSplitZip,
  };
});

import PdfWorkbench from './PdfWorkbench.vue';

function makePdfFile(name = 'contract.pdf'): File {
  const bytes = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
  return new File([bytes], name, { type: 'application/pdf' });
}

describe('PdfWorkbench', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetPageCount.mockResolvedValue(2);
    mockRenderThumbnails.mockImplementation(
      async (
        _bytes: Uint8Array,
        indices: readonly number[],
        onThumb: (pageIndex: number, blob: Blob) => void,
      ) => {
        for (const idx of indices) {
          onThumb(idx, new Blob(['thumb'], { type: 'image/jpeg' }));
        }
      },
    );
    mockRenderPreview.mockResolvedValue(null);
    mockBuildOrganizedPdf.mockResolvedValue(new TextEncoder().encode('%PDF-1.5\n%%EOF\n'));
    mockBuildSplitZip.mockResolvedValue({
      blob: new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], { type: 'application/zip' }),
      filenames: ['page-001.pdf', 'page-002.pdf'],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('uses strict 1-click export without Download last export, collapsed Advanced disclosure, bg-paper canvas, and Reset', async () => {
    const user = userEvent.setup();
    render(PdfWorkbench);

    expect(
      screen.getByRole('heading', { level: 1, name: 'PDF Organizer & Redactor' }),
    ).toBeTruthy();

    await fireEvent.change(screen.getByLabelText('Choose PDFs or images'), {
      target: { files: [makePdfFile('contract.pdf')] },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Export PDF (2)' })).toBeTruthy();
    });

    // Inspector uses sentence-case title and collapsed InspectorDisclosure ("Advanced")
    expect(screen.getByRole('complementary', { name: 'PDF options' })).toBeTruthy();
    const advancedBtn = screen.getByRole('button', { name: /advanced/i });
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('switch', { name: /flatten all pages/i })).toBeNull();

    await user.click(advancedBtn);
    expect(advancedBtn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('switch', { name: /flatten all pages/i })).toBeTruthy();

    // Exporting triggers 1-click download and must NOT reveal a redundant "Download last export" link
    await user.click(screen.getByRole('button', { name: 'Export PDF (2)' }));
    await waitFor(() => {
      expect(mockBuildOrganizedPdf).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('link', { name: /download last export/i })).toBeNull();

    // Redact canvas uses semantic bg-paper token (never raw bg-white)
    await user.click(screen.getByRole('radio', { name: 'Redact' }));
    const canvas = await screen.findByRole('img', { name: 'Redaction canvas for page 1' });
    expect(canvas.className).toContain('bg-paper');
    expect(canvas.className).not.toContain('bg-white');

    // Reset returns cleanly to Stage 1
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByLabelText('Choose PDFs or images')).toBeTruthy();
  });
});
