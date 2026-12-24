import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/vue';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  PdfToMdError,
  type extractPdfPages as ExtractFn,
  type inspectPdfPageCount as InspectFn,
} from './pdf-to-md-engine.ts';
import type * as PdfToMdEngineModule from './pdf-to-md-engine.ts';

const inspectMock = vi.fn<typeof InspectFn>();
const extractMock = vi.fn<typeof ExtractFn>();

vi.mock('./pdf-to-md-engine.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PdfToMdEngineModule>();
  return {
    ...actual,
    inspectPdfPageCount: (...args: Parameters<typeof InspectFn>): ReturnType<typeof InspectFn> =>
      inspectMock(...args),
    extractPdfPages: (...args: Parameters<typeof ExtractFn>): ReturnType<typeof ExtractFn> =>
      extractMock(...args),
  };
});

import PdfToMdWorkbench from './PdfToMdWorkbench.vue';

describe('PdfToMdWorkbench', () => {
  beforeEach(() => {
    inspectMock.mockReset();
    extractMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('stays in Stage 1 with an inline error when an encrypted or invalid PDF fails inspection', async () => {
    inspectMock.mockRejectedValueOnce(
      new PdfToMdError(
        'ENCRYPTED_PDF',
        'This PDF is password-protected or encrypted. Unlock it first before converting.',
      ),
    );

    render(PdfToMdWorkbench);
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'locked.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/password-protected|encrypted/i);
    });

    // Must remain in Stage 1 (dropzone still visible, NOT trapped in Stage 2)
    expect(screen.getByText('Drop a PDF to convert to Markdown')).toBeTruthy();
    expect(screen.queryByLabelText('Converted Markdown')).toBeNull();
  });

  it('keeps Preview synced with manual Markdown edits', async () => {
    const user = userEvent.setup();

    inspectMock.mockResolvedValueOnce(1);
    extractMock.mockResolvedValueOnce({
      totalPages: 1,
      isScannedOrEmpty: false,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          spans: [
            {
              str: 'Initial Heading',
              x: 72,
              y: 720,
              width: 140,
              height: 20,
              fontSize: 20,
              fontName: 'Helvetica-Bold',
              hasEOL: true,
            },
          ],
        },
      ],
    });

    render(PdfToMdWorkbench);
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'report.pdf', {
      type: 'application/pdf',
    });
    await fireEvent.change(screen.getByLabelText('Choose PDF'), { target: { files: [pdfFile] } });

    const editor = await screen.findByLabelText<HTMLTextAreaElement>('Converted Markdown');
    await waitFor(() => {
      expect(editor.value).toContain('Initial Heading');
    });

    await user.clear(editor);
    await user.type(editor, '# Custom Edited Title\n\nUpdated paragraph body.');

    await user.click(screen.getByRole('radio', { name: 'Preview' }));
    expect(screen.getByText('Custom Edited Title')).toBeTruthy();
    expect(screen.getByText('Updated paragraph body.')).toBeTruthy();
  });
});
