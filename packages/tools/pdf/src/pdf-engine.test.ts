// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  buildOrganizedPdf,
  computeThumbnailScale,
  getPdfPageCount,
  movePageItem,
  renderPdfPagePreview,
  rotatePageDegrees,
  rotateRedactionBoxClockwise,
  type PageRasterizer,
  type PdfPageItem,
  type PdfSourceAsset,
} from './pdf-engine.ts';

// Minimal valid 1x1 black PNG used by test rasterizer to verify flattened image-only pages
const ONE_BY_ONE_BLACK_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0x60, 0x60, 0x60, 0x00,
  0x00, 0x00, 0x04, 0x00, 0x01, 0x27, 0x34, 0x27, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

async function createSamplePdf(pageTexts: readonly string[]): Promise<Uint8Array> {
  const { loadPdfLib } = await import('@tools/engine-pdf');
  const { PDFDocument, StandardFonts } = await loadPdfLib();
  const doc = await PDFDocument.create();
  doc.setTitle('Confidential Title');
  doc.setAuthor('Alice Private');
  doc.setSubject('Secret Tax Return');
  doc.setCreator('SecretApp');
  doc.setProducer('SecretProducer');
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const text of pageTexts) {
    const page = doc.addPage([300, 400]);
    page.drawText(text, { x: 24, y: 340, size: 16, font });
  }
  return doc.save();
}

async function extractTextPerPage(pdfBytes: Uint8Array): Promise<string[]> {
  const { loadPdfJs } = await import('@tools/engine-pdf');
  const { getDocument } = await loadPdfJs();
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  const task = getDocument({ data: copy, useSystemFonts: true });
  try {
    const pdf = await task.promise;
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
        .join(' ')
        .trim();
      out.push(text);
    }
    return out;
  } finally {
    await task.destroy();
  }
}

