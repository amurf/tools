import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import {
  buildOrganizedPdf,
  computeRasterScale,
  computeThumbnailScale,
  movePageItem,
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

const deterministicRasterizer: PageRasterizer = async (_asset, pageItem, opts) => {
  expect(opts.dpi).toBeGreaterThanOrEqual(150);
  expect(pageItem.sourcePageIndex).toBeGreaterThanOrEqual(0);
  return {
    bytes: ONE_BY_ONE_BLACK_PNG,
    mime: 'image/png',
    widthPt: 300,
    heightPt: 400,
  };
};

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

  it('bounds thumbnail scale to <= 0.5 MP and mobile raster scale to <= 16 MP', () => {
    const thumbScale = computeThumbnailScale(612, 792);
    expect(612 * thumbScale * (792 * thumbScale)).toBeLessThanOrEqual(500_005);

    const mobileRaster = computeRasterScale(2400, 3200, true, 200);
    expect(2400 * mobileRaster * (3200 * mobileRaster)).toBeLessThanOrEqual(16_000_050);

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
});
