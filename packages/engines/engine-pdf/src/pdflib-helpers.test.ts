import { degrees, PDFDocument, PDFName, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import {
  detectPdfSignatures,
  normalizeWinAnsiText,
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

describe('engine-pdf metadata stripping, /Sig detection, and stamping helpers', () => {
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

    const imagePlacement = await stampImageOnPdfPage(doc, page, {
      bytes: ONE_BY_ONE_PNG,
      mime: 'image/png',
      rect: { x: 0.1, y: 0.2, width: 0.25, height: 0.15 },
    });
    expect(imagePlacement.rotateDegrees).toBe(90);
    expect(imagePlacement.width).toBeCloseTo(150, 1);
    expect(imagePlacement.height).toBeCloseTo(60, 1);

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
      const [textContent, opList] = await Promise.all([
        pdfJsPage.getTextContent(),
        pdfJsPage.getOperatorList(),
      ]);
      const extracted = textContent.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      expect(extracted).toContain('X Approved -> €50');
      expect(opList.fnArray).toContain(OPS.paintImageXObject);
    } finally {
      await loadingTask.destroy();
    }
  });

  it('produces WinAnsi-normalized strings guaranteed to encode without error in StandardFonts.Helvetica', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const trickySamples = [
      'Invoice #42 — €1,250.00 • Café\u0301',
      'Status: ✓ Approved → Shipped (≤ 2 days)',
      'Zero\u200Bwidth\uFEFF & non\u202Fbreaking\u3000spaces',
      'Unicode: Łukasz, 日本語, 😀, 🇺🇸, \u0007control',
      'Windows-1252 extras: ‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ',
    ];

    for (const sample of trickySamples) {
      const normalized = normalizeWinAnsiText(sample);
      const singleLine = normalized.replace(/\n/g, ' ');
      expect(() => font.encodeText(singleLine)).not.toThrow();
    }
  });
});
