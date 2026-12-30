import { planResumeLayout, type ResumeFontVariant, type ResumeTextTone } from './resume-layout.ts';
import { preNormalizePastedBullets, type ResumeDocument } from './resume-schema.ts';

export interface GeneratedResumePdf {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
}

const TEXT_TONE_RGB: Readonly<Record<ResumeTextTone, readonly [number, number, number]>> = {
  primary: [0.08, 0.09, 0.11],
  secondary: [0.27, 0.29, 0.33],
  muted: [0.45, 0.48, 0.53],
};

/**
 * Dynamically loads `@tools/engine-pdf` (`@cantoo/pdf-lib`) and renders an ATS-clean,
 * selectable-text single-column PDF with clickable mailto/URL link annotations and
 * zero Info/XMP metadata.
 */
export async function generateResumePdf(doc: ResumeDocument): Promise<GeneratedResumePdf> {
  const { loadPdfLib, normalizeWinAnsiText, stripPdfMetadata } = await import('@tools/engine-pdf');
  const { PDFDocument, PDFName, PDFString, StandardFonts, rgb } = await loadPdfLib();

  const pdfDoc = await PDFDocument.create();
  const isSerif = doc.template === 'classic';
  const fonts = {
    regular: await pdfDoc.embedFont(isSerif ? StandardFonts.TimesRoman : StandardFonts.Helvetica),
    bold: await pdfDoc.embedFont(
      isSerif ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold,
    ),
    italic: await pdfDoc.embedFont(
      isSerif ? StandardFonts.TimesRomanItalic : StandardFonts.HelveticaOblique,
    ),
  };

  const normalizeText = (raw: string): string =>
    normalizeWinAnsiText(preNormalizePastedBullets(raw));

  const measureTextWidth = (text: string, fontSize: number, variant: ResumeFontVariant): number => {
    const safe = normalizeText(text).replace(/\n/g, ' ');
    return fonts[variant].widthOfTextAtSize(safe, fontSize);
  };

  const plan = planResumeLayout(doc, {
    measureTextWidth,
    normalizeText,
  });

  for (const plannedPage of plan.pages) {
    const page = pdfDoc.addPage([plan.pageWidthPt, plan.pageHeightPt]);
    const annotRefs: ReturnType<typeof pdfDoc.context.register>[] = [];

    for (const op of plannedPage.ops) {
      if (op.type === 'rule') {
        const shade = op.tone === 'strong' ? 0.18 : 0.78;
        page.drawLine({
          start: { x: op.x1, y: op.y },
          end: { x: op.x2, y: op.y },
          thickness: op.thickness,
          color: rgb(shade, shade, shade),
        });
        continue;
      }

      const safeText = normalizeText(op.text).replace(/\n/g, ' ');
      if (!safeText) continue;

      const [r, g, b] = TEXT_TONE_RGB[op.tone];
      page.drawText(safeText, {
        x: op.x,
        y: op.y,
        size: op.fontSize,
        font: fonts[op.variant],
        color: rgb(r, g, b),
      });

      if (op.linkUrl && op.linkWidth && op.linkWidth > 0) {
        const safeUri = normalizeText(op.linkUrl).replace(/\s+/g, '');
        if (safeUri) {
          const linkAnnot = pdfDoc.context.obj({
            Type: 'Annot',
            Subtype: 'Link',
            Rect: [op.x, op.y - 2, op.x + op.linkWidth, op.y + op.fontSize],
            Border: [0, 0, 0],
            A: {
              Type: 'Action',
              S: 'URI',
              URI: PDFString.of(safeUri),
            },
          });
          annotRefs.push(pdfDoc.context.register(linkAnnot));
        }
      }
    }

    if (annotRefs.length > 0) {
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj(annotRefs));
    }
  }

  stripPdfMetadata(pdfDoc, PDFName);
  const bytes = await pdfDoc.save({ updateFieldAppearances: false });

  return {
    bytes,
    pageCount: plan.pages.length,
  };
}
