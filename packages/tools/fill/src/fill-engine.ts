import { clampNumber, normalizeWinAnsiText, type NormalizedBox } from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type {
  PdfPageGeometry,
  PdfSignatureDetectionResult,
  SignatureInkColor,
} from '@tools/engine-pdf';

export type FillTextAlignment = 'left' | 'center' | 'right';
export type FillFontWeight = 'regular' | 'bold';
export type FillMarkSymbol = 'check' | 'cross' | 'bullet';
export type FormFieldValues = Readonly<Record<string, string | boolean>>;

export interface FormFieldWidget {
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly optionValue?: string;
}
interface FormFieldBase {
  readonly name: string;
  readonly readOnly: boolean;
  readonly widgets: readonly FormFieldWidget[];
}
export interface TextFormField extends FormFieldBase {
  readonly kind: 'text';
  readonly value: string;
  readonly multiline: boolean;
  readonly maxLength: number | null;
  readonly alignment: FillTextAlignment;
}
export interface CheckboxFormField extends FormFieldBase {
  readonly kind: 'checkbox';
  readonly checked: boolean;
}
export interface RadioFormField extends FormFieldBase {
  readonly kind: 'radio';
  readonly value: string;
  readonly options: readonly string[];
}
export interface DropdownFormField extends FormFieldBase {
  readonly kind: 'dropdown';
  readonly value: string;
  readonly options: readonly string[];
  readonly editable: boolean;
}
export interface OptionListFormField extends FormFieldBase {
  readonly kind: 'option-list';
  readonly value: string;
  readonly options: readonly string[];
}
export type AcroFormFieldDescriptor =
  | TextFormField
  | CheckboxFormField
  | RadioFormField
  | DropdownFormField
  | OptionListFormField;

export interface PdfFormInspection {
  readonly pageCount: number;
  readonly pageGeometries: readonly PdfPageGeometry[];
  readonly fields: readonly AcroFormFieldDescriptor[];
  readonly signatures: PdfSignatureDetectionResult;
  readonly hasXfa: boolean;
  readonly isXfaOnly: boolean;
}
export interface TextFillAnnotation {
  readonly id: string;
  readonly kind: 'text' | 'date';
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly text: string;
  readonly fontSize: number;
  readonly inkColor: SignatureInkColor;
  readonly fontWeight: FillFontWeight;
}
export interface MarkFillAnnotation {
  readonly id: string;
  readonly kind: 'mark';
  readonly markSymbol: FillMarkSymbol;
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly inkColor: SignatureInkColor;
}
export interface SignatureFillAnnotation {
  readonly id: string;
  readonly kind: 'signature';
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  readonly imageBytes: Uint8Array;
  readonly mime: 'image/png' | 'image/jpeg';
  readonly aspectRatio: number;
}
export type FillAnnotation = TextFillAnnotation | MarkFillAnnotation | SignatureFillAnnotation;

export interface ExportFilledPdfOptions {
  readonly fieldValues: FormFieldValues;
  readonly annotations: readonly FillAnnotation[];
  readonly flattenForm?: boolean;
  readonly stripMetadata?: boolean;
  readonly onProgress?: (progress: number) => void;
  readonly shouldCancel?: () => boolean;
  readonly signal?: AbortSignal;
}

const ENCRYPTED_MSG =
  'This PDF is password-protected or encrypted. Remove password protection before filling it locally.';
const loadPdfEngine = (): Promise<typeof PdfEngineNs> => import('@tools/engine-pdf');
const clampUnit = (v: number): number => (Number.isFinite(v) ? clampNumber(v, 0, 1) : 0);
const mapAlignment = (raw: number | undefined): FillTextAlignment =>
  raw === 1 ? 'center' : raw === 2 ? 'right' : 'left';
