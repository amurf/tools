import { degrees, PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  PDF_MOBILE_MAX_RASTER_PIXELS,
  applyStampsAndExportPdf,
  computeInkStrokesBounds,
  computePdfPreviewScale,
  formatStampDate,
  inspectPdfDocument,
  PdfEncryptedError,
  type PdfPageStamp,
  type StampedPageRasterizer,
} from './index.ts';

// Minimal valid 1x1 dark PNG
const ONE_BY_ONE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function createMultiPagePdf(options: {
  readonly texts: readonly string[];
  readonly withMetadata?: boolean;
  readonly rotation?: 0 | 90 | 180 | 270;
  readonly cropBox?: readonly [number, number, number, number];
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (const text of options.texts) {
    const page = doc.addPage([600, 800]);
    if (options.cropBox) {
      page.setCropBox(...options.cropBox);
    }
    if (options.rotation) {
      page.setRotation(degrees(options.rotation));
    }
    page.drawText(text, { x: 80, y: 400, size: 18, font });
  }

  if (options.withMetadata) {
    doc.setTitle('Private Lease Agreement');
    doc.setAuthor('Jane Landlord');
    doc.setSubject('Lease 2026');
    doc.setKeywords(['confidential', 'lease']);
    doc.setCreator('DocGen');
    doc.setProducer('AcmePDF');
    const xmpStream = doc.context.flateStream('<x:xmpmeta>SecretOwnerXMP</x:xmpmeta>', {
      Type: 'Metadata',
      Subtype: 'XML',
    });
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmpStream));
  }

  return doc.save();
}

async function extractPageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const loadingTask = getDocument({ data: new Uint8Array(pdfBytes) });
  try {
    const pdf = await loadingTask.promise;
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      out.push(tc.items.map((item) => ('str' in item ? item.str : '')).join(' '));
      page.cleanup();
    }
    return out;
  } finally {
    await loadingTask.destroy();
  }
}

