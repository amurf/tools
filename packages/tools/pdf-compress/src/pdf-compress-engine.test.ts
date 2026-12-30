import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import {
  buildCompressedBatchZip,
  compressPdfDocument,
  inflateFlateStream,
  inspectPdfForCompression,
  type EmbeddedImageReencoder,
} from './pdf-compress-engine.ts';
import { getDefaultModeSettings } from './pdf-compress-utils.ts';

interface QpdfTestInstance {
  readonly callMain: (args: string[]) => number;
  readonly FS: {
    readonly writeFile: (path: string, data: Uint8Array) => void;
    readonly readFile: (path: string) => Uint8Array;
    readonly unlink: (path: string) => void;
  };
}

type QpdfTestFactory = (opts: {
  readonly locateFile: () => string;
  readonly noInitialRun?: boolean;
}) => Promise<QpdfTestInstance>;

function isQpdfTestFactory(value: unknown): value is QpdfTestFactory {
  return typeof value === 'function';
}

function resolveQpdfFactory(mod: unknown): QpdfTestFactory {
  if (isQpdfTestFactory(mod)) return mod;
  if (typeof mod === 'object' && mod !== null && 'default' in mod) {
    const first = mod.default;
    if (isQpdfTestFactory(first)) return first;
    if (typeof first === 'object' && first !== null && 'default' in first) {
      const nested = first.default;
      if (isQpdfTestFactory(nested)) return nested;
    }
  }
  throw new Error('Could not resolve @neslinesli93/qpdf-wasm factory');
}

async function runRealQpdfInNode(inputBytes: Uint8Array): Promise<Uint8Array> {
  const qpdfMod: unknown = await import('@neslinesli93/qpdf-wasm');
  const createModule = resolveQpdfFactory(qpdfMod);
  const qpdfWasmRel = '../node_modules/@neslinesli93/qpdf-wasm/dist/qpdf.wasm';
  const wasmPath = decodeURIComponent(new URL(qpdfWasmRel, import.meta.url).pathname);

  const qpdf = await createModule({
    locateFile: () => wasmPath,
    noInitialRun: true,
  });

  qpdf.FS.writeFile('/in.pdf', inputBytes);
  try {
    const exitCode = qpdf.callMain([
      '--no-warn',
      '--object-streams=generate',
      '--compress-streams=y',
      '--decode-level=generalized',
      '--recompress-flate',
      '--compression-level=9',
      '--remove-unreferenced-resources=yes',
      '--coalesce-contents',
      '/in.pdf',
      '/out.pdf',
    ]);
    if (exitCode !== 0 && exitCode !== 3) {
      throw new Error(`QPDF exited with code ${exitCode}`);
    }
    const raw = qpdf.FS.readFile('/out.pdf');
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    return copy;
  } finally {
    try {
      qpdf.FS.unlink('/in.pdf');
    } catch {
      // ignore
    }
    try {
      qpdf.FS.unlink('/out.pdf');
    } catch {
      // ignore
    }
  }
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const loadingTask = getDocument({
    data: copy,
    useSystemFonts: true,
  });
  try {
    const doc = await loadingTask.promise;
    const parts: string[] = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if ('str' in item) {
          parts.push(item.str);
        }
      }
      page.cleanup();
    }
    return parts.join(' ');
  } finally {
    await loadingTask.destroy();
  }
}

