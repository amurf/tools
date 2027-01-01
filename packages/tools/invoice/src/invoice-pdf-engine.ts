import { findUnsupportedWinAnsiChars, normalizeWinAnsiText } from '@tools/core';
import type { ProcessedLogoAsset } from './invoice-logo.ts';
import { calculateInvoiceTotals, formatCents } from './invoice-math.ts';
import {
  INVOICE_MODE_LABELS,
  INVOICE_MODE_META,
  type InvoiceDraft,
  type InvoicePageSize,
} from './invoice-schema.ts';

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

const PAGE_DIMS: Readonly<Record<InvoicePageSize, readonly [number, number]>> = {
  a4: [595.28, 841.89],
  letter: [612, 792],
};
const MX = 48;
const MTOP = 48;
const MBOT = 54;

function wrapSingleLine(text: string, font: FontLike, size: number, maxW: number): string[] {
  const trimmed = text.trimEnd();
  if (!trimmed || font.widthOfTextAtSize(trimmed, size) <= maxW) return [trimmed];
  const lines: string[] = [];
  let cur = '';
  for (const word of trimmed.split(/\s+/)) {
    const cand = cur ? `${cur} ${word}` : word;
    if (font.widthOfTextAtSize(cand, size) <= maxW) {
      cur = cand;
      continue;
    }
    if (cur) {
      lines.push(cur);
      cur = '';
    }
    if (font.widthOfTextAtSize(word, size) <= maxW) {
      cur = word;
      continue;
    }
    let chunk = '';
    for (const ch of word) {
      const next = chunk + ch;
      if (chunk && font.widthOfTextAtSize(next, size) > maxW) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    cur = chunk;
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [''];
}

const wrapMulti = (text: string, font: FontLike, size: number, maxW: number): string[] =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .flatMap((p) => wrapSingleLine(p, font, size, maxW));

/** Generates an unwatermarked, selectable-text vector PDF via lazy `@tools/engine-pdf`. */
export async function generateInvoicePdf(
  draft: InvoiceDraft,
  options: GenerateInvoicePdfOptions = {},
): Promise<GeneratedInvoicePdf> {
  const pdfEngine = await import('@tools/engine-pdf');
  const { PDFDocument, PDFName, StandardFonts, rgb } = await pdfEngine.loadPdfLib();

  let hadWinAnsiSubstitutions = false;
  const clean = (raw: string): string => {
    if (!raw) return '';
    if (findUnsupportedWinAnsiChars(raw).length > 0) hadWinAnsiSubstitutions = true;
    return normalizeWinAnsiText(raw);
  };

  const symBad = findUnsupportedWinAnsiChars(draft.currencySymbol.trim() || '$').length > 0;
  if (symBad) hadWinAnsiSubstitutions = true;
  const safeCode = clean(draft.currencyCode.trim());
  const curSym = symBad
    ? safeCode
      ? `${safeCode} `
      : ''
    : normalizeWinAnsiText(draft.currencySymbol || '$');

  const totals = calculateInvoiceTotals(draft);
  const pdfDoc = await PDFDocument.create();
  const fontR = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontB = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const logoImg = options.logo ? await pdfDoc.embedPng(options.logo.bytes) : null;

  const [pageW, pageH] = PAGE_DIMS[draft.pageSize];
  const contentW = pageW - MX * 2;
  const rightX = pageW - MX;

  const cInk = rgb(0.08, 0.08, 0.09);
  const cSec = rgb(0.32, 0.34, 0.37);
  const cMuted = rgb(0.48, 0.5, 0.54);
  const cLine = rgb(0.86, 0.87, 0.89);

  const modeTitle = INVOICE_MODE_LABELS[draft.mode].toUpperCase();
  const safeNum = clean(draft.invoiceNumber.trim());

  let page = pdfDoc.addPage([pageW, pageH]);
  let cursorY = pageH - MTOP;

  const txt = (t: string, x: number, y: number, sz = 9.2, bold = false, c = cInk) => {
    if (t) page.drawText(t, { x, y, size: sz, font: bold ? fontB : fontR, color: c });
  };
  const rTxt = (t: string, xr: number, y: number, sz = 9.2, bold = false, c = cInk) => {
    if (t) txt(t, xr - (bold ? fontB : fontR).widthOfTextAtSize(t, sz), y, sz, bold, c);
  };
  const rule = (y: number, x1 = MX, x2 = rightX, thickness = 0.6, color = cLine) =>
    page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });

  const drawParty = (
    y0: number,
    maxW: number,
    rows: readonly (readonly [string, number, boolean, typeof cInk, number, number, boolean])[],
  ): number => {
    let y = y0;
    for (const [text, sz, bold, c, dy, step, wrap] of rows) {
      if (!text) continue;
      for (const line of wrap ? wrapMulti(text, bold ? fontB : fontR, sz, maxW) : [text]) {
        txt(line, MX, y - dy, sz, bold, c);
        y -= step;
      }
    }
    return y;
  };

  const perLine = draft.taxMode === 'per-line';
  const colAmtR = rightX - 6;
  const colTaxR = perLine ? colAmtR - 84 : colAmtR;
  const colPriceR = perLine ? colTaxR - 48 : colAmtR - 88;
  const colQtyR = colPriceR - 78;
  const colDescX = MX + 6;
  const colDescW = Math.max(120, colQtyR - 46 - colDescX);

  const drawTableHeader = () => {
    page.drawRectangle({
      x: MX,
      y: cursorY - 22,
      width: contentW,
      height: 22,
      color: rgb(0.96, 0.96, 0.97),
      borderColor: cLine,
      borderWidth: 0.5,
    });
    const ty = cursorY - 14.5;
    txt('Description', colDescX, ty, 8.5, true, cSec);
    rTxt('Qty', colQtyR, ty, 8.5, true, cSec);
    rTxt('Unit Price', colPriceR, ty, 8.5, true, cSec);
    if (perLine) rTxt('Tax %', colTaxR, ty, 8.5, true, cSec);
    rTxt('Amount', colAmtR, ty, 8.5, true, cSec);
    cursorY -= 28;
  };

  const nextPage = (repeatHeader: boolean) => {
    page = pdfDoc.addPage([pageW, pageH]);
    cursorY = pageH - MTOP;
    txt(safeNum ? `${modeTitle} · ${safeNum}` : modeTitle, MX, cursorY - 10, 9, true, cSec);
    cursorY -= 20;
    rule(cursorY);
    cursorY -= 14;
    if (repeatHeader) drawTableHeader();
  };

  // Page 1 Header: Left (Logo + From)
  let leftY = cursorY;
  if (logoImg) {
    const s = Math.min(1, 120 / logoImg.width, 44 / logoImg.height);
    const h = logoImg.height * s;
    page.drawImage(logoImg, { x: MX, y: leftY - h, width: logoImg.width * s, height: h });
    leftY -= h + 10;
  }
  leftY = drawParty(leftY, contentW * 0.54, [
    [clean(draft.from.name.trim()), 12, true, cInk, 12, 15, true],
    [clean(draft.from.taxId.trim()), 8.5, false, cMuted, 10, 12.5, false],
    [clean(draft.from.address.trim()), 9, false, cSec, 10, 12.5, true],
    [clean(draft.from.email.trim()), 8.5, false, cMuted, 10, 12.5, false],
  ]);

  // Right (Title + PAID badge + Metadata)
  let rightY = cursorY;
  rTxt(modeTitle, rightX, rightY - 18, 20, true, cInk);
  rightY -= 26;
  if (draft.mode === 'receipt') {
    const bw = fontB.widthOfTextAtSize('PAID', 8.5) + 14;
    page.drawRectangle({
      x: rightX - bw,
      y: rightY - 16,
      width: bw,
      height: 16,
      color: rgb(0.1, 0.1, 0.11),
    });
    txt('PAID', rightX - bw + 7, rightY - 11.5, 8.5, true, rgb(1, 1, 1));
    rightY -= 24;
  }

  const modeMeta = INVOICE_MODE_META[draft.mode];
  const dueTitle = modeMeta.dueDateLabel === 'Valid until' ? 'Valid Until' : 'Due Date';
  const metaRows = (
    [
      [modeMeta.numberLabel, safeNum],
      ['Issue Date', clean(draft.issueDate.trim())],
      ...(modeMeta.hasDueDateAndTerms
        ? ([
            [dueTitle, clean(draft.dueDate.trim())],
            ['Terms', clean(draft.paymentTerms.trim())],
          ] as const)
        : []),
      ['Currency', safeCode],
    ] as const
  ).filter(([, v]) => v.length > 0);
  const maxLblW = metaRows.reduce(
    (m, [l]) => Math.max(m, fontR.widthOfTextAtSize(`${l}:`, 8.5)),
    0,
  );
  const wrappedMeta = metaRows.map(([label, val]) => ({
    label,
    lines: wrapSingleLine(val, fontB, 9, Math.max(80, contentW * 0.44 - maxLblW - 12)),
  }));
  const maxValW = wrappedMeta.reduce(
    (m, r) => Math.max(m, ...r.lines.map((l) => fontB.widthOfTextAtSize(l, 9))),
    0,
  );
  const lblRX = rightX - Math.max(96, Math.ceil(maxValW) + 10);
  for (const r of wrappedMeta) {
    rTxt(`${r.label}:`, lblRX, rightY - 10, 8.5, false, cMuted);
    for (const l of r.lines) {
      rTxt(l, rightX, rightY - 10, 9, true, cInk);
      rightY -= 13.5;
    }
  }

  cursorY = Math.min(leftY, rightY) - 14;
  rule(cursorY);
  cursorY -= 16;

  // Bill To
  const toName = clean(draft.billTo.name.trim());
  const toAddr = clean(draft.billTo.address.trim());
  const toRef = clean(draft.billTo.reference.trim());
  if (toName || toAddr || toRef) {
    cursorY =
      drawParty(cursorY, contentW * 0.65, [
        ['BILL TO', 8, true, cMuted, 9, 14, false],
        [toName, 10.5, true, cInk, 11, 14, true],
        [toAddr, 9, false, cSec, 10, 12.5, true],
        [toRef ? `Reference / PO: ${toRef}` : '', 8.5, false, cMuted, 10, 13, false],
      ]) - 12;
  }

  // Line Items
  drawTableHeader();
  const maxAtomicH = pageH - MTOP - MBOT - 80;
  for (let i = 0; i < draft.lineItems.length; i++) {
    const item = draft.lineItems[i];
    const comp = totals.lines[i];
    if (!item || !comp) continue;
    const descLines = wrapMulti(
      clean(item.description.trim()) || 'Line item',
      fontR,
      9.2,
      colDescW,
    );
    const rowH = Math.max(18, descLines.length * 12.5 + 8);
    if (cursorY - (rowH <= maxAtomicH ? rowH : 22) < MBOT + 12) nextPage(true);

    const qty = clean(item.quantity.trim()) || '0';
    descLines.forEach((line, li) => {
      if (li && cursorY - 12.5 < MBOT + 12) nextPage(true);
      const y = cursorY - 11.5;
      txt(line, colDescX, y);
      if (!li) {
        rTxt(qty, colQtyR, y, 9.2, false, cSec);
        rTxt(formatCents(comp.unitPriceCents, curSym), colPriceR, y, 9.2, false, cSec);
        if (perLine) rTxt(`${clean(item.taxRate.trim()) || '0'}%`, colTaxR, y, 9.2, false, cSec);
        rTxt(formatCents(comp.lineTotalCents, curSym), colAmtR, y);
      }
      cursorY -= 12.5;
    });
    cursorY -= 6;
    rule(cursorY);
    cursorY -= 4;
  }

  // Totals
  const summaryRows: [string, string][] = [['Subtotal', formatCents(totals.subtotalCents, curSym)]];
  if (totals.discountCents > 0) {
    const sfx =
      draft.discountType === 'percent' && draft.discountValue.trim()
        ? ` (${clean(draft.discountValue.trim())}%)`
        : '';
    summaryRows.push([`Discount${sfx}`, formatCents(-totals.discountCents, curSym)]);
  }
  const showTax =
    totals.taxCents > 0 ||
    (draft.taxMode === 'global' &&
      draft.globalTaxRate.trim() !== '' &&
      draft.globalTaxRate.trim() !== '0');
  if (showTax) {
    const sfx =
      draft.taxMode === 'global' && draft.globalTaxRate.trim()
        ? ` (${clean(draft.globalTaxRate.trim())}%)`
        : '';
    summaryRows.push([
      `${clean(draft.taxLabel.trim()) || 'Tax'}${sfx}`,
      formatCents(totals.taxCents, curSym),
    ]);
  }

  if (cursorY - (summaryRows.length * 16 + 34) < MBOT + 10) nextPage(false);
  cursorY -= 10;
  const totX = rightX - 210;
  for (const [label, value] of summaryRows) {
    txt(label, totX, cursorY - 11, 9.2, false, cSec);
    rTxt(value, colAmtR, cursorY - 11);
    cursorY -= 16;
  }
  cursorY -= 4;
  rule(cursorY, totX, rightX, 1, cInk);
  cursorY -= 18;
  txt(draft.mode === 'receipt' ? 'Amount Paid' : 'Total', totX, cursorY, 11, true);
  rTxt(formatCents(totals.totalCents, curSym), colAmtR, cursorY, 11.5, true);
  cursorY -= 24;

  // Footer blocks
  for (const [heading, raw] of [
    ['PAYMENT DETAILS', draft.paymentDetails],
    ['NOTES', draft.notes],
  ] as const) {
    const body = clean(raw.trim());
    if (!body) continue;
    const lines = wrapMulti(body, fontR, 8.8, contentW);
    if (cursorY - 27 < MBOT) nextPage(false);
    txt(heading, MX, cursorY - 9, 8, true, cMuted);
    cursorY -= 15;
    for (const l of lines) {
      if (cursorY - 12 < MBOT) nextPage(false);
      txt(l, MX, cursorY - 9, 8.8, false, cSec);
      cursorY -= 12;
    }
    cursorY -= 10;
  }

  // Page Numbers
  const pages = pdfDoc.getPages();
  if (pages.length > 1) {
    pages.forEach((p, idx) => {
      const lbl = `Page ${idx + 1} of ${pages.length}`;
      p.drawText(lbl, {
        x: rightX - fontR.widthOfTextAtSize(lbl, 8),
        y: 26,
        size: 8,
        font: fontR,
        color: cMuted,
      });
    });
  }

  pdfEngine.stripPdfMetadata(pdfDoc, PDFName);
  return {
    bytes: await pdfDoc.save({ updateFieldAppearances: false }),
    pageCount: pages.length,
    hadWinAnsiSubstitutions,
  };
}
