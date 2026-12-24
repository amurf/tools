import type { NormalizedBox } from '@suite/core';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type {
  PdfPageGeometry,
  PdfSignatureDetectionResult,
  SignatureInkColor,
} from '@suite/engine-pdf';

export type FillTextAlignment = 'left' | 'center' | 'right';
export type FillFontWeight = 'regular' | 'bold';
export type FillMarkSymbol = 'check' | 'cross' | 'bullet';

export interface FormFieldWidget {
  readonly pageIndex: number;
  readonly rect: NormalizedBox;
  /** For radio groups, the specific option string activated by this widget. */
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

export type FormFieldValues = Readonly<Record<string, string | boolean>>;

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

async function loadPdfEngine(): Promise<typeof PdfEngineNs> {
  return import('@suite/engine-pdf');
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function pdfRectToNormalizedVisual(
  engine: typeof PdfEngineNs,
  geometry: PdfPageGeometry,
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): NormalizedBox {
  const corners = [
    engine.pdfPointToNormalizedVisual(geometry, { x: rect.x, y: rect.y }),
    engine.pdfPointToNormalizedVisual(geometry, { x: rect.x + rect.width, y: rect.y }),
    engine.pdfPointToNormalizedVisual(geometry, { x: rect.x, y: rect.y + rect.height }),
    engine.pdfPointToNormalizedVisual(geometry, {
      x: rect.x + rect.width,
      y: rect.y + rect.height,
    }),
  ];

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pt of corners) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  const x = clampUnit(minX);
  const y = clampUnit(minY);
  const x2 = clampUnit(maxX);
  const y2 = clampUnit(maxY);

  return {
    x,
    y,
    width: Math.max(0.005, x2 - x),
    height: Math.max(0.005, y2 - y),
  };
}

function decodePdfNameText(nameObj: {
  decodeText?: () => string;
  asString?: () => string;
}): string {
  if (typeof nameObj.decodeText === 'function') {
    return nameObj.decodeText();
  }
  if (typeof nameObj.asString === 'function') {
    return nameObj.asString().replace(/^\//, '');
  }
  return '';
}

function mapTextAlignment(raw: number | undefined): FillTextAlignment {
  if (raw === 1) return 'center';
  if (raw === 2) return 'right';
  return 'left';
}

/**
 * Inspects a local PDF for encryption, XFA dynamic forms, existing cryptographic signatures,
 * page geometries (`CropBox` + `/Rotate`), and interactive AcroForm fields with visual widget boxes.
 */
export async function inspectPdfForm(bytes: Uint8Array): Promise<PdfFormInspection> {
  const engine = await loadPdfEngine();
  const pdfLib = await engine.loadPdfLib();
  const {
    PDFArray,
    PDFCheckBox,
    PDFDict,
    PDFDocument,
    PDFDropdown,
    PDFName,
    PDFOptionList,
    PDFRadioGroup,
    PDFRef,
    PDFTextField,
  } = pdfLib;

  let doc: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    doc = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) {
      throw new engine.PdfEncryptedError(
        'This PDF is password-protected or encrypted. Remove password protection before filling it locally.',
      );
    }
    throw error;
  }

  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new engine.PdfEncryptedError(
      'This PDF is password-protected or encrypted. Remove password protection before filling it locally.',
    );
  }

  const pages = doc.getPages();
  const pageGeometries = pages.map((page) => engine.getPageGeometryFromPdfLibPage(page));
  const signatures = await engine.detectPdfSignatures(doc);

  const pageRefToIndex = new Map<string, number>();
  const annotRefToPageIndex = new Map<string, number>();

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (!page) continue;
    pageRefToIndex.set(page.ref.toString(), i);
    const annots = page.node.Annots();
    if (annots instanceof PDFArray) {
      for (let a = 0; a < annots.size(); a++) {
        const entry = annots.get(a);
        if (entry instanceof PDFRef) {
          annotRefToPageIndex.set(entry.toString(), i);
        }
      }
    }
  }

  let hasXfa = false;
  let hasEmptyAcroFields = false;
  const acroFormObj = doc.catalog.lookup(PDFName.of('AcroForm'));
  if (acroFormObj instanceof PDFDict) {
    if (acroFormObj.has(PDFName.of('XFA'))) {
      hasXfa = true;
    }
    const rawFieldsArray = acroFormObj.lookup(PDFName.of('Fields'));
    if (rawFieldsArray instanceof PDFArray && rawFieldsArray.size() === 0) {
      hasEmptyAcroFields = true;
    }
  }

  const fields: AcroFormFieldDescriptor[] = [];

  if (!(hasXfa && hasEmptyAcroFields)) {
    try {
      const form = doc.getForm();
      const rawFields = form.getFields();

      for (const rawField of rawFields) {
        const name = rawField.getName();
        const readOnly = rawField.isReadOnly();
        const rawWidgets = rawField.acroField.getWidgets();
        const radioOptions = rawField instanceof PDFRadioGroup ? rawField.getOptions() : [];

        const widgets: FormFieldWidget[] = [];
        for (let wIdx = 0; wIdx < rawWidgets.length; wIdx++) {
          const widget = rawWidgets[wIdx];
          if (!widget) continue;

          let pageIndex: number | undefined;
          const pRef = widget.P();
          if (pRef) {
            pageIndex = pageRefToIndex.get(pRef.toString());
          }
          if (pageIndex === undefined) {
            const widgetRef = doc.context.getObjectRef(widget.dict);
            if (widgetRef) {
              pageIndex = annotRefToPageIndex.get(widgetRef.toString());
            }
          }
          const resolvedPageIndex = pageIndex ?? 0;
          const geometry = pageGeometries[resolvedPageIndex];
          if (!geometry) continue;

          const rect = pdfRectToNormalizedVisual(engine, geometry, widget.getRectangle());
          let optionValue: string | undefined;
          if (rawField instanceof PDFRadioGroup) {
            const onVal = widget.getOnValue();
            const decoded = onVal ? decodePdfNameText(onVal) : '';
            optionValue =
              decoded && radioOptions.includes(decoded) ? decoded : (radioOptions[wIdx] ?? decoded);
          }

          widgets.push({
            pageIndex: resolvedPageIndex,
            rect,
            ...(optionValue !== undefined ? { optionValue } : {}),
          });
        }

        if (rawField instanceof PDFTextField) {
          fields.push({
            kind: 'text',
            name,
            readOnly,
            widgets,
            value: rawField.getText() ?? '',
            multiline: rawField.isMultiline(),
            maxLength: rawField.getMaxLength() ?? null,
            alignment: mapTextAlignment(rawField.getAlignment()),
          });
        } else if (rawField instanceof PDFCheckBox) {
          fields.push({
            kind: 'checkbox',
            name,
            readOnly,
            widgets,
            checked: rawField.isChecked(),
          });
        } else if (rawField instanceof PDFRadioGroup) {
          fields.push({
            kind: 'radio',
            name,
            readOnly,
            widgets,
            value: rawField.getSelected() ?? '',
            options: radioOptions,
          });
        } else if (rawField instanceof PDFDropdown) {
          const selected = rawField.getSelected();
          fields.push({
            kind: 'dropdown',
            name,
            readOnly,
            widgets,
            value: selected[0] ?? '',
            options: rawField.getOptions(),
            editable: rawField.isEditable(),
          });
        } else if (rawField instanceof PDFOptionList) {
          const selected = rawField.getSelected();
          fields.push({
            kind: 'option-list',
            name,
            readOnly,
            widgets,
            value: selected[0] ?? '',
            options: rawField.getOptions(),
          });
        }
      }
    } catch {
      // Malformed AcroForm dictionaries should still allow flat-PDF annotation overlay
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

/**
 * Applies edited AcroForm field values, optionally flattens the form (`form.flatten()`),
 * stamps flat-PDF text, checkmark/cross/bullet marks, dates, and signature PNGs honoring
 * `CropBox` + `/Rotate`, and strips PDF Info + XMP metadata by default.
 */
export async function exportFilledPdf(
  pdfBytes: Uint8Array,
  options: ExportFilledPdfOptions,
): Promise<Uint8Array> {
  const engine = await loadPdfEngine();
  const pdfLib = await engine.loadPdfLib();
  const {
    degrees,
    LineCapStyle,
    PDFCheckBox,
    PDFDocument,
    PDFDropdown,
    PDFName,
    PDFOptionList,
    PDFRadioGroup,
    PDFTextField,
    rgb,
    StandardFonts,
  } = pdfLib;

  if (options.shouldCancel?.() || options.signal?.aborted) {
    throw new Error('PDF form export cancelled.');
  }

  let doc: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) {
      throw new engine.PdfEncryptedError(
        'This PDF is password-protected or encrypted. Remove password protection before exporting.',
      );
    }
    throw error;
  }

  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt !== undefined) {
    throw new engine.PdfEncryptedError(
      'This PDF is password-protected or encrypted. Remove password protection before exporting.',
    );
  }

  options.onProgress?.(15);

  const regularFont = await doc.embedFont(StandardFonts.Helvetica);
  let boldFont: Awaited<ReturnType<typeof doc.embedFont>> | null = null;

  const getBoldFont = async () => {
    boldFont ??= await doc.embedFont(StandardFonts.HelveticaBold);
    return boldFont;
  };

  // 1. Apply AcroForm values
  try {
    const form = doc.getForm();
    const fields = form.getFields();
    if (fields.length > 0) {
      for (const field of fields) {
        if (options.shouldCancel?.() || options.signal?.aborted) {
          throw new Error('PDF form export cancelled.');
        }
        const name = field.getName();
        if (!Object.prototype.hasOwnProperty.call(options.fieldValues, name)) continue;
        const val = options.fieldValues[name];

        if (field instanceof PDFTextField && typeof val === 'string') {
          let normalized = engine.normalizeWinAnsiText(val);
          const maxLen = field.getMaxLength();
          if (typeof maxLen === 'number' && maxLen > 0 && normalized.length > maxLen) {
            normalized = normalized.slice(0, maxLen);
          }
          field.setText(normalized);
        } else if (field instanceof PDFCheckBox && typeof val === 'boolean') {
          if (val) {
            field.check();
          } else {
            field.uncheck();
          }
        } else if (field instanceof PDFRadioGroup && typeof val === 'string') {
          if (val && field.getOptions().includes(val)) {
            field.select(val);
          } else {
            field.clear();
          }
        } else if (field instanceof PDFDropdown && typeof val === 'string') {
          if (val && (field.getOptions().includes(val) || field.isEditable())) {
            field.select(val);
          } else {
            field.clear();
          }
        } else if (field instanceof PDFOptionList && typeof val === 'string') {
          if (val && field.getOptions().includes(val)) {
            field.select(val);
          } else {
            field.clear();
          }
        }
      }

      form.updateFieldAppearances(regularFont);
      if (options.flattenForm !== false) {
        form.flatten();
      }
    }
  } catch (error: unknown) {
    if (error instanceof Error && /cancelled/i.test(error.message)) {
      throw error;
    }
    // Continue stamping flat annotations even if PDF has no/malformed AcroForm
  }

  options.onProgress?.(45);

  // 2. Stamp flat-PDF annotations (text, date, vector marks, signature PNGs)
  const pageCount = doc.getPageCount();
  const totalAnnotations = Math.max(1, options.annotations.length);

  for (let idx = 0; idx < options.annotations.length; idx++) {
    if (options.shouldCancel?.() || options.signal?.aborted) {
      throw new Error('PDF form export cancelled.');
    }
    const annotation = options.annotations[idx];
    if (!annotation || annotation.pageIndex < 0 || annotation.pageIndex >= pageCount) continue;

    const page = doc.getPage(annotation.pageIndex);
    const geometry = engine.getPageGeometryFromPdfLibPage(page);
    const visualSize = engine.getVisualPageSize(geometry);

    if (annotation.kind === 'signature') {
      await engine.stampImageOnPdfPage(doc, page, {
        bytes: annotation.imageBytes,
        mime: annotation.mime,
        rect: annotation.rect,
      });
    } else if (annotation.kind === 'mark') {
      const colorTuple = engine.SIGNATURE_INK_STYLES[annotation.inkColor].rgb;
      const strokeColor = rgb(colorTuple[0], colorTuple[1], colorTuple[2]);
      const boxW = annotation.rect.width * visualSize.width;
      const boxH = annotation.rect.height * visualSize.height;
      const minDim = Math.max(6, Math.min(boxW, boxH));
      const thickness = Math.max(1.4, minDim * 0.14);

      const toPdf = (fx: number, fy: number) =>
        engine.normalizedVisualPointToPdf(geometry, {
          x: annotation.rect.x + annotation.rect.width * fx,
          y: annotation.rect.y + annotation.rect.height * fy,
        });

      if (annotation.markSymbol === 'check') {
        const p1 = toPdf(0.14, 0.54);
        const p2 = toPdf(0.4, 0.82);
        const p3 = toPdf(0.88, 0.18);
        page.drawLine({
          start: p1,
          end: p2,
          thickness,
          color: strokeColor,
          lineCap: LineCapStyle.Round,
        });
        page.drawLine({
          start: p2,
          end: p3,
          thickness,
          color: strokeColor,
          lineCap: LineCapStyle.Round,
        });
      } else if (annotation.markSymbol === 'cross') {
        page.drawLine({
          start: toPdf(0.18, 0.18),
          end: toPdf(0.82, 0.82),
          thickness,
          color: strokeColor,
          lineCap: LineCapStyle.Round,
        });
        page.drawLine({
          start: toPdf(0.82, 0.18),
          end: toPdf(0.18, 0.82),
          thickness,
          color: strokeColor,
          lineCap: LineCapStyle.Round,
        });
      } else {
        const center = toPdf(0.5, 0.5);
        page.drawCircle({
          x: center.x,
          y: center.y,
          size: Math.max(2, minDim * 0.28),
          color: strokeColor,
        });
      }
    } else {
      const normalized = engine.normalizeWinAnsiText(annotation.text);
      const lines = normalized.split(/\r?\n/);
      const font = annotation.fontWeight === 'bold' ? await getBoldFont() : regularFont;
      const fontSize = Math.max(8, Math.min(24, annotation.fontSize));
      const colorTuple = engine.SIGNATURE_INK_STYLES[annotation.inkColor].rgb;
      const fillColor = rgb(colorTuple[0], colorTuple[1], colorTuple[2]);
      const lineStepNorm = (fontSize * 1.24) / Math.max(1, visualSize.height);
      const firstLineOffsetNorm =
        lines.length === 1
          ? Math.min(
              annotation.rect.height * 0.82,
              (fontSize * 0.96) / Math.max(1, visualSize.height),
            )
          : (fontSize * 0.96) / Math.max(1, visualSize.height);

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
        const lineText = lines[lineIdx] ?? '';
        if (lineText.length === 0) continue;
        const baselineY = annotation.rect.y + firstLineOffsetNorm + lineIdx * lineStepNorm;
        const anchor = engine.normalizedVisualPointToPdf(geometry, {
          x: annotation.rect.x,
          y: Math.min(0.995, baselineY),
        });
        page.drawText(lineText, {
          x: anchor.x,
          y: anchor.y,
          size: fontSize,
          font,
          color: fillColor,
          rotate: degrees(geometry.rotation),
        });
      }
    }

    options.onProgress?.(45 + Math.round(((idx + 1) / totalAnnotations) * 45));
  }

  // 3. Strip Info + XMP metadata by default
  if (options.stripMetadata !== false) {
    engine.stripPdfMetadata(doc, PDFName);
  }

  options.onProgress?.(100);
  return doc.save({ updateFieldAppearances: false });
}