const deterministicRasterizer: PageRasterizer = async (_asset, _pageItem, opts) => {
  expect(opts.dpi).toBeGreaterThanOrEqual(150);
  return {
    bytes: ONE_BY_ONE_BLACK_PNG,
    mime: 'image/png',
    widthPt: 300,
    heightPt: 400,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('PDF Organizer & Redactor engine', () => {
  it('merges multiple PDFs, reorders/rotates pages, and strips PDF Info + XMP metadata by default', async () => {
    const pdfA = await createSamplePdf(['DocA Page 1', 'DocA Page 2']);
    const pdfB = await createSamplePdf(['DocB Page 1']);

    const sources = new Map<string, PdfSourceAsset>([
      ['src-a', { id: 'src-a', name: 'a.pdf', kind: 'pdf', bytes: pdfA }],
      ['src-b', { id: 'src-b', name: 'b.pdf', kind: 'pdf', bytes: pdfB }],
    ]);

    const initialPages: PdfPageItem[] = [
      {
        id: 'p1',
        sourceId: 'src-a',
        sourceName: 'a.pdf',
        sourceKind: 'pdf',
        sourcePageIndex: 0,
        rotation: 0,
        selected: false,
        redactions: [],
      },
      {
        id: 'p2',
        sourceId: 'src-a',
        sourceName: 'a.pdf',
        sourceKind: 'pdf',
        sourcePageIndex: 1,
        rotation: rotatePageDegrees(0),
        selected: true,
        redactions: [],
      },
      {
        id: 'p3',
        sourceId: 'src-b',
        sourceName: 'b.pdf',
        sourceKind: 'pdf',
        sourcePageIndex: 0,
        rotation: 0,
        selected: true,
        redactions: [],
      },
    ];

    const reordered = movePageItem(initialPages, 2, 0);
    expect(reordered.map((p) => p.id)).toEqual(['p3', 'p1', 'p2']);

    const mergedBytes = await buildOrganizedPdf(sources, reordered, { stripMetadata: true });
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFName } = await loadPdfLib();
    const loaded = await PDFDocument.load(mergedBytes);

    expect(loaded.getPageCount()).toBe(3);
    expect(loaded.getPage(2).getRotation().angle).toBe(90);

    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getAuthor() ?? '').toBe('');
    expect(loaded.getSubject() ?? '').toBe('');
    expect(loaded.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    const rawLatin1 = new TextDecoder('latin1').decode(mergedBytes);
    expect(rawLatin1).not.toContain('Confidential Title');
    expect(rawLatin1).not.toContain('Alice Private');
  });

  it('rasterizes and flattens redacted pages so pdfjs-dist extracts ZERO leaked text and zero metadata', async () => {
    const pdfBytes = await createSamplePdf([
      'SSN-999-88-7777 TOP SECRET',
      'PUBLIC SUMMARY PAGE TWO',
    ]);
    const sources = new Map<string, PdfSourceAsset>([
      ['doc', { id: 'doc', name: 'sensitive.pdf', kind: 'pdf', bytes: pdfBytes }],
    ]);

    const pages: PdfPageItem[] = [
      {
        id: 'p1',
        sourceId: 'doc',
        sourceName: 'sensitive.pdf',
        sourceKind: 'pdf',
        sourcePageIndex: 0,
        rotation: 0,
        selected: false,
        redactions: [{ id: 'r1', x: 0.05, y: 0.05, width: 0.9, height: 0.25 }],
      },
      {
        id: 'p2',
        sourceId: 'doc',
        sourceName: 'sensitive.pdf',
        sourceKind: 'pdf',
        sourcePageIndex: 1,
        rotation: 0,
        selected: false,
        redactions: [],
      },
    ];

    // Verify source PDF DOES contain extractable text before redaction
    const beforeText = await extractTextPerPage(pdfBytes);
    expect(beforeText[0]).toContain('SSN-999-88-7777');
    expect(beforeText[1]).toContain('PUBLIC SUMMARY PAGE TWO');

    // Redact page 1 only -> page 1 flattened (zero text), page 2 kept searchable
    const redactedPdf = await buildOrganizedPdf(sources, pages, {
      stripMetadata: true,
      flattenAllPages: false,
      rasterizePage: deterministicRasterizer,
    });
    const afterRedactedText = await extractTextPerPage(redactedPdf);
    expect(afterRedactedText[0]).toBe('');
    expect(afterRedactedText[1]).toContain('PUBLIC SUMMARY PAGE TWO');
    const rawRedacted = new TextDecoder('latin1').decode(redactedPdf);
    expect(rawRedacted).not.toContain('SSN-999-88-7777');
    expect(rawRedacted).not.toContain('Confidential Title');
    expect(rawRedacted).not.toContain('Alice Private');

    // Flatten all pages -> BOTH page 1 and page 2 have zero extractable text
    const flattenedAllPdf = await buildOrganizedPdf(sources, pages, {
      stripMetadata: true,
      flattenAllPages: true,
      rasterizePage: deterministicRasterizer,
    });
    const afterFlattenAllText = await extractTextPerPage(flattenedAllPdf);
    expect(afterFlattenAllText).toEqual(['', '']);
  });

  it('bounds thumbnail scale to <= 0.5 MP and rotates redaction boxes clockwise', () => {
    // Small letter page (< 0.5 MP) stays unscaled; large page (6 MP) clamps <= 0.5 MP
    expect(computeThumbnailScale(612, 792)).toBe(1);
    const largeThumbScale = computeThumbnailScale(2000, 3000);
    expect(largeThumbScale).toBeGreaterThan(0.25);
    expect(largeThumbScale).toBeLessThan(1);
    expect(2000 * largeThumbScale * (3000 * largeThumbScale)).toBeLessThanOrEqual(500_005);

    const rotatedBox = rotateRedactionBoxClockwise({
      id: 'b1',
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.25,
    });
    expect(rotatedBox).toEqual({
      id: 'b1',
      x: 0.5,
      y: 0.25,
      width: 0.25,
      height: 0.5,
    });
  });

  it('rejects encrypted PDFs upfront in getPdfPageCount', async () => {
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFString } = await loadPdfLib();
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    const encryptDict = doc.context.obj({
      Filter: 'Standard',
      V: 1,
      R: 2,
      O: PDFString.of('0123456789abcdef0123456789abcdef'),
      U: PDFString.of('0123456789abcdef0123456789abcdef'),
      P: -4,
    });
    doc.context.trailerInfo.Encrypt = doc.context.register(encryptDict);
    const encryptedBytes = await doc.save();

    await expect(getPdfPageCount(encryptedBytes)).rejects.toThrow(/encrypt|password/i);
  });

  it('renders rotated non-PDF image previews via offscreen canvas with swapped 90° dimensions and immediate canvas release', async () => {
    const drawImage = vi.fn();
    const rotate = vi.fn();
    const translate = vi.fn();
    const save = vi.fn();
    const restore = vi.fn();
    let recordedWidth = 0;
    let recordedHeight = 0;
    const observedCanvases: HTMLCanvasElement[] = [];

    const origGetContext = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'getContext',
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      value() {
        if (this instanceof HTMLCanvasElement) {
          observedCanvases.push(this);
        }
        return { save, restore, translate, rotate, drawImage };
      },
    });

    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
      mime?: string,
    ) {
      recordedWidth = this.width;
      recordedHeight = this.height;
      cb(new Blob([ONE_BY_ONE_BLACK_PNG], { type: mime ?? 'image/png' }));
    });

    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:rotated-img-preview');

    class MockImage extends EventTarget {
      naturalWidth = 800;
      naturalHeight = 400;
      set src(_val: string) {
        queueMicrotask(() => this.dispatchEvent(new Event('load')));
      }
    }
    vi.stubGlobal('Image', MockImage);

    const asset: PdfSourceAsset = {
      id: 'img-1',
      name: 'receipt.png',
      kind: 'png',
      bytes: ONE_BY_ONE_BLACK_PNG,
    };
    const pageItem: PdfPageItem = {
      id: 'pg-1',
      sourceId: 'img-1',
      sourceName: 'receipt.png',
      sourceKind: 'png',
      sourcePageIndex: 0,
      rotation: 90,
      selected: false,
      redactions: [],
    };

    try {
      const previewBlob = await renderPdfPagePreview(asset, pageItem);
      expect(previewBlob).toBeInstanceOf(Blob);
      // 800x400 rotated 90° clockwise becomes 400x800
      expect(recordedWidth).toBe(400);
      expect(recordedHeight).toBe(800);
      expect(rotate).toHaveBeenCalledWith(Math.PI / 2);
      expect(drawImage).toHaveBeenCalledTimes(1);
      // Canvas memory released immediately after toBlob
      const usedCanvas = observedCanvases[0];
      expect(usedCanvas).toBeDefined();
      expect(usedCanvas?.width).toBe(0);
      expect(usedCanvas?.height).toBe(0);
      expect(revokeSpy).toHaveBeenCalledWith('blob:rotated-img-preview');
    } finally {
      if (origGetContext) {
        Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', origGetContext);
      } else {
        Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
      }
    }
  });
});
