import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vite-plus/test';
import {
  buildOrganizedPdf,
  computeRasterScale,
  computeThumbnailScale,
  movePageItem,
  rotatePageDegrees,
  type PdfPageItem,
  type PdfSourceAsset,
} from './pdf-engine.ts';

async function createSamplePdf(label: string, pageCount = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Confidential Title');
  doc.setAuthor('Alice Private');
  doc.setSubject('Secret Tax Return');
  doc.setCreator('SecretApp');
  doc.setProducer('SecretProducer');
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([300, 400]);
    page.drawText(`${label} - Page ${i + 1}`, { x: 24, y: 340, size: 16, font });
  }
  return doc.save();
}

describe('PDF Organizer engine', () => {
  it('merges multiple PDFs, reorders/rotates pages, and strips PDF Info + XMP metadata by default', async () => {
    const pdfA = await createSamplePdf('DocA', 2);
    const pdfB = await createSamplePdf('DocB', 1);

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

    // Move last page to first
    const reordered = movePageItem(initialPages, 2, 0);
    expect(reordered.map((p) => p.id)).toEqual(['p3', 'p1', 'p2']);

    const mergedBytes = await buildOrganizedPdf(sources, reordered, { stripMetadata: true });
    const loaded = await PDFDocument.load(mergedBytes);

    expect(loaded.getPageCount()).toBe(3);
    expect(loaded.getPage(2).getRotation().angle).toBe(90);

    // Info + XMP metadata completely stripped
    expect(loaded.getTitle() ?? '').toBe('');
    expect(loaded.getAuthor() ?? '').toBe('');
    expect(loaded.getSubject() ?? '').toBe('');
    expect(loaded.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    const rawLatin1 = new TextDecoder('latin1').decode(mergedBytes);
    expect(rawLatin1).not.toContain('Confidential Title');
    expect(rawLatin1).not.toContain('Alice Private');
  });

  it('bounds thumbnail scale to <= 0.5 MP and mobile raster scale to <= 16 MP', () => {
    const thumbScale = computeThumbnailScale(612, 792);
    expect(612 * thumbScale * (792 * thumbScale)).toBeLessThanOrEqual(500_005);

    const mobileRaster = computeRasterScale(2400, 3200, true, 200);
    expect(2400 * mobileRaster * (3200 * mobileRaster)).toBeLessThanOrEqual(16_000_050);
  });
});
