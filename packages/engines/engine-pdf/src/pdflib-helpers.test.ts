import { degrees, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import {
  computePdfRasterScale,
  computePdfThumbnailScale,
  detectPdfSignatures,
  stampImageOnPdfPage,
  stampTextOnPdfPage,
  stripPdfMetadata,
} from './index.ts';

// Minimal valid 1x1 transparent PNG
const ONE_BY_ONE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe('engine-pdf metadata stripping, /Sig detection, stamping, and scale helpers', () => {
  it('strips PDF Info dictionary fields, trailer Info reference, and catalog XMP Metadata', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    doc.setTitle('Confidential Contract');
    doc.setAuthor('Alice');
    doc.setSubject('Secret');
    doc.setKeywords(['private', 'draft']);
    doc.setCreator('Word');
    doc.setProducer('Acrobat');

    const xmpStream = doc.context.stream(
      new TextEncoder().encode('<x:xmpmeta>SecretXMP</x:xmpmeta>'),
      {
        Type: 'Metadata',
        Subtype: 'XML',
      },
    );
    const xmpRef = doc.context.register(xmpStream);
    doc.catalog.set(PDFName.of('Metadata'), xmpRef);

    stripPdfMetadata(doc, PDFName);
    const saved = await doc.save();

    const reloaded = await PDFDocument.load(saved, { updateMetadata: false });
    expect(reloaded.context.trailerInfo.Info).toBeUndefined();
    expect(reloaded.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    expect(reloaded.getTitle() ?? '').toBe('');
    expect(reloaded.getAuthor() ?? '').toBe('');
    expect(reloaded.getSubject() ?? '').toBe('');
    expect(reloaded.getCreator() ?? '').toBe('');
    expect(reloaded.getProducer() ?? '').toBe('');

    const rawLatin1 = new TextDecoder('latin1').decode(saved);
    expect(rawLatin1).not.toContain('Confidential Contract');
    expect(rawLatin1).not.toContain('Alice');
    expect(rawLatin1).not.toContain('SecretXMP');
  });

  it('detects unsigned PDFs vs. PDFs containing /Sig signature fields or dictionaries', async () => {
    const unsignedDoc = await PDFDocument.create();
    unsignedDoc.addPage([300, 400]);
    const unsignedBytes = await unsignedDoc.save();

    expect(await detectPdfSignatures(unsignedDoc)).toEqual({
      hasSignatures: false,
      signatureCount: 0,
      fieldNames: [],
    });
    expect(await detectPdfSignatures(unsignedBytes)).toEqual({
      hasSignatures: false,
      signatureCount: 0,
      fieldNames: [],
    });

    // Build a PDF containing a /Sig signature field dictionary
    const signedDoc = await PDFDocument.create();
    signedDoc.addPage([300, 400]);
    const sigValueDict = signedDoc.context.obj({
      Type: 'Sig',
      Filter: 'Adobe.PPKLite',
      ByteRange: [0, 100, 200, 300],
    });
    const sigValueRef = signedDoc.context.register(sigValueDict);
    const sigFieldDict = signedDoc.context.obj({
      FT: 'Sig',
      T: PDFString.of('Signer_1'),
      V: sigValueRef,
    });
    const sigFieldRef = signedDoc.context.register(sigFieldDict);
    const acroForm = signedDoc.context.obj({
      Fields: [sigFieldRef],
      SigFlags: 3,
    });
    signedDoc.catalog.set(PDFName.of('AcroForm'), signedDoc.context.register(acroForm));

    const signedBytes = await signedDoc.save();
    const detectedFromBytes = await detectPdfSignatures(signedBytes);
    expect(detectedFromBytes.hasSignatures).toBe(true);
    expect(detectedFromBytes.signatureCount).toBe(1);
    expect(detectedFromBytes.fieldNames).toEqual(['Signer_1']);

    // Also detects dictionaries carrying /ByteRange even without /Type /Sig
    const byteRangeDoc = await PDFDocument.create();
    byteRangeDoc.addPage([300, 400]);
    const brDict = byteRangeDoc.context.obj({
      ByteRange: [0, 120, 240, 360],
      Contents: PDFString.of('deadbeef'),
    });
    byteRangeDoc.catalog.set(PDFName.of('DSS'), byteRangeDoc.context.register(brDict));
    const byteRangeBytes = await byteRangeDoc.save();
    const detectedByteRange = await detectPdfSignatures(byteRangeBytes);
    expect(detectedByteRange.hasSignatures).toBe(true);
    expect(detectedByteRange.signatureCount).toBe(1);
  });

  it('stamps WinAnsi-normalized text and PNG images onto rotated CropBox pages cleanly', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setCropBox(40, 60, 400, 600);
    page.setRotation(degrees(90));

    await stampImageOnPdfPage(doc, page, {
      bytes: ONE_BY_ONE_PNG,
      mime: 'image/png',
      rect: { x: 0.1, y: 0.2, width: 0.25, height: 0.15 },
    });

    const textResult = await stampTextOnPdfPage(doc, page, {
      text: '✓ Approved → €50',
      rect: { x: 0.1, y: 0.5, width: 0.4, height: 0.08 },
      fontSize: 12,
    });

    expect(textResult.normalizedText).toBe('X Approved -> €50');
    expect(textResult.placement.rotateDegrees).toBe(90);

    const saved = await doc.save();
    const loadingTask = getDocument({ data: saved });
    try {
      const pdfJsDoc = await loadingTask.promise;
      const pdfJsPage = await pdfJsDoc.getPage(1);
      const textContent = await pdfJsPage.getTextContent();
      const extracted = textContent.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      expect(extracted).toContain('X Approved -> €50');
    } finally {
      await loadingTask.destroy();
    }
  });

  it('computes bounded thumbnail (<= 0.5 MP) and mobile raster (<= 16 MP) scales', () => {
    const thumbScale = computePdfThumbnailScale(612, 792);
    expect(612 * thumbScale * (792 * thumbScale)).toBeLessThanOrEqual(500_001);
    expect(thumbScale).toBeGreaterThanOrEqual(0.15);
    expect(thumbScale).toBeLessThanOrEqual(1.0);

    // Desktop honors full DPI
    expect(computePdfRasterScale(612, 792, false, 144)).toBeCloseTo(2.0, 5);
    // Huge poster on mobile is clamped <= 16 MP
    const mobilePosterScale = computePdfRasterScale(2400, 3600, true, 300);
    expect(2400 * mobilePosterScale * (3600 * mobilePosterScale)).toBeLessThanOrEqual(16_000_001);
  });
});