describe('engine-pdf signature stamping, selective flattening, and encrypted PDF handling', () => {
  it('computes tight ink stroke bounds and formats deterministic date presets', () => {
    expect(computeInkStrokesBounds([])).toBeNull();
    expect(computeInkStrokesBounds([[]])).toBeNull();

    expect(
      computeInkStrokesBounds([
        [
          { x: 10, y: 20 },
          { x: 85, y: 60 },
        ],
        [
          { x: 5, y: 30 },
          { x: 40, y: 12 },
        ],
      ]),
    ).toEqual({
      minX: 5,
      minY: 12,
      maxX: 85,
      maxY: 60,
      width: 80,
      height: 48,
    });

    const sampleDate = new Date(2026, 11, 24); // Dec 24, 2026 local
    expect(formatStampDate(sampleDate, 'iso')).toBe('2026-12-24');
    expect(formatStampDate(sampleDate, 'us')).toBe('12/24/2026');
    expect(formatStampDate(sampleDate, 'eu')).toBe('24/12/2026');
    expect(formatStampDate(sampleDate, 'long')).toBe('Dec 24, 2026');
  });

  it('rejects encrypted/password-protected PDFs cleanly with PdfEncryptedError', async () => {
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

    await expect(inspectPdfDocument(encryptedBytes)).rejects.toBeInstanceOf(PdfEncryptedError);
    await expect(applyStampsAndExportPdf(encryptedBytes, [])).rejects.toBeInstanceOf(
      PdfEncryptedError,
    );
  });

  it('inspects unencrypted PDF page count, geometries, and existing /Sig signatures', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setCropBox(20, 40, 500, 700);
    page.setRotation(degrees(90));

    const sigValueRef = doc.context.register(
      doc.context.obj({ Type: 'Sig', ByteRange: [0, 10, 20, 30] }),
    );
    const sigFieldRef = doc.context.register(
      doc.context.obj({ FT: 'Sig', T: PDFString.of('TenantSig'), V: sigValueRef }),
    );
    doc.catalog.set(
      PDFName.of('AcroForm'),
      doc.context.register(doc.context.obj({ Fields: [sigFieldRef] })),
    );

    const bytes = await doc.save();
    const info = await inspectPdfDocument(bytes);
    expect(info.pageCount).toBe(1);
    expect(info.signatures.hasSignatures).toBe(true);
    expect(info.signatures.fieldNames).toEqual(['TenantSig']);
    expect(info.pageGeometries[0]).toEqual({
      cropBox: { x: 20, y: 40, width: 500, height: 700 },
      rotation: 90,
    });
  });

  it('stamps signatures and dates accurately across 0°, 90°, 180°, and 270° rotated CropBox pages', async () => {
    const rotations = [0, 90, 180, 270] as const;

    for (const rotation of rotations) {
      const pdfBytes = await createMultiPagePdf({
        texts: [`Base-${rotation}`],
        rotation,
        cropBox: [30, 50, 440, 620],
      });

      const stamps: readonly PdfPageStamp[] = [
        {
          id: `sig-${rotation}`,
          kind: 'image',
          pageIndex: 0,
          rect: { x: 0.12, y: 0.65, width: 0.28, height: 0.1 },
          imageBytes: ONE_BY_ONE_PNG,
          mime: 'image/png',
        },
        {
          id: `date-${rotation}`,
          kind: 'text',
          pageIndex: 0,
          rect: { x: 0.55, y: 0.7, width: 0.25, height: 0.05 },
          text: `2026-12-24-${rotation}`,
        },
      ];

      const signedBytes = await applyStampsAndExportPdf(pdfBytes, stamps, {
        flattenMode: 'none',
        stripMetadata: true,
      });

      const loadingTask = getDocument({ data: new Uint8Array(signedBytes) });
      try {
        const pdfJsDoc = await loadingTask.promise;
        const pdfJsPage = await pdfJsDoc.getPage(1);
        const vp = pdfJsPage.getViewport({ scale: 1 });
        const tc = await pdfJsPage.getTextContent();
        const items: { readonly str: string; readonly tx: number; readonly ty: number }[] = [];
        for (const item of tc.items) {
          if (
            'str' in item &&
            typeof item.str === 'string' &&
            'transform' in item &&
            Array.isArray(item.transform) &&
            typeof item.transform[4] === 'number' &&
            typeof item.transform[5] === 'number'
          ) {
            items.push({ str: item.str, tx: item.transform[4], ty: item.transform[5] });
          }
        }
        const dateItem = items.find((item) => item.str.includes(`2026-12-24-${rotation}`));
        expect(dateItem).toBeDefined();
        expect(items.map((item) => item.str).join(' ')).toContain(`Base-${rotation}`);

        // Verify exact PDF bottom-left coordinate matches pdfjs viewport conversion
        const rawPt: unknown = vp.convertToPdfPoint(0.55 * vp.width, (0.7 + 0.05) * vp.height);
        const expectedX =
          Array.isArray(rawPt) && typeof rawPt[0] === 'number' ? rawPt[0] : Number.NaN;
        const expectedY =
          Array.isArray(rawPt) && typeof rawPt[1] === 'number' ? rawPt[1] : Number.NaN;
        expect(dateItem?.tx).toBeCloseTo(expectedX, 1);
        expect(dateItem?.ty).toBeCloseTo(expectedY, 1);
      } finally {
        await loadingTask.destroy();
      }
    }
  });

  it('selectively flattens only signed pages while keeping unsigned pages crisp vector PDF and strips Info/XMP metadata', async () => {
    const sourceBytes = await createMultiPagePdf({
      texts: ['SIGNED_PAGE_CONTRACT_CLAUSE', 'UNSIGNED_PAGE_VECTOR_APPENDIX'],
      withMetadata: true,
    });

    const stamps: readonly PdfPageStamp[] = [
      {
        id: 'sig-1',
        kind: 'image',
        pageIndex: 0,
        rect: { x: 0.1, y: 0.75, width: 0.3, height: 0.1 },
        imageBytes: ONE_BY_ONE_PNG,
        mime: 'image/png',
      },
      {
        id: 'date-1',
        kind: 'text',
        pageIndex: 0,
        rect: { x: 0.5, y: 0.78, width: 0.25, height: 0.05 },
        text: '2026-12-24',
      },
    ];

    const rasterizedPages: number[] = [];
    const mockRasterizer: StampedPageRasterizer = vi.fn(
      async (_stampedBytes: Uint8Array, pageIndex: number) => {
        rasterizedPages.push(pageIndex);
        return {
          bytes: ONE_BY_ONE_PNG,
          mime: 'image/png' as const,
          widthPt: 600,
          heightPt: 800,
        };
      },
    );

    const exported = await applyStampsAndExportPdf(sourceBytes, stamps, {
      flattenMode: 'signed-pages',
      stripMetadata: true,
      rasterizePage: mockRasterizer,
    });

    // Only page 0 received stamps, so only page 0 was rasterized
    expect(rasterizedPages).toEqual([0]);

    // Page 1 is burned raster (no selectable text), Page 2 remains crisp vector text
    const texts = await extractPageTexts(exported);
    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toContain('SIGNED_PAGE_CONTRACT_CLAUSE');
    expect(texts[0]).not.toContain('2026-12-24');
    expect(texts[1]).toContain('UNSIGNED_PAGE_VECTOR_APPENDIX');

    // Info + XMP metadata stripped
    const reloaded = await PDFDocument.load(exported, { updateMetadata: false });
    expect(reloaded.context.trailerInfo.Info).toBeUndefined();
    expect(reloaded.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    const rawLatin1 = new TextDecoder('latin1').decode(exported);
    expect(rawLatin1).not.toContain('Private Lease Agreement');
    expect(rawLatin1).not.toContain('Jane Landlord');
    expect(rawLatin1).not.toContain('SecretOwnerXMP');
  });

  it('flattens every page when flattenMode is all-pages', async () => {
    const sourceBytes = await createMultiPagePdf({
      texts: ['PAGE_ONE_TEXT', 'PAGE_TWO_TEXT'],
    });

    const rasterizedPages: number[] = [];
    const mockRasterizer: StampedPageRasterizer = vi.fn(
      async (_stampedBytes: Uint8Array, pageIndex: number) => {
        rasterizedPages.push(pageIndex);
        return {
          bytes: ONE_BY_ONE_PNG,
          mime: 'image/png' as const,
          widthPt: 600,
          heightPt: 800,
        };
      },
    );

    const exported = await applyStampsAndExportPdf(sourceBytes, [], {
      flattenMode: 'all-pages',
      rasterizePage: mockRasterizer,
    });

    expect(rasterizedPages).toEqual([0, 1]);
    const texts = await extractPageTexts(exported);
    expect(texts[0]).not.toContain('PAGE_ONE_TEXT');
    expect(texts[1]).not.toContain('PAGE_TWO_TEXT');
  });

  it('clamps preview canvas scale within the 16 MP iOS Safari pixel ceiling for oversized architectural pages', () => {
    // Standard US Letter fits comfortably at full maxWidthPx=1120 scale (~1.83x -> ~1.63 MP)
    const letterScale = computePdfPreviewScale(612, 792, 1120);
    expect(letterScale).toBeCloseTo(1120 / 612, 4);
    expect(612 * letterScale * (792 * letterScale)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS,
    );

    // Oversized architectural sheet (4000 x 5000 pt = 20 MP even at scale 1.0) must clamp below 16 MP
    const archScale = computePdfPreviewScale(4000, 5000, 1120);
    expect(archScale).toBeLessThan(1.0);
    expect(Math.round(4000 * archScale) * Math.round(5000 * archScale)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS + 10_000,
    );

    // Very tall narrow banner (612 x 15000 pt) would exceed 16 MP at scale ~1.83 without clamping
    const bannerScale = computePdfPreviewScale(612, 15_000, 1120);
    expect(Math.round(612 * bannerScale) * Math.round(15_000 * bannerScale)).toBeLessThanOrEqual(
      PDF_MOBILE_MAX_RASTER_PIXELS + 10_000,
    );
  });
});