const decodePdfName = (n: { decodeText?: () => string; asString?: () => string }): string =>
  typeof n.decodeText === 'function'
    ? n.decodeText()
    : typeof n.asString === 'function'
      ? n.asString().replace(/^\//, '')
      : '';
const checkCancel = (o: ExportFilledPdfOptions): void => {
  if (o.shouldCancel?.() || o.signal?.aborted) throw new Error('PDF form export cancelled.');
};

function pdfRectToVisual(
  engine: typeof PdfEngineNs,
  geometry: PdfPageGeometry,
  r: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): NormalizedBox {
  const pts = [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ].map(([x = 0, y = 0]) => engine.pdfPointToNormalizedVisual(geometry, { x, y }));
  const x = clampUnit(Math.min(...pts.map((p) => p.x)));
  const y = clampUnit(Math.min(...pts.map((p) => p.y)));
  return {
    x,
    y,
    width: Math.max(0.005, clampUnit(Math.max(...pts.map((p) => p.x))) - x),
    height: Math.max(0.005, clampUnit(Math.max(...pts.map((p) => p.y))) - y),
  };
}

export async function inspectPdfForm(bytes: Uint8Array): Promise<PdfFormInspection> {
  const engine = await loadPdfEngine();
  const lib = await engine.loadPdfLib();

  let doc: Awaited<ReturnType<typeof lib.PDFDocument.load>>;
  try {
    doc = await lib.PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error: unknown) {
    if (/encrypt|password/i.test(error instanceof Error ? error.message : String(error))) {
      throw new engine.PdfEncryptedError(ENCRYPTED_MSG);
    }
    throw error;
  }
  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new engine.PdfEncryptedError(ENCRYPTED_MSG);
  }

  const pages = doc.getPages();
  const pageGeometries = pages.map((p) => engine.getPageGeometryFromPdfLibPage(p));
  const signatures = await engine.detectPdfSignatures(doc);

  const pageRefToIdx = new Map<string, number>();
  const annotRefToIdx = new Map<string, number>();
  pages.forEach((page, i) => {
    pageRefToIdx.set(page.ref.toString(), i);
    const annots = page.node.Annots();
    if (annots instanceof lib.PDFArray) {
      for (let a = 0; a < annots.size(); a++) {
        const entry = annots.get(a);
        if (entry instanceof lib.PDFRef) annotRefToIdx.set(entry.toString(), i);
      }
    }
  });

  const acro = doc.catalog.lookup(lib.PDFName.of('AcroForm'));
  const hasXfa = acro instanceof lib.PDFDict && acro.has(lib.PDFName.of('XFA'));
  const rawArr = acro instanceof lib.PDFDict ? acro.lookup(lib.PDFName.of('Fields')) : undefined;
  const fields: AcroFormFieldDescriptor[] = [];

  if (!(hasXfa && rawArr instanceof lib.PDFArray && rawArr.size() === 0)) {
    try {
      for (const raw of doc.getForm().getFields()) {
        const radioOpts = raw instanceof lib.PDFRadioGroup ? raw.getOptions() : [];
        const widgets: FormFieldWidget[] = [];
        raw.acroField.getWidgets().forEach((widget, wIdx) => {
          const pRef = widget.P();
          const wRef = pRef ? undefined : doc.context.getObjectRef(widget.dict);
          const pageIndex =
            (pRef ? pageRefToIdx.get(pRef.toString()) : undefined) ??
            (wRef ? annotRefToIdx.get(wRef.toString()) : undefined) ??
            0;
          const geom = pageGeometries[pageIndex];
          if (!geom) return;
          let optionValue: string | undefined;
          if (raw instanceof lib.PDFRadioGroup) {
            const onVal = widget.getOnValue();
            const dec = onVal ? decodePdfName(onVal) : '';
            optionValue = dec && radioOpts.includes(dec) ? dec : (radioOpts[wIdx] ?? dec);
          }
          widgets.push({
            pageIndex,
            rect: pdfRectToVisual(engine, geom, widget.getRectangle()),
            ...(optionValue !== undefined ? { optionValue } : {}),
          });
        });

        const base = { name: raw.getName(), readOnly: raw.isReadOnly(), widgets };
        if (raw instanceof lib.PDFTextField) {
          fields.push({
            ...base,
            kind: 'text',
            value: raw.getText() ?? '',
            multiline: raw.isMultiline(),
            maxLength: raw.getMaxLength() ?? null,
            alignment: mapAlignment(raw.getAlignment()),
          });
        } else if (raw instanceof lib.PDFCheckBox) {
          fields.push({ ...base, kind: 'checkbox', checked: raw.isChecked() });
        } else if (raw instanceof lib.PDFRadioGroup) {
          fields.push({
            ...base,
            kind: 'radio',
            value: raw.getSelected() ?? '',
            options: radioOpts,
          });
        } else if (raw instanceof lib.PDFDropdown) {
          fields.push({
            ...base,
            kind: 'dropdown',
            value: raw.getSelected()[0] ?? '',
            options: raw.getOptions(),
            editable: raw.isEditable(),
          });
        } else if (raw instanceof lib.PDFOptionList) {
          fields.push({
            ...base,
            kind: 'option-list',
            value: raw.getSelected()[0] ?? '',
            options: raw.getOptions(),
          });
        }
      }
    } catch {
      // Malformed AcroForm dictionaries still allow flat-PDF annotation overlays
    }
  }

  return {
    pageCount: pages.length,
    pageGeometries,
    fields,
    signatures,
    hasXfa,
    isXfaOnly: hasXfa && fields.length === 0,
  };
}

