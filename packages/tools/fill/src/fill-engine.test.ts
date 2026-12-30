import {
  degrees,
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  TextAlignment,
} from '@cantoo/pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vite-plus/test';
import {
  exportFilledPdf,
  inspectPdfForm,
  type FillAnnotation,
  type FormFieldValues,
} from './fill-engine.ts';

// Minimal valid 1x1 dark PNG for signature stamp verification
const ONE_BY_ONE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function createAcroFormFixturePdf(options?: {
  readonly withMetadata?: boolean;
  readonly withSignatureField?: boolean;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page1 = doc.addPage([600, 800]);
  const page2 = doc.addPage([600, 800]);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  page1.drawText('W-9 Demo Form', { x: 40, y: 740, size: 18, font });
  page2.drawText('Page 2 Notes', { x: 40, y: 740, size: 16, font });

  const form = doc.getForm();

  const fullName = form.createTextField('full_name');
  fullName.setMaxLength(40);
  fullName.setAlignment(TextAlignment.Left);
  fullName.addToPage(page1, { x: 40, y: 660, width: 260, height: 28 });

  const notes = form.createTextField('notes');
  notes.enableMultiline();
  notes.setAlignment(TextAlignment.Center);
  notes.addToPage(page2, { x: 40, y: 580, width: 320, height: 80 });

  const agreeBox = form.createCheckBox('agree_terms');
  agreeBox.addToPage(page1, { x: 40, y: 600, width: 20, height: 20 });

  const filingStatus = form.createRadioGroup('filing_status');
  filingStatus.addOptionToPage('individual', page1, { x: 40, y: 540, width: 18, height: 18 });
  filingStatus.addOptionToPage('llc', page1, { x: 140, y: 540, width: 18, height: 18 });

  const stateDropdown = form.createDropdown('state_code');
  stateDropdown.addOptions(['CA', 'NY', 'TX']);
  stateDropdown.addToPage(page1, { x: 40, y: 470, width: 140, height: 26 });

  const roleList = form.createOptionList('role_list');
  roleList.addOptions(['Tenant', 'Guarantor']);
  roleList.addToPage(page1, { x: 220, y: 450, width: 140, height: 50 });

  if (options?.withSignatureField) {
    const sigDict = doc.context.obj({
      Type: PDFName.of('Sig'),
      Filter: PDFName.of('Adobe.PPKLite'),
      ByteRange: [0, 10, 20, 30],
    });
    const sigField = doc.context.obj({
      FT: PDFName.of('Sig'),
      T: PDFString.of('DocCertSig'),
      V: doc.context.register(sigDict),
    });
    doc.context.register(sigField);
  }

  if (options?.withMetadata) {
    doc.setTitle('Confidential Tax W-9');
    doc.setAuthor('Private Taxpayer');
    doc.setSubject('SSN Form');
    doc.setKeywords(['ssn', 'tax']);
    doc.setCreator('SecretApp');
    doc.setProducer('AcmePDF');
    const xmpStream = doc.context.flateStream('<x:xmpmeta>SecretOwnerXMP</x:xmpmeta>', {
      Type: 'Metadata',
      Subtype: 'XML',
    });
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmpStream));
  }

  return doc.save();
}

async function createRotatedCroppedFlatPdf(
  rotation: 0 | 90 | 180 | 270,
  cropBox: readonly [number, number, number, number],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([500, 620]);
  page.setCropBox(cropBox[0], cropBox[1], cropBox[2], cropBox[3]);
  page.setRotation(degrees(rotation));
  return doc.save();
}

async function extractTextItemsWithViewport(pdfBytes: Uint8Array): Promise<
  Array<{
    readonly pageIndex: number;
    readonly text: string;
    readonly items: ReadonlyArray<{
      readonly str: string;
      readonly normX: number;
      readonly normY: number;
    }>;
  }>
> {
  const loadingTask = getDocument({ data: new Uint8Array(pdfBytes), useSystemFonts: true });
  try {
    const pdf = await loadingTask.promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items: Array<{ readonly str: string; readonly normX: number; readonly normY: number }> =
        [];
      const parts: string[] = [];
      for (const raw of tc.items) {
        if (!('str' in raw) || typeof raw.str !== 'string') continue;
        parts.push(raw.str);
        if (raw.str.trim().length > 0 && Array.isArray(raw.transform)) {
          const tx: unknown = raw.transform[4];
          const ty: unknown = raw.transform[5];
          if (typeof tx === 'number' && typeof ty === 'number') {
            const vpPoint: readonly unknown[] = viewport.convertToViewportPoint(tx, ty);
            const vx = typeof vpPoint[0] === 'number' ? vpPoint[0] : 0;
            const vy = typeof vpPoint[1] === 'number' ? vpPoint[1] : 0;
            items.push({
              str: raw.str,
              normX: vx / viewport.width,
              normY: vy / viewport.height,
            });
          }
        }
      }
      pages.push({ pageIndex: i - 1, text: parts.join(' '), items });
      page.cleanup();
    }
    return pages;
  } finally {
    await loadingTask.destroy();
  }
}

