import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it, vi } from 'vite-plus/test';
import {
  extractPdfPages,
  inspectPdfPageCount,
  PdfToMdError,
  type PdfExtractionSessionFactory,
} from './pdf-to-md-engine.ts';
import { reconstructMarkdown } from './layout-reconstructor.ts';

async function loadEnginePdf() {
  return import('@suite/engine-pdf');
}

function createNodePdfSessionFactory(): {
  readonly factory: PdfExtractionSessionFactory;
  readonly destroySpy: ReturnType<typeof vi.fn>;
} {
  const destroySpy = vi.fn(async () => undefined);
  const factory: PdfExtractionSessionFactory = async () => {
    const tasks: ReturnType<typeof getDocument>[] = [];
    return {
      openDocument(bytes: Uint8Array) {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const task = getDocument({ data: copy, useSystemFonts: true });
        tasks.push(task);
        return task;
      },
      async destroy() {
        for (const task of tasks) {
          await task.destroy().catch(() => undefined);
        }
        tasks.length = 0;
        await destroySpy();
      },
    };
  };
  return { factory, destroySpy };
}

async function createMultiSectionPdf(): Promise<Uint8Array> {
  const { loadPdfLib } = await loadEnginePdf();
  const { PDFDocument, StandardFonts } = await loadPdfLib();
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const p1 = doc.addPage([612, 792]);
  p1.drawText('Privacy Suite Report', { x: 72, y: 720, size: 22, font: bold });
  p1.drawText('Key Findings', { x: 72, y: 680, size: 15, font: bold });
  p1.drawText('All document conversions happen strictly inside the local browser session.', {
    x: 72,
    y: 650,
    size: 11,
    font: regular,
  });
  p1.drawText('Runs ', { x: 72, y: 634, size: 11, font: regular });
  p1.drawText('locally', { x: 102, y: 634, size: 11, font: bold });
  p1.drawText(' and ', { x: 138, y: 634, size: 11, font: regular });
  p1.drawText('privately', { x: 164, y: 634, size: 11, font: italic });
  p1.drawText('.', { x: 206, y: 634, size: 11, font: regular });
  p1.drawText('- Zero cloud uploads', { x: 72, y: 606, size: 11, font: regular });
  p1.drawText('- Zero browser storage', { x: 72, y: 590, size: 11, font: regular });
  p1.drawText('const offline = true;', { x: 72, y: 556, size: 10, font: mono });

  const p2 = doc.addPage([612, 792]);
  p2.drawText('Second Page Notes', { x: 72, y: 720, size: 15, font: bold });
  p2.drawText('Page two confirms multi-page sequential extraction.', {
    x: 72,
    y: 690,
    size: 11,
    font: regular,
  });

  return doc.save();
}

async function createImageOnlyBlankPdf(): Promise<Uint8Array> {
  const { loadPdfLib } = await loadEnginePdf();
  const { PDFDocument } = await loadPdfLib();
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  return doc.save();
}

describe('pdf-to-md-engine — extraction, scanned & encrypted detection, worker lifecycle', () => {
  it('extracts multi-page synthetic PDF text with fonts and reconstructs headings, lists, and code', async () => {
    const pdfBytes = await createMultiSectionPdf();
    const { factory, destroySpy } = createNodePdfSessionFactory();
    const progressValues: number[] = [];

    const pageCount = await inspectPdfPageCount(pdfBytes, { createSession: factory });
    expect(pageCount).toBe(2);

    const extracted = await extractPdfPages(pdfBytes, {
      createSession: factory,
      onProgress: (pct) => progressValues.push(pct),
    });

    expect(extracted.totalPages).toBe(2);
    expect(extracted.isScannedOrEmpty).toBe(false);
    expect(extracted.pages).toHaveLength(2);
    expect(progressValues).toEqual([50, 100]);
    expect(destroySpy).toHaveBeenCalledTimes(2);

    const md = reconstructMarkdown(extracted.pages);
    expect(md.markdown).toContain('# Privacy Suite Report');
    expect(md.markdown).toContain('## Key Findings');
    expect(md.markdown).toContain('**locally**');
    expect(md.markdown).toContain('*privately*');
    expect(md.markdown).toContain('- Zero cloud uploads');
    expect(md.markdown).toContain('```');
    expect(md.markdown).toContain('const offline = true;');
    expect(md.markdown).toContain('## Second Page Notes');
  });

  it('detects scanned/image-only PDFs with zero extractable text items', async () => {
    const blankPdf = await createImageOnlyBlankPdf();
    const { factory, destroySpy } = createNodePdfSessionFactory();

    const extracted = await extractPdfPages(blankPdf, { createSession: factory });

    expect(extracted.totalPages).toBe(1);
    expect(extracted.isScannedOrEmpty).toBe(true);
    expect(extracted.pages[0]?.spans).toHaveLength(0);
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('detects encrypted/password-protected PDFs cleanly and still destroys the worker session', async () => {
    const destroySpy = vi.fn(async () => undefined);
    const encryptedFactory: PdfExtractionSessionFactory = async () => ({
      openDocument() {
        const err = new Error('No password given');
        err.name = 'PasswordException';
        return {
          promise: Promise.reject(err),
        };
      },
      destroy: destroySpy,
    });

    const promise = extractPdfPages(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      createSession: encryptedFactory,
    });

    await expect(promise).rejects.toBeInstanceOf(PdfToMdError);
    await expect(promise).rejects.toMatchObject({ code: 'ENCRYPTED_PDF' });
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('terminates the worker session cleanly when cancelled mid-extraction', async () => {
    const pdfBytes = await createMultiSectionPdf();
    const { factory, destroySpy } = createNodePdfSessionFactory();
    let cancelNow = false;

    await expect(
      extractPdfPages(pdfBytes, {
        createSession: factory,
        onProgress: () => {
          cancelNow = true;
        },
        shouldCancel: () => cancelNow,
      }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });

    expect(destroySpy).toHaveBeenCalledTimes(1);
  });
});