async function makeBloatedSyntheticPdf(): Promise<Uint8Array> {
  const { loadPdfLib } = await import('@tools/engine-pdf');
  const { PDFDocument, PDFName, StandardFonts } = await loadPdfLib();

  const doc = await PDFDocument.create();
  doc.setTitle('Confidential Tax Return 2026');
  doc.setAuthor('Private Taxpayer');
  doc.setSubject('IRS Filing');
  doc.setCreator('Bloated Creator App');

  const xmpXml =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta>SecretXMPMetadata</x:xmpmeta>';
  const xmpStream = doc.context.stream(new TextEncoder().encode(xmpXml));
  const xmpRef = doc.context.register(xmpStream);
  doc.catalog.set(PDFName.of('Metadata'), xmpRef);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 1; p <= 3; p += 1) {
    const page = doc.addPage([612, 792]);
    for (let line = 0; line < 20; line += 1) {
      page.drawText(`Tax Return Page ${p} Line ${line + 1} - Selectable Vector Text`, {
        x: 48,
        y: 740 - line * 28,
        size: 11,
        font,
      });
    }
  }

  // Register large unreferenced orphan streams that qpdf structural compaction garbage-collects
  const orphanPayload = new TextEncoder().encode('UNREFERENCED_ORPHAN_BLOAT_'.repeat(600));
  for (let i = 0; i < 4; i += 1) {
    doc.context.register(doc.context.stream(orphanPayload));
  }

  return doc.save({ useObjectStreams: false });
}

async function makeImageHeavySyntheticPdf(): Promise<Uint8Array> {
  const { loadPdfLib } = await import('@tools/engine-pdf');
  const { PDFDocument, PDFName, PDFRawStream, StandardFonts } = await loadPdfLib();

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);

  page.drawText('Passport Application Scan - Keep Selectable Text', {
    x: 40,
    y: 740,
    size: 14,
    font,
  });

  // Embed an uncompressed 200x200 RGB image (120,000 raw bytes) as an indirect XObject Image
  const width = 200;
  const height = 200;
  const rawRgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      rawRgb[idx] = (x * 7 + y * 3) & 0xff;
      rawRgb[idx + 1] = (x * 5 + y * 11) & 0xff;
      rawRgb[idx + 2] = (x * 13 + y * 2) & 0xff;
    }
  }

  const imageDict = doc.context.obj({
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    ColorSpace: 'DeviceRGB',
    BitsPerComponent: 8,
    Length: rawRgb.byteLength,
  });
  const imageStream = PDFRawStream.of(imageDict, rawRgb);
  const imageRef = doc.context.register(imageStream);

  const resources = page.node.Resources();
  const xObjects = doc.context.obj({ Im1: imageRef });
  resources?.set(PDFName.of('XObject'), xObjects);

  return doc.save({ useObjectStreams: false });
}

async function makeSignedSyntheticPdf(): Promise<Uint8Array> {
  const { loadPdfLib } = await import('@tools/engine-pdf');
  const { PDFDocument, PDFString } = await loadPdfLib();

  const doc = await PDFDocument.create();
  doc.addPage([300, 400]);
  const sigDict = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    T: PDFString.of('Signature1'),
    Rect: [10, 10, 120, 50],
  });
  doc.context.register(sigDict);
  return doc.save();
}

