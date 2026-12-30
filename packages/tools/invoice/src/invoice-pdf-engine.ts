import type { ProcessedLogoAsset } from './invoice-logo.ts';
import { calculateInvoiceTotals, formatCents } from './invoice-math.ts';
import { INVOICE_MODE_LABELS, type InvoiceDraft, type InvoicePageSize } from './invoice-schema.ts';

export interface GenerateInvoicePdfOptions {
  readonly logo?: ProcessedLogoAsset | null;
}

export interface GeneratedInvoicePdf {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
  readonly hadWinAnsiSubstitutions: boolean;
}

interface FontLike {
  widthOfTextAtSize(text: string, size: number): number;
}

const PAGE_DIMENSIONS: Readonly<Record<InvoicePageSize, readonly [number, number]>> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};

const MARGIN_X = 48;
const MARGIN_TOP = 48;
const MARGIN_BOTTOM = 54;
const MAX_LOGO_PT_WIDTH = 120;
const MAX_LOGO_PT_HEIGHT = 44;

function wrapSingleLine(text: string, font: FontLike, size: number, maxWidth: number): string[] {
  const trimmed = text.trimEnd();
  if (!trimmed) return [''];
  if (font.widthOfTextAtSize(trimmed, size) <= maxWidth) {
    return [trimmed];
  }

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      current = word;
      continue;
    }

    // Hard-break a single token wider than the column
    let chunk = '';
    for (const ch of word) {
      const next = chunk + ch;
      if (chunk && font.widthOfTextAtSize(next, size) > maxWidth) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    current = chunk;
  }

  if (current) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function wrapMultilineText(text: string, font: FontLike, size: number, maxWidth: number): string[] {
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (const para of paragraphs) {
    out.push(...wrapSingleLine(para, font, size, maxWidth));
  }
  return out;
}

/**
 * Generates an unwatermarked, selectable-text vector PDF invoice/receipt/estimate
 * using `@tools/engine-pdf` strictly via dynamic `import()` (ADR-0002 / ADR-0003).
 */