export async function exportFilledPdf(
  pdfBytes: Uint8Array,
  options: ExportFilledPdfOptions,
): Promise<Uint8Array> {
  const engine = await loadPdfEngine();
  const lib = await engine.loadPdfLib();

  checkCancel(options);
  const doc = await engine.loadUnencryptedPdfDocument(pdfBytes);
  options.onProgress?.(15);

  const regularFont = await doc.embedFont(lib.StandardFonts.Helvetica);
  let boldFont: Awaited<ReturnType<typeof doc.embedFont>> | null = null;
  const getBoldFont = async () =>
    (boldFont ??= await doc.embedFont(lib.StandardFonts.HelveticaBold));

  try {
    const form = doc.getForm();
    const fields = form.getFields();
    if (fields.length > 0) {
      for (const field of fields) {
        checkCancel(options);
        const name = field.getName();
        if (!Object.hasOwn(options.fieldValues, name)) continue;
        const val = options.fieldValues[name];
        if (field instanceof lib.PDFTextField && typeof val === 'string') {
          const norm = normalizeWinAnsiText(val);
          const max = field.getMaxLength();
          field.setText(typeof max === 'number' && max > 0 ? norm.slice(0, max) : norm);
        } else if (field instanceof lib.PDFCheckBox && typeof val === 'boolean') {
          if (val) field.check();
          else field.uncheck();
        } else if (
          typeof val === 'string' &&
          (field instanceof lib.PDFRadioGroup ||
            field instanceof lib.PDFDropdown ||
            field instanceof lib.PDFOptionList)
        ) {
          const ok =
            val.length > 0 &&
            (field.getOptions().includes(val) ||
              (field instanceof lib.PDFDropdown && field.isEditable()));
          if (ok) field.select(val);
          else field.clear();
        }
      }
      form.updateFieldAppearances(regularFont);
      if (options.flattenForm !== false) form.flatten();
    }
  } catch (error: unknown) {
    if (error instanceof Error && /cancelled/i.test(error.message)) throw error;
  }

  options.onProgress?.(45);

  const pageCount = doc.getPageCount();
  const total = Math.max(1, options.annotations.length);

  for (let idx = 0; idx < options.annotations.length; idx++) {
    checkCancel(options);
    const ann = options.annotations[idx];
    if (!ann || ann.pageIndex < 0 || ann.pageIndex >= pageCount) continue;

    const page = doc.getPage(ann.pageIndex);
    const geom = engine.getPageGeometryFromPdfLibPage(page);
    const vis = engine.getVisualPageSize(geom);

    if (ann.kind === 'signature') {
      await engine.stampImageOnPdfPage(doc, page, {
        bytes: ann.imageBytes,
        mime: ann.mime,
        rect: ann.rect,
      });
    } else if (ann.kind === 'mark') {
      const [r, g, b] = engine.SIGNATURE_INK_STYLES[ann.inkColor].rgb;
      const color = lib.rgb(r, g, b);
      const minDim = Math.max(
        6,
        Math.min(ann.rect.width * vis.width, ann.rect.height * vis.height),
      );
      const thickness = Math.max(1.4, minDim * 0.14);
      const toPdf = (fx: number, fy: number) =>
        engine.normalizedVisualPointToPdf(geom, {
          x: ann.rect.x + ann.rect.width * fx,
          y: ann.rect.y + ann.rect.height * fy,
        });
      const seg = (a: [number, number], c: [number, number]) =>
        page.drawLine({
          start: toPdf(a[0], a[1]),
          end: toPdf(c[0], c[1]),
          thickness,
          color,
          lineCap: lib.LineCapStyle.Round,
        });
      if (ann.markSymbol === 'check') {
        seg([0.14, 0.54], [0.4, 0.82]);
        seg([0.4, 0.82], [0.88, 0.18]);
      } else if (ann.markSymbol === 'cross') {
        seg([0.18, 0.18], [0.82, 0.82]);
        seg([0.82, 0.18], [0.18, 0.82]);
      } else {
        const c = toPdf(0.5, 0.5);
        page.drawCircle({ x: c.x, y: c.y, size: Math.max(2, minDim * 0.28), color });
      }
    } else {
      const lines = normalizeWinAnsiText(ann.text).split(/\r?\n/);
      const font = ann.fontWeight === 'bold' ? await getBoldFont() : regularFont;
      const size = clampNumber(ann.fontSize, 8, 24);
      const [r, g, b] = engine.SIGNATURE_INK_STYLES[ann.inkColor].rgb;
      const color = lib.rgb(r, g, b);
      const visH = Math.max(1, vis.height);
      const step = (size * 1.24) / visH;
      const baseOff = (size * 0.96) / visH;
      const firstOff = lines.length === 1 ? Math.min(ann.rect.height * 0.82, baseOff) : baseOff;

      lines.forEach((line, i) => {
        if (!line) return;
        const pt = engine.normalizedVisualPointToPdf(geom, {
          x: ann.rect.x,
          y: Math.min(0.995, ann.rect.y + firstOff + i * step),
        });
        page.drawText(line, {
          x: pt.x,
          y: pt.y,
          size,
          font,
          color,
          rotate: lib.degrees(geom.rotation),
        });
      });
    }
    options.onProgress?.(45 + Math.round(((idx + 1) / total) * 45));
  }

  if (options.stripMetadata !== false) engine.stripPdfMetadata(doc, lib.PDFName);
  options.onProgress?.(100);
  return doc.save({ updateFieldAppearances: false });
}