function makeEncryptedMarkerPdf(): Uint8Array {
  const pdf = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>
endobj
4 0 obj
<< /Filter /Standard /V 1 /R 2 /O (01234567890123456789012345678901) /U (01234567890123456789012345678901) /P -4 >>
endobj
xref
0 5
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000181 00000 n 
trailer
<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<0123456789abcdef> <0123456789abcdef>] >>
startxref
340
%%EOF
`;
  return new TextEncoder().encode(pdf);
}

const deterministicTestReencoder: EmbeddedImageReencoder = async (input) => {
  const targetLen = Math.max(
    128,
    Math.round((input.targetWidth * input.targetHeight * (input.jpegQuality / 100)) / 18),
  );
  const out = new Uint8Array(targetLen);
  out[0] = 0xff;
  out[1] = 0xd8;
  out[2] = 0xff;
  out[3] = 0xe0;
  out[targetLen - 2] = 0xff;
  out[targetLen - 1] = 0xd9;
  return {
    bytes: out,
    width: input.targetWidth,
    height: input.targetHeight,
    grayscaleApplied: input.grayscale,
  };
};

async function inflatingCompactor(bytes: Uint8Array): Promise<Uint8Array> {
  const larger = new Uint8Array(bytes.byteLength + 512);
  larger.set(bytes);
  return larger;
}

async function deflateBytes(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream('deflate');
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(new Uint8Array(raw)).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let next = await reader.read();
  while (!next.done) {
    chunks.push(next.value);
    total += next.value.byteLength;
    next = await reader.read();
  }
  await writePromise;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

describe('pdf-compress-engine', () => {
  it('(a) shrinks a bloated synthetic PDF under lossless qpdf-wasm compaction while preserving extracted text', async () => {
    const bloated = await makeBloatedSyntheticPdf();
    const settings = getDefaultModeSettings('lossless');

    const result = await compressPdfDocument(bloated, settings, {
      compactPdf: runRealQpdfInNode,
    });

    expect(result.telemetry.wasAlreadyOptimal).toBe(false);
    expect(result.telemetry.keptOriginal).toBe(false);
    expect(result.outputBytes.byteLength).toBeLessThan(bloated.byteLength * 0.5);

    const extracted = await extractPdfText(result.outputBytes);
    expect(extracted).toContain('Tax Return Page 1 Line 1');
    expect(extracted).toContain('Tax Return Page 3 Line 20');
  });

  it('(b) significantly reduces an image-heavy synthetic PDF under Balanced and Smallest modes while preserving selectable text', async () => {
    const imageHeavy = await makeImageHeavySyntheticPdf();

    const balanced = await compressPdfDocument(imageHeavy, getDefaultModeSettings('balanced'), {
      compactPdf: runRealQpdfInNode,
      reencodeImage: deterministicTestReencoder,
    });

    const smallestResult = await compressPdfDocument(
      imageHeavy,
      { ...getDefaultModeSettings('smallest'), grayscale: true, targetPreset: '1mb' },
      {
        compactPdf: runRealQpdfInNode,
        reencodeImage: deterministicTestReencoder,
      },
    );

    expect(balanced.imagesOptimized).toBe(1);
    expect(balanced.outputBytes.byteLength).toBeLessThan(imageHeavy.byteLength * 0.25);
    expect(smallestResult.imagesOptimized).toBe(1);
    expect(smallestResult.outputBytes.byteLength).toBeLessThan(balanced.outputBytes.byteLength);
    expect(smallestResult.telemetry.meetsTarget).toBe(true);

    // Selectable vector text MUST remain intact after embedded image re-encoding
    const extracted = await extractPdfText(smallestResult.outputBytes);
    expect(extracted).toContain('Passport Application Scan - Keep Selectable Text');
  });

  it('(c) triggers the honest already-optimal guard instead of inflating an already-minimal PDF', async () => {
    const bloated = await makeBloatedSyntheticPdf();
    const result = await compressPdfDocument(
      bloated,
      { ...getDefaultModeSettings('lossless'), stripMetadata: false },
      { compactPdf: inflatingCompactor },
    );

    expect(result.telemetry.wasAlreadyOptimal).toBe(true);
    expect(result.telemetry.keptOriginal).toBe(true);
    expect(result.outputBytes.byteLength).toBe(bloated.byteLength);
  });

  it('(c2) strips Info/XMP metadata even on an already-optimal PDF when stripMetadata is enabled', async () => {
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFName } = await loadPdfLib();

    const doc = await PDFDocument.create();
    doc.setTitle('Already Optimal Secret Title');
    doc.setAuthor('Private Author');
    doc.setSubject('Sensitive Subject');
    const xmpXml =
      '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta>OptimalSecretXMP</x:xmpmeta>';
    const xmpRef = doc.context.register(doc.context.stream(new TextEncoder().encode(xmpXml)));
    doc.catalog.set(PDFName.of('Metadata'), xmpRef);
    doc.addPage([300, 400]);
    const minimalWithMetadata = await doc.save({ useObjectStreams: true });

    for (const mode of ['lossless', 'balanced'] as const) {
      const result = await compressPdfDocument(
        minimalWithMetadata,
        { ...getDefaultModeSettings(mode), stripMetadata: true },
        { compactPdf: inflatingCompactor },
      );

      const reloaded = await PDFDocument.load(result.outputBytes, { updateMetadata: false });
      expect(reloaded.getTitle() ?? '').toBe('');
      expect(reloaded.getAuthor() ?? '').toBe('');
      expect(reloaded.getSubject() ?? '').toBe('');
      expect(reloaded.catalog.has(PDFName.of('Metadata'))).toBe(false);
      const rawAscii = new TextDecoder('latin1').decode(result.outputBytes);
      expect(rawAscii).not.toContain('Already Optimal Secret Title');
      expect(rawAscii).not.toContain('Private Author');
      expect(rawAscii).not.toContain('OptimalSecretXMP');
    }
  });

  it('(d) strips Info/XMP metadata, detects /Sig digital signatures, rejects encrypted PDFs cleanly, and builds batch ZIP', async () => {
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFName } = await loadPdfLib();

    const bloated = await makeBloatedSyntheticPdf();
    const compacted = await compressPdfDocument(bloated, getDefaultModeSettings('lossless'), {
      compactPdf: runRealQpdfInNode,
    });

    const reloaded = await PDFDocument.load(compacted.outputBytes, { updateMetadata: false });
    expect(reloaded.getTitle() ?? '').toBe('');
    expect(reloaded.getAuthor() ?? '').toBe('');
    expect(reloaded.getSubject() ?? '').toBe('');
    expect(reloaded.catalog.has(PDFName.of('Metadata'))).toBe(false);
    const rawAscii = new TextDecoder('latin1').decode(compacted.outputBytes);
    expect(rawAscii).not.toContain('Confidential Tax Return 2026');
    expect(rawAscii).not.toContain('SecretXMPMetadata');

    // Digital signature detection
    const signedPdf = await makeSignedSyntheticPdf();
    const signedInspection = await inspectPdfForCompression(signedPdf);
    expect(signedInspection.hasSignatures).toBe(true);
    expect(signedInspection.signatureCount).toBe(1);

    // Encrypted PDF rejection
    const encryptedPdf = makeEncryptedMarkerPdf();
    await expect(inspectPdfForCompression(encryptedPdf)).rejects.toMatchObject({
      name: 'PdfCompressError',
      code: 'ENCRYPTED_PDF',
    });

    // Batch ZIP export via client-zip
    const zipBlob = await buildCompressedBatchZip([
      { name: 'tax-compressed.pdf', bytes: compacted.outputBytes },
      { name: 'tax-compressed.pdf', bytes: compacted.outputBytes },
    ]);
    const zipBytes = new Uint8Array(await zipBlob.arrayBuffer());
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    const zipText = new TextDecoder('latin1').decode(zipBytes);
    expect(zipText).toContain('tax-compressed.pdf');
    expect(zipText).toContain('tax-compressed-2.pdf');
  });

  it('(e) skips DCTDecode JPEGs with DeviceCMYK ColorSpace or non-identity /Decode arrays to prevent inverted colors', async () => {
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFName, PDFRawStream } = await loadPdfLib();

    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);

    const fakeJpeg = new Uint8Array(4096);
    fakeJpeg[0] = 0xff;
    fakeJpeg[1] = 0xd8;
    fakeJpeg[2] = 0xff;
    fakeJpeg[3] = 0xe0;
    fakeJpeg[fakeJpeg.length - 2] = 0xff;
    fakeJpeg[fakeJpeg.length - 1] = 0xd9;

    // 1) DeviceCMYK DCTDecode image (must be skipped)
    const cmykDict = doc.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 200,
      Height: 200,
      ColorSpace: 'DeviceCMYK',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      Length: fakeJpeg.byteLength,
    });
    const cmykRef = doc.context.register(PDFRawStream.of(cmykDict, fakeJpeg));

    // 2) DeviceRGB DCTDecode image with inverted Decode array [1 0 1 0 1 0] (must be skipped)
    const invertedRgbDict = doc.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 200,
      Height: 200,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      Decode: [1, 0, 1, 0, 1, 0],
      Length: fakeJpeg.byteLength,
    });
    const invertedRgbRef = doc.context.register(PDFRawStream.of(invertedRgbDict, fakeJpeg));

    // 3) Standard DeviceRGB DCTDecode with identity Decode [0 1 0 1 0 1] (safe to optimize)
    const safeRgbDict = doc.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 200,
      Height: 200,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
      Decode: [0, 1, 0, 1, 0, 1],
      Length: fakeJpeg.byteLength,
    });
    const safeRgbRef = doc.context.register(PDFRawStream.of(safeRgbDict, fakeJpeg));

    const resources = page.node.Resources();
    resources?.set(
      PDFName.of('XObject'),
      doc.context.obj({ ImCmyk: cmykRef, ImInv: invertedRgbRef, ImSafe: safeRgbRef }),
    );
    const pdfBytes = await doc.save({ useObjectStreams: false });

    let reencoderCalls = 0;
    const countingReencoder: EmbeddedImageReencoder = async (input) => {
      reencoderCalls += 1;
      return deterministicTestReencoder(input);
    };

    const result = await compressPdfDocument(pdfBytes, getDefaultModeSettings('balanced'), {
      compactPdf: async (bytes) => bytes,
      reencodeImage: countingReencoder,
    });

    // Only the safe identity DeviceRGB image should have been passed to the reencoder
    expect(result.imagesInspected).toBe(3);
    expect(reencoderCalls).toBe(1);
    expect(result.imagesOptimized).toBe(1);
  });

  it('(f) aborts oversized Flate decompression early and skips Flate-bomb image streams gracefully', async () => {
    const normalPayload = new Uint8Array(4096).fill(42);
    const compressedNormal = await deflateBytes(normalPayload);
    const inflatedNormal = await inflateFlateStream(compressedNormal, 8192);
    expect(inflatedNormal).not.toBeNull();
    expect(inflatedNormal?.byteLength).toBe(4096);
    expect(inflatedNormal?.[0]).toBe(42);

    // Highly compressible 512 KB stream must abort early when capped at 8 KB
    const bombPayload = new Uint8Array(512 * 1024);
    const compressedBomb = await deflateBytes(bombPayload);
    expect(compressedBomb.byteLength).toBeLessThan(2048);
    expect(await inflateFlateStream(compressedBomb, 8192)).toBeNull();

    // Embed the Flate-bomb image stream in a PDF claiming small 20x20 dimensions
    const { loadPdfLib } = await import('@tools/engine-pdf');
    const { PDFDocument, PDFName, PDFRawStream } = await loadPdfLib();

    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const bombDict = doc.context.obj({
      Type: 'XObject',
      Subtype: 'Image',
      Width: 20,
      Height: 20,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'FlateDecode',
      Length: compressedBomb.byteLength,
    });
    const bombRef = doc.context.register(PDFRawStream.of(bombDict, compressedBomb));
    page.node.Resources()?.set(PDFName.of('XObject'), doc.context.obj({ ImBomb: bombRef }));
    const pdfBytes = await doc.save({ useObjectStreams: false });

    let reencoderCalls = 0;
    const result = await compressPdfDocument(pdfBytes, getDefaultModeSettings('balanced'), {
      compactPdf: async (bytes) => bytes,
      reencodeImage: async (input) => {
        reencoderCalls += 1;
        return deterministicTestReencoder(input);
      },
    });

    expect(result.imagesInspected).toBe(1);
    expect(reencoderCalls).toBe(0);
    expect(result.imagesOptimized).toBe(0);
  });
});