describe('fill-engine: AcroForm inspection, round-trip editing, flat stamping, metadata & warnings', () => {
  it('inspects existing AcroForm fields (text, multiline, checkbox, radio, dropdown, option list) with accurate visual widget boxes', async () => {
    const fixture = await createAcroFormFixturePdf({ withMetadata: true });
    const inspected = await inspectPdfForm(fixture);

    expect(inspected.pageCount).toBe(2);
    expect(inspected.hasXfa).toBe(false);
    expect(inspected.isXfaOnly).toBe(false);
    expect(inspected.signatures.hasSignatures).toBe(false);

    const byName = new Map(inspected.fields.map((f) => [f.name, f]));
    expect([...byName.keys()]).toEqual(
      expect.arrayContaining([
        'full_name',
        'notes',
        'agree_terms',
        'filing_status',
        'state_code',
        'role_list',
      ]),
    );

    const fullName = byName.get('full_name');
    expect(fullName?.kind).toBe('text');
    if (fullName?.kind === 'text') {
      expect(fullName.maxLength).toBe(40);
      expect(fullName.multiline).toBe(false);
      expect(fullName.widgets).toHaveLength(1);
      expect(fullName.widgets[0]?.pageIndex).toBe(0);
      // (x=40, y=660, w=260, h=28) on 600x800 page -> visual top-left normY = 1 - (660+28)/800 = 0.14
      expect(fullName.widgets[0]?.rect.x).toBeCloseTo(40 / 600, 2);
      expect(fullName.widgets[0]?.rect.y).toBeCloseTo(1 - 688 / 800, 2);
      expect(fullName.widgets[0]?.rect.width).toBeCloseTo(260 / 600, 2);
      expect(fullName.widgets[0]?.rect.height).toBeCloseTo(28 / 800, 2);
    }

    const notes = byName.get('notes');
    expect(notes?.kind).toBe('text');
    if (notes?.kind === 'text') {
      expect(notes.multiline).toBe(true);
      expect(notes.alignment).toBe('center');
      expect(notes.widgets[0]?.pageIndex).toBe(1);
    }

    const radio = byName.get('filing_status');
    expect(radio?.kind).toBe('radio');
    if (radio?.kind === 'radio') {
      expect(radio.options).toEqual(['individual', 'llc']);
      expect(radio.widgets).toHaveLength(2);
      expect(radio.widgets[0]?.optionValue).toBe('individual');
      expect(radio.widgets[1]?.optionValue).toBe('llc');
    }

    const dropdown = byName.get('state_code');
    expect(dropdown?.kind).toBe('dropdown');
    if (dropdown?.kind === 'dropdown') {
      expect(dropdown.options).toEqual(['CA', 'NY', 'TX']);
    }
  });

  it('round-trips AcroForm edits both as editable fields and flattened output verified via pdfjs-dist', async () => {
    const fixture = await createAcroFormFixturePdf({ withMetadata: true });
    const fieldValues: FormFieldValues = {
      full_name: 'Jordan “Q” Vance — LLC',
      notes: 'Line one\nLine two',
      agree_terms: true,
      filing_status: 'llc',
      state_code: 'NY',
      role_list: 'Guarantor',
    };

    // (1) Editable export (flattenForm: false)
    const editableBytes = await exportFilledPdf(fixture, {
      fieldValues,
      annotations: [],
      flattenForm: false,
      stripMetadata: true,
    });

    const reloadedEditable = await PDFDocument.load(editableBytes);
    const editableForm = reloadedEditable.getForm();
    // WinAnsi preserves curly quotes & em-dash natively without throwing
    expect(editableForm.getTextField('full_name').getText()).toBe('Jordan “Q” Vance — LLC');
    expect(editableForm.getTextField('notes').getText()).toBe('Line one\nLine two');
    expect(editableForm.getCheckBox('agree_terms').isChecked()).toBe(true);
    expect(editableForm.getRadioGroup('filing_status').getSelected()).toBe('llc');
    expect(editableForm.getDropdown('state_code').getSelected()).toEqual(['NY']);
    expect(editableForm.getOptionList('role_list').getSelected()).toEqual(['Guarantor']);

    // (2) Flattened export (flattenForm: true, default)
    const flattenedBytes = await exportFilledPdf(fixture, {
      fieldValues,
      annotations: [],
      flattenForm: true,
      stripMetadata: true,
    });

    const reloadedFlat = await PDFDocument.load(flattenedBytes);
    expect(reloadedFlat.getForm().getFields()).toHaveLength(0);

    const extracted = await extractTextItemsWithViewport(flattenedBytes);
    expect(extracted[0]?.text).toContain('Jordan “Q” Vance — LLC');
    expect(extracted[0]?.text).toContain('NY');
    expect(extracted[1]?.text).toContain('Line one');
    expect(extracted[1]?.text).toContain('Line two');
  });

  it('maps flat-PDF text, mark, date, and signature coordinates accurately across 0, 90, 180, 270 /Rotate and non-zero CropBox', async () => {
    const rotations: readonly (0 | 90 | 180 | 270)[] = [0, 90, 180, 270];
    // CropBox origin (40, 60) with size 400 x 500 inside 500 x 620 MediaBox
    const cropBox: readonly [number, number, number, number] = [40, 60, 400, 500];
    const targetRect = { x: 0.25, y: 0.3, width: 0.35, height: 0.08 };

    for (const rotation of rotations) {
      const flatPdf = await createRotatedCroppedFlatPdf(rotation, cropBox);
      const annotations: readonly FillAnnotation[] = [
        {
          id: `txt-${rotation}`,
          kind: 'text',
          pageIndex: 0,
          rect: targetRect,
          text: `ROT-${rotation}-OK`,
          fontSize: 12,
          inkColor: 'navy',
          fontWeight: 'bold',
        },
        {
          id: `chk-${rotation}`,
          kind: 'mark',
          markSymbol: 'check',
          pageIndex: 0,
          rect: { x: 0.7, y: 0.3, width: 0.05, height: 0.05 },
          inkColor: 'black',
        },
        {
          id: `crs-${rotation}`,
          kind: 'mark',
          markSymbol: 'cross',
          pageIndex: 0,
          rect: { x: 0.78, y: 0.3, width: 0.05, height: 0.05 },
          inkColor: 'black',
        },
        {
          id: `bul-${rotation}`,
          kind: 'mark',
          markSymbol: 'bullet',
          pageIndex: 0,
          rect: { x: 0.85, y: 0.3, width: 0.04, height: 0.04 },
          inkColor: 'navy',
        },
        {
          id: `date-${rotation}`,
          kind: 'date',
          pageIndex: 0,
          rect: { x: 0.25, y: 0.55, width: 0.25, height: 0.06 },
          text: '2026-12-24',
          fontSize: 11,
          inkColor: 'black',
          fontWeight: 'regular',
        },
        {
          id: `sig-${rotation}`,
          kind: 'signature',
          pageIndex: 0,
          rect: { x: 0.25, y: 0.72, width: 0.25, height: 0.1 },
          imageBytes: ONE_BY_ONE_PNG,
          mime: 'image/png',
          aspectRatio: 2.5,
        },
      ];

      const outBytes = await exportFilledPdf(flatPdf, {
        fieldValues: {},
        annotations,
        flattenForm: true,
        stripMetadata: true,
      });

      const pages = await extractTextItemsWithViewport(outBytes);
      const token = pages[0]?.items.find((item) => item.str.includes(`ROT-${rotation}-OK`));
      expect(token, `Expected text token for rotation ${rotation}`).toBeDefined();
      expect(token?.normX).toBeCloseTo(targetRect.x, 1);
      // Baseline sits near bottom of targetRect (y + height)
      expect(token?.normY).toBeGreaterThanOrEqual(targetRect.y - 0.05);
      expect(token?.normY).toBeLessThanOrEqual(targetRect.y + targetRect.height + 0.08);

      const dateToken = pages[0]?.items.find((item) => item.str.includes('2026-12-24'));
      expect(dateToken, `Expected date stamp for rotation ${rotation}`).toBeDefined();
      expect(dateToken?.normX).toBeCloseTo(0.25, 1);
      expect(dateToken?.normY).toBeGreaterThanOrEqual(0.5);
      expect(dateToken?.normY).toBeLessThanOrEqual(0.69);

      // Verify PNG signature image and vector marks (check/cross lines + bullet circle = >= 5 paths) were drawn
      const opTask = getDocument({ data: new Uint8Array(outBytes) });
      try {
        const pdfDoc = await opTask.promise;
        const pdfPage = await pdfDoc.getPage(1);
        const opList = await pdfPage.getOperatorList();
        expect(opList.fnArray).toContain(OPS.paintImageXObject);
        const pathOps = opList.fnArray.filter((op) => op === OPS.constructPath);
        expect(pathOps.length).toBeGreaterThanOrEqual(5);
      } finally {
        await opTask.destroy();
      }
    }
  });

  it('strips PDF Info and XMP metadata by default and preserves when disabled', async () => {
    const fixture = await createAcroFormFixturePdf({ withMetadata: true });

    const stripped = await exportFilledPdf(fixture, {
      fieldValues: { full_name: 'Clean Export' },
      annotations: [],
      flattenForm: true,
      stripMetadata: true,
    });
    const strippedDoc = await PDFDocument.load(stripped);
    expect(strippedDoc.getTitle() ?? '').toBe('');
    expect(strippedDoc.getAuthor() ?? '').toBe('');
    expect(strippedDoc.getSubject() ?? '').toBe('');
    expect(strippedDoc.catalog.get(PDFName.of('Metadata'))).toBeUndefined();
    const rawLatin1 = new TextDecoder('latin1').decode(stripped);
    expect(rawLatin1).not.toContain('Confidential Tax W-9');
    expect(rawLatin1).not.toContain('Private Taxpayer');
    expect(rawLatin1).not.toContain('SecretOwnerXMP');

    const preserved = await exportFilledPdf(fixture, {
      fieldValues: { full_name: 'Keep Meta' },
      annotations: [],
      flattenForm: false,
      stripMetadata: false,
    });
    const preservedDoc = await PDFDocument.load(preserved);
    expect(preservedDoc.getTitle()).toBe('Confidential Tax W-9');
  });

  it('detects existing /Sig & /ByteRange signatures, XFA-only dynamic forms, and rejects encrypted PDFs cleanly', async () => {
    // 1. /Sig & /ByteRange warning
    const signedPdf = await createAcroFormFixturePdf({ withSignatureField: true });
    const sigInspection = await inspectPdfForm(signedPdf);
    expect(sigInspection.signatures.hasSignatures).toBe(true);
    expect(sigInspection.signatures.signatureCount).toBeGreaterThanOrEqual(1);

    // 2. XFA-only dynamic form detection
    const xfaDoc = await PDFDocument.create();
    xfaDoc.addPage([400, 600]);
    const xfaStream = xfaDoc.context.flateStream('<xdp:xdp></xdp:xdp>');
    const acroDict = xfaDoc.context.obj({
      Fields: [],
      XFA: xfaDoc.context.register(xfaStream),
    });
    xfaDoc.catalog.set(PDFName.of('AcroForm'), xfaDoc.context.register(acroDict));
    const xfaBytes = await xfaDoc.save();

    const xfaInspection = await inspectPdfForm(xfaBytes);
    expect(xfaInspection.hasXfa).toBe(true);
    expect(xfaInspection.isXfaOnly).toBe(true);
    expect(xfaInspection.fields).toHaveLength(0);

    // 3. Encrypted PDF clean error
    const encDoc = await PDFDocument.create();
    encDoc.addPage([300, 400]);
    const encDict = encDoc.context.obj({
      Filter: PDFName.of('Standard'),
      V: 1,
      R: 2,
      O: PDFString.of('01234567890123456789012345678901'),
      U: PDFString.of('01234567890123456789012345678901'),
      P: -4,
    });
    encDoc.context.trailerInfo.Encrypt = encDoc.context.register(encDict);
    const encBytes = await encDoc.save();

    await expect(inspectPdfForm(encBytes)).rejects.toMatchObject({
      name: 'PdfEncryptedError',
      code: 'PDF_ENCRYPTED',
    });
  });

  it('handles unsupported non-Latin Unicode characters safely via WinAnsi fallback without crashing', async () => {
    const flatPdf = await createRotatedCroppedFlatPdf(0, [0, 0, 500, 620]);
    const outBytes = await exportFilledPdf(flatPdf, {
      fieldValues: {},
      annotations: [
        {
          id: 'uni-1',
          kind: 'text',
          pageIndex: 0,
          rect: { x: 0.1, y: 0.2, width: 0.6, height: 0.08 },
          text: 'Hello 東京 — “world”',
          fontSize: 14,
          inkColor: 'black',
          fontWeight: 'regular',
        },
      ],
      flattenForm: true,
      stripMetadata: true,
    });

    const pages = await extractTextItemsWithViewport(outBytes);
    expect(pages[0]?.text).toContain('Hello ?? — “world”');
  });
});