export async function generateInvoicePdf(
  draft: InvoiceDraft,
  options: GenerateInvoicePdfOptions = {},
): Promise<GeneratedInvoicePdf> {
  const pdfEngine = await import('@tools/engine-pdf');
  const { PDFDocument, PDFName, StandardFonts, rgb } = await pdfEngine.loadPdfLib();

  let hadWinAnsiSubstitutions = false;
  const clean = (raw: string): string => {
    if (!raw) return '';
    if (pdfEngine.findUnsupportedWinAnsiChars(raw).length > 0) {
      hadWinAnsiSubstitutions = true;
    }
    return pdfEngine.normalizeWinAnsiText(raw);
  };

  // Resolve a clean WinAnsi currency prefix (if user typed e.g. '₹', fall back to ISO code like 'INR ')
  const rawSymbol = draft.currencySymbol.trim() || '$';
  const symbolUnsupported = pdfEngine.findUnsupportedWinAnsiChars(rawSymbol).length > 0;
  if (symbolUnsupported) {
    hadWinAnsiSubstitutions = true;
  }
  const safeCode = clean(draft.currencyCode.trim());
  const pdfCurrencySymbol = symbolUnsupported
    ? safeCode
      ? `${safeCode} `
      : ''
    : pdfEngine.normalizeWinAnsiText(draft.currencySymbol || '$');

  const totals = calculateInvoiceTotals({
    lineItems: draft.lineItems,
    taxMode: draft.taxMode,
    globalTaxRate: draft.globalTaxRate,
    discountType: draft.discountType,
    discountValue: draft.discountValue,
  });

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const embeddedLogo = options.logo ? await pdfDoc.embedPng(options.logo.bytes) : null;

  const [pageWidth, pageHeight] = PAGE_DIMENSIONS[draft.pageSize];
  const contentWidth = pageWidth - MARGIN_X * 2;
  const rightX = pageWidth - MARGIN_X;

  const inkPrimary = rgb(0.08, 0.08, 0.09);
  const inkSecondary = rgb(0.32, 0.34, 0.37);
  const inkMuted = rgb(0.48, 0.5, 0.54);
  const hairlineColor = rgb(0.86, 0.87, 0.89);
  const headerTint = rgb(0.96, 0.96, 0.97);
  const badgeBg = rgb(0.1, 0.1, 0.11);
  const white = rgb(1, 1, 1);

  const modeTitle = INVOICE_MODE_LABELS[draft.mode].toUpperCase();
  const safeInvoiceNumber = clean(draft.invoiceNumber.trim());

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - MARGIN_TOP;

  const drawRightText = (
    text: string,
    xRight: number,
    y: number,
    size: number,
    font: typeof fontRegular,
    color = inkPrimary,
  ): void => {
    if (!text) return;
    const width = font.widthOfTextAtSize(text, size);
    page.drawText(text, { x: xRight - width, y, size, font, color });
  };

  const drawHairline = (y: number): void => {
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: rightX, y },
      thickness: 0.6,
      color: hairlineColor,
    });
  };

  // Column geometry for line-items table
  const showPerLineTax = draft.taxMode === 'per-line';
  const colAmountRight = rightX - 6;
  const colTaxRight = showPerLineTax ? colAmountRight - 84 : colAmountRight;
  const colPriceRight = showPerLineTax ? colTaxRight - 48 : colAmountRight - 88;
  const colQtyRight = colPriceRight - 78;
  const colDescX = MARGIN_X + 6;
  const colDescMaxWidth = Math.max(120, colQtyRight - 46 - colDescX);

  const drawTableHeader = (): void => {
    const barHeight = 22;
    page.drawRectangle({
      x: MARGIN_X,
      y: cursorY - barHeight,
      width: contentWidth,
      height: barHeight,
      color: headerTint,
      borderColor: hairlineColor,
      borderWidth: 0.5,
    });
    const textY = cursorY - 14.5;
    page.drawText('Description', {
      x: colDescX,
      y: textY,
      size: 8.5,
      font: fontBold,
      color: inkSecondary,
    });
    drawRightText('Qty', colQtyRight, textY, 8.5, fontBold, inkSecondary);
    drawRightText('Unit Price', colPriceRight, textY, 8.5, fontBold, inkSecondary);
    if (showPerLineTax) {
      drawRightText('Tax %', colTaxRight, textY, 8.5, fontBold, inkSecondary);
    }
    drawRightText('Amount', colAmountRight, textY, 8.5, fontBold, inkSecondary);
    cursorY -= barHeight + 6;
  };

  const startContinuationPage = (repeatTableHeader: boolean): void => {
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    cursorY = pageHeight - MARGIN_TOP;
    const headerLabel = safeInvoiceNumber ? `${modeTitle} · ${safeInvoiceNumber}` : modeTitle;
    page.drawText(headerLabel, {
      x: MARGIN_X,
      y: cursorY - 10,
      size: 9,
      font: fontBold,
      color: inkSecondary,
    });
    cursorY -= 20;
    drawHairline(cursorY);
    cursorY -= 14;
    if (repeatTableHeader) {
      drawTableHeader();
    }
  };

  // --- Page 1 Header: Left (Logo + From) & Right (Document Title + Metadata) ---
  let leftY = cursorY;
  const leftColumnWidth = contentWidth * 0.54;

  if (embeddedLogo) {
    const scale = Math.min(
      1,
      MAX_LOGO_PT_WIDTH / embeddedLogo.width,
      MAX_LOGO_PT_HEIGHT / embeddedLogo.height,
    );
    const drawW = embeddedLogo.width * scale;
    const drawH = embeddedLogo.height * scale;
    page.drawImage(embeddedLogo, {
      x: MARGIN_X,
      y: leftY - drawH,
      width: drawW,
      height: drawH,
    });
    leftY -= drawH + 10;
  }

  const fromName = clean(draft.from.name.trim());
  if (fromName) {
    const lines = wrapMultilineText(fromName, fontBold, 12, leftColumnWidth);
    for (const line of lines) {
      page.drawText(line, {
        x: MARGIN_X,
        y: leftY - 12,
        size: 12,
        font: fontBold,
        color: inkPrimary,
      });
      leftY -= 15;
    }
  }

  const fromTaxId = clean(draft.from.taxId.trim());
  if (fromTaxId) {
    page.drawText(fromTaxId, {
      x: MARGIN_X,
      y: leftY - 10,
      size: 8.5,
      font: fontRegular,
      color: inkMuted,
    });
    leftY -= 12.5;
  }

  const fromAddress = clean(draft.from.address.trim());
  if (fromAddress) {
    const lines = wrapMultilineText(fromAddress, fontRegular, 9, leftColumnWidth);
    for (const line of lines) {
      page.drawText(line, {
        x: MARGIN_X,
        y: leftY - 10,
        size: 9,
        font: fontRegular,
        color: inkSecondary,
      });
      leftY -= 12.5;
    }
  }

  const fromEmail = clean(draft.from.email.trim());
  if (fromEmail) {
    page.drawText(fromEmail, {
      x: MARGIN_X,
      y: leftY - 10,
      size: 8.5,
      font: fontRegular,
      color: inkMuted,
    });
    leftY -= 12.5;
  }

  // Right column: Title + optional PAID badge + Metadata pairs
  let rightY = cursorY;
  drawRightText(modeTitle, rightX, rightY - 18, 20, fontBold, inkPrimary);
  rightY -= 26;

  if (draft.mode === 'receipt') {
    const badgeLabel = 'PAID';
    const badgeW = fontBold.widthOfTextAtSize(badgeLabel, 8.5) + 14;
    const badgeH = 16;
    page.drawRectangle({
      x: rightX - badgeW,
      y: rightY - badgeH,
      width: badgeW,
      height: badgeH,
      color: badgeBg,
    });
    page.drawText(badgeLabel, {
      x: rightX - badgeW + 7,
      y: rightY - 11.5,
      size: 8.5,
      font: fontBold,
      color: white,
    });
    rightY -= badgeH + 8;
  }

  const rawMetaRows: readonly (readonly [string, string])[] = [
    [
      draft.mode === 'receipt'
        ? 'Receipt #'
        : draft.mode === 'estimate'
          ? 'Estimate #'
          : 'Invoice #',
      safeInvoiceNumber,
    ],
    ['Issue Date', clean(draft.issueDate.trim())],
    [draft.mode === 'estimate' ? 'Valid Until' : 'Due Date', clean(draft.dueDate.trim())],
    ['Terms', clean(draft.paymentTerms.trim())],
    ['Currency', safeCode],
  ];
  const metaRows = rawMetaRows.filter((pair) => pair[1].length > 0);
  const rightColMaxWidth = contentWidth * 0.44;
  const maxLabelWidth = metaRows.reduce(
    (max, [label]) => Math.max(max, fontRegular.widthOfTextAtSize(`${label}:`, 8.5)),
    0,
  );
  const maxValueWidth = Math.max(80, rightColMaxWidth - maxLabelWidth - 12);
  const wrappedMetaRows = metaRows.map(([label, value]) => ({
    label,
    lines: wrapSingleLine(value, fontBold, 9, maxValueWidth),
  }));
  const maxRenderedValueWidth = wrappedMetaRows.reduce(
    (max, row) => Math.max(max, ...row.lines.map((line) => fontBold.widthOfTextAtSize(line, 9))),
    0,
  );
  const labelRightX = rightX - Math.max(96, Math.ceil(maxRenderedValueWidth) + 10);

  for (const row of wrappedMetaRows) {
    drawRightText(`${row.label}:`, labelRightX, rightY - 10, 8.5, fontRegular, inkMuted);
    for (const line of row.lines) {
      drawRightText(line, rightX, rightY - 10, 9, fontBold, inkPrimary);
      rightY -= 13.5;
    }
  }

  cursorY = Math.min(leftY, rightY) - 14;
  drawHairline(cursorY);
  cursorY -= 16;

  // --- Bill To section ---
  const toName = clean(draft.billTo.name.trim());
  const toAddress = clean(draft.billTo.address.trim());
  const toReference = clean(draft.billTo.reference.trim());

  if (toName || toAddress || toReference) {
    page.drawText('BILL TO', {
      x: MARGIN_X,
      y: cursorY - 9,
      size: 8,
      font: fontBold,
      color: inkMuted,
    });
    cursorY -= 14;

    if (toName) {
      const lines = wrapMultilineText(toName, fontBold, 10.5, contentWidth * 0.65);
      for (const line of lines) {
        page.drawText(line, {
          x: MARGIN_X,
          y: cursorY - 11,
          size: 10.5,
          font: fontBold,
          color: inkPrimary,
        });
        cursorY -= 14;
      }
    }
    if (toAddress) {
      const lines = wrapMultilineText(toAddress, fontRegular, 9, contentWidth * 0.65);
      for (const line of lines) {
        page.drawText(line, {
          x: MARGIN_X,
          y: cursorY - 10,
          size: 9,
          font: fontRegular,
          color: inkSecondary,
        });
        cursorY -= 12.5;
      }
    }
    if (toReference) {
      page.drawText(`Reference / PO: ${toReference}`, {
        x: MARGIN_X,
        y: cursorY - 10,
        size: 8.5,
        font: fontRegular,
        color: inkMuted,
      });
      cursorY -= 13;
    }
    cursorY -= 12;
  }

  // --- Line Items Table ---
  drawTableHeader();

  const maxAtomicRowHeight = pageHeight - MARGIN_TOP - MARGIN_BOTTOM - 80;
  for (let i = 0; i < draft.lineItems.length; i++) {
    const item = draft.lineItems[i];
    const computed = totals.lines[i];
    if (!item || !computed) continue;

    const descText = clean(item.description.trim()) || 'Line item';
    const descLines = wrapMultilineText(descText, fontRegular, 9.2, colDescMaxWidth);
    const rowHeight = Math.max(18, descLines.length * 12.5 + 8);

    if (rowHeight <= maxAtomicRowHeight) {
      if (cursorY - rowHeight < MARGIN_BOTTOM + 12) {
        startContinuationPage(true);
      }
    } else if (cursorY - 22 < MARGIN_BOTTOM + 12) {
      startContinuationPage(true);
    }

    const qtyDisplay = clean(item.quantity.trim()) || '0';
    for (let li = 0; li < descLines.length; li++) {
      if (li > 0 && cursorY - 12.5 < MARGIN_BOTTOM + 12) {
        startContinuationPage(true);
      }
      const lineY = cursorY - 11.5;
      const textLine = descLines[li] ?? '';
      page.drawText(textLine, {
        x: colDescX,
        y: lineY,
        size: 9.2,
        font: fontRegular,
        color: inkPrimary,
      });

      if (li === 0) {
        drawRightText(qtyDisplay, colQtyRight, lineY, 9.2, fontRegular, inkSecondary);
        drawRightText(
          formatCents(computed.unitPriceCents, pdfCurrencySymbol),
          colPriceRight,
          lineY,
          9.2,
          fontRegular,
          inkSecondary,
        );
        if (showPerLineTax) {
          const rateDisplay = clean(item.taxRate.trim()) || '0';
          drawRightText(`${rateDisplay}%`, colTaxRight, lineY, 9.2, fontRegular, inkSecondary);
        }
        drawRightText(
          formatCents(computed.lineTotalCents, pdfCurrencySymbol),
          colAmountRight,
          lineY,
          9.2,
          fontRegular,
          inkPrimary,
        );
      }
      cursorY -= 12.5;
    }

    cursorY -= 6;
    drawHairline(cursorY);
    cursorY -= 4;
  }

  // --- Summary Totals Block ---
  const summaryRows: { readonly label: string; readonly value: string; readonly bold?: boolean }[] =
    [{ label: 'Subtotal', value: formatCents(totals.subtotalCents, pdfCurrencySymbol) }];

  if (totals.discountCents > 0) {
    const discSuffix =
      draft.discountType === 'percent' && draft.discountValue.trim()
        ? ` (${clean(draft.discountValue.trim())}%)`
        : '';
    summaryRows.push({
      label: `Discount${discSuffix}`,
      value: formatCents(-totals.discountCents, pdfCurrencySymbol),
    });
  }

  const taxLabel = clean(draft.taxLabel.trim()) || 'Tax';
  const showTaxRow =
    totals.taxCents > 0 ||
    (draft.taxMode === 'global' &&
      draft.globalTaxRate.trim().length > 0 &&
      draft.globalTaxRate.trim() !== '0');
  if (showTaxRow) {
    const taxSuffix =
      draft.taxMode === 'global' && draft.globalTaxRate.trim()
        ? ` (${clean(draft.globalTaxRate.trim())}%)`
        : '';
    summaryRows.push({
      label: `${taxLabel}${taxSuffix}`,
      value: formatCents(totals.taxCents, pdfCurrencySymbol),
    });
  }

  const grandTotalLabel = draft.mode === 'receipt' ? 'Amount Paid' : 'Total';
  const summaryHeight = summaryRows.length * 16 + 34;

  if (cursorY - summaryHeight < MARGIN_BOTTOM + 10) {
    startContinuationPage(false);
  }

  cursorY -= 10;
  const totalsLeftX = rightX - 210;
  for (const row of summaryRows) {
    page.drawText(row.label, {
      x: totalsLeftX,
      y: cursorY - 11,
      size: 9.2,
      font: fontRegular,
      color: inkSecondary,
    });
    drawRightText(row.value, colAmountRight, cursorY - 11, 9.2, fontRegular, inkPrimary);
    cursorY -= 16;
  }

  cursorY -= 4;
  page.drawLine({
    start: { x: totalsLeftX, y: cursorY },
    end: { x: rightX, y: cursorY },
    thickness: 1,
    color: inkPrimary,
  });
  cursorY -= 18;
  page.drawText(grandTotalLabel, {
    x: totalsLeftX,
    y: cursorY,
    size: 11,
    font: fontBold,
    color: inkPrimary,
  });
  drawRightText(
    formatCents(totals.totalCents, pdfCurrencySymbol),
    colAmountRight,
    cursorY,
    11.5,
    fontBold,
    inkPrimary,
  );
  cursorY -= 24;

  // --- Payment Details & Footer Notes ---
  const paymentText = clean(draft.paymentDetails.trim());
  const notesText = clean(draft.notes.trim());

  const drawFooterBlock = (heading: string, body: string): void => {
    const bodyLines = wrapMultilineText(body, fontRegular, 8.8, contentWidth);
    if (cursorY - 27 < MARGIN_BOTTOM) {
      startContinuationPage(false);
    }
    page.drawText(heading, {
      x: MARGIN_X,
      y: cursorY - 9,
      size: 8,
      font: fontBold,
      color: inkMuted,
    });
    cursorY -= 15;
    for (const line of bodyLines) {
      if (cursorY - 12 < MARGIN_BOTTOM) {
        startContinuationPage(false);
      }
      page.drawText(line, {
        x: MARGIN_X,
        y: cursorY - 9,
        size: 8.8,
        font: fontRegular,
        color: inkSecondary,
      });
      cursorY -= 12;
    }
    cursorY -= 10;
  };

  if (paymentText) {
    drawFooterBlock('PAYMENT DETAILS', paymentText);
  }
  if (notesText) {
    drawFooterBlock('NOTES', notesText);
  }

  // --- Page Numbers (when multi-page) ---
  const pages = pdfDoc.getPages();
  const totalPages = pages.length;
  if (totalPages > 1) {
    for (let idx = 0; idx < totalPages; idx++) {
      const p = pages[idx];
      if (!p) continue;
      const label = `Page ${idx + 1} of ${totalPages}`;
      const w = fontRegular.widthOfTextAtSize(label, 8);
      p.drawText(label, {
        x: rightX - w,
        y: 26,
        size: 8,
        font: fontRegular,
        color: inkMuted,
      });
    }
  }

  // Strip all Info/XMP metadata before saving
  pdfEngine.stripPdfMetadata(pdfDoc, PDFName);
  const bytes = await pdfDoc.save({ updateFieldAppearances: false });

  return {
    bytes,
    pageCount: totalPages,
    hadWinAnsiSubstitutions,
  };
}
