import type { InvoiceDiscountType, InvoiceTaxMode } from './invoice-math.ts';

export const INVOICE_SCHEMA_VERSION = 1 as const;
export const MAX_INVOICE_JSON_BYTES = 1024 * 1024; // 1 MB hard cap
export const MAX_INVOICE_LINE_ITEMS_SOFT = 100;
export const MAX_INVOICE_LOGO_SOFT_BYTES = 5 * 1024 * 1024;
const MAX_LINE_ITEMS_HARD = 1000;
const MAX_TEXT_FIELD_LEN = 4000;

export type InvoiceMode = 'invoice' | 'tax-invoice' | 'receipt' | 'estimate';
export type InvoicePageSize = 'a4' | 'letter';

export interface InvoicePartyFrom {
  readonly name: string;
  readonly taxId: string;
  readonly address: string;
  readonly email: string;
}

export interface InvoicePartyTo {
  readonly name: string;
  readonly address: string;
  readonly reference: string;
}

export interface InvoiceLineItem {
  readonly id: string;
  readonly description: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly taxRate: string;
}

export interface InvoiceDraft {
  readonly mode: InvoiceMode;
  readonly pageSize: InvoicePageSize;
  readonly invoiceNumber: string;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly paymentTerms: string;
  readonly currencySymbol: string;
  readonly currencyCode: string;
  readonly from: InvoicePartyFrom;
  readonly billTo: InvoicePartyTo;
  readonly lineItems: readonly InvoiceLineItem[];
  readonly taxMode: InvoiceTaxMode;
  readonly taxLabel: string;
  readonly globalTaxRate: string;
  readonly discountType: InvoiceDiscountType;
  readonly discountValue: string;
  readonly paymentDetails: string;
  readonly notes: string;
}

export interface InvoiceJsonTemplateLineV1 {
  readonly description: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly taxRate: string;
}

export interface InvoiceJsonTemplateV1 {
  readonly schemaVersion: typeof INVOICE_SCHEMA_VERSION;
  readonly mode: InvoiceMode;
  readonly pageSize: InvoicePageSize;
  readonly invoiceNumber: string;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly paymentTerms: string;
  readonly currencySymbol: string;
  readonly currencyCode: string;
  readonly from: InvoicePartyFrom;
  readonly billTo: InvoicePartyTo;
  readonly lineItems: readonly InvoiceJsonTemplateLineV1[];
  readonly taxMode: InvoiceTaxMode;
  readonly taxLabel: string;
  readonly globalTaxRate: string;
  readonly discountType: InvoiceDiscountType;
  readonly discountValue: string;
  readonly paymentDetails: string;
  readonly notes: string;
}

export type InvoiceParseErrorCode =
  | 'FILE_TOO_LARGE'
  | 'INVALID_JSON'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_SCHEMA';

export type InvoiceParseResult =
  | { readonly ok: true; readonly draft: InvoiceDraft }
  | { readonly ok: false; readonly errorCode: InvoiceParseErrorCode; readonly message: string };

export const INVOICE_MODE_LABELS: Readonly<Record<InvoiceMode, string>> = {
  invoice: 'Invoice',
  'tax-invoice': 'Tax Invoice',
  receipt: 'Receipt',
  estimate: 'Quote / Estimate',
};

export const INVOICE_CURRENCY_PRESETS: readonly {
  readonly code: string;
  readonly symbol: string;
  readonly label: string;
}[] = [
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'AUD', symbol: 'A$', label: 'AUD (A$)' },
  { code: 'CAD', symbol: 'C$', label: 'CAD (C$)' },
  { code: 'NZD', symbol: 'NZ$', label: 'NZD (NZ$)' },
  { code: 'CHF', symbol: 'CHF ', label: 'CHF' },
  { code: 'JPY', symbol: '¥', label: 'JPY (¥)' },
];

export function createInvoiceLineId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `item-${crypto.randomUUID()}`;
  }
  return `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createEmptyLineItem(): InvoiceLineItem {
  return {
    id: createInvoiceLineId(),
    description: '',
    quantity: '1',
    unitPrice: '',
    taxRate: '',
  };
}

export function formatIsoDateLocal(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const d = new Date(year, month, day + days);
  return formatIsoDateLocal(d);
}

export function createDefaultInvoiceDraft(todayIso: string = formatIsoDateLocal()): InvoiceDraft {
  return {
    mode: 'invoice',
    pageSize: 'a4',
    invoiceNumber: 'INV-001',
    issueDate: todayIso,
    dueDate: addDaysIsoDate(todayIso, 14),
    paymentTerms: 'Net 14',
    currencySymbol: '$',
    currencyCode: 'USD',
    from: {
      name: '',
      taxId: '',
      address: '',
      email: '',
    },
    billTo: {
      name: '',
      address: '',
      reference: '',
    },
    lineItems: [createEmptyLineItem()],
    taxMode: 'global',
    taxLabel: 'Tax',
    globalTaxRate: '',
    discountType: 'none',
    discountValue: '',
    paymentDetails: '',
    notes: '',
  };
}

export function serializeInvoiceTemplate(
  draft: InvoiceDraft,
  options: { readonly includeLineItems?: boolean } = {},
): string {
  const includeLineItems = options.includeLineItems ?? true;
  const payload: InvoiceJsonTemplateV1 = {
    schemaVersion: INVOICE_SCHEMA_VERSION,
    mode: draft.mode,
    pageSize: draft.pageSize,
    invoiceNumber: draft.invoiceNumber,
    issueDate: draft.issueDate,
    dueDate: draft.dueDate,
    paymentTerms: draft.paymentTerms,
    currencySymbol: draft.currencySymbol,
    currencyCode: draft.currencyCode,
    from: {
      name: draft.from.name,
      taxId: draft.from.taxId,
      address: draft.from.address,
      email: draft.from.email,
    },
    billTo: {
      name: draft.billTo.name,
      address: draft.billTo.address,
      reference: draft.billTo.reference,
    },
    lineItems: includeLineItems
      ? draft.lineItems.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          taxRate: item.taxRate,
        }))
      : [],
    taxMode: draft.taxMode,
    taxLabel: draft.taxLabel,
    globalTaxRate: draft.globalTaxRate,
    discountType: draft.discountType,
    discountValue: draft.discountValue,
    paymentDetails: draft.paymentDetails,
    notes: draft.notes,
  };

  return `${JSON.stringify(payload, null, 2)}\n`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(
  obj: Record<string, unknown>,
  key: string,
  fallback: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false } {
  const raw = obj[key];
  if (raw === undefined) {
    return { ok: true, value: fallback };
  }
  if (typeof raw !== 'string' || raw.length > MAX_TEXT_FIELD_LEN) {
    return { ok: false };
  }
  return { ok: true, value: raw };
}

function isInvoiceMode(value: unknown): value is InvoiceMode {
  return (
    value === 'invoice' || value === 'tax-invoice' || value === 'receipt' || value === 'estimate'
  );
}

function isInvoicePageSize(value: unknown): value is InvoicePageSize {
  return value === 'a4' || value === 'letter';
}

function isTaxMode(value: unknown): value is InvoiceTaxMode {
  return value === 'global' || value === 'per-line';
}

function isDiscountType(value: unknown): value is InvoiceDiscountType {
  return value === 'none' || value === 'percent' || value === 'fixed';
}

/**
 * Strictly validates an imported `.invoice.json` payload against permanent `schemaVersion: 1`,
 * enforcing the 1 MB hard cap while tolerating unknown extra fields for forward compatibility.
 */
export function parseInvoiceTemplateJson(
  rawText: string,
  options: { readonly byteLength?: number } = {},
): InvoiceParseResult {
  const byteLength = options.byteLength ?? new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_INVOICE_JSON_BYTES) {
    return {
      ok: false,
      errorCode: 'FILE_TOO_LARGE',
      message: 'Template file exceeds the 1 MB limit.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      errorCode: 'INVALID_JSON',
      message: 'Could not parse .invoice.json — file is not valid JSON.',
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      message: 'Template must be a JSON object.',
    };
  }

  const version = parsed.schemaVersion;
  if (version !== INVOICE_SCHEMA_VERSION) {
    return {
      ok: false,
      errorCode: 'UNSUPPORTED_VERSION',
      message:
        typeof version === 'number'
          ? `Unsupported template schemaVersion (${version}). Expected schemaVersion: 1.`
          : 'Missing or invalid schemaVersion. Expected schemaVersion: 1.',
    };
  }

  const modeRaw = parsed.mode ?? 'invoice';
  if (!isInvoiceMode(modeRaw)) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Invalid invoice document mode.' };
  }

  const pageSizeRaw = parsed.pageSize ?? 'a4';
  if (!isInvoicePageSize(pageSizeRaw)) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      message: 'Invalid page size (expected a4 or letter).',
    };
  }

  const taxModeRaw = parsed.taxMode ?? 'global';
  if (!isTaxMode(taxModeRaw)) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Invalid tax mode.' };
  }

  const discountTypeRaw = parsed.discountType ?? 'none';
  if (!isDiscountType(discountTypeRaw)) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Invalid discount type.' };
  }

  const fromRaw = parsed.from ?? {};
  const billToRaw = parsed.billTo ?? {};
  if (!isPlainRecord(fromRaw) || !isPlainRecord(billToRaw)) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      message: 'Invalid sender or recipient block.',
    };
  }

  const lineItemsRaw = parsed.lineItems ?? [];
  if (!Array.isArray(lineItemsRaw) || lineItemsRaw.length > MAX_LINE_ITEMS_HARD) {
    return { ok: false, errorCode: 'INVALID_SCHEMA', message: 'Invalid line items list.' };
  }

  const invoiceNumber = readOptionalString(parsed, 'invoiceNumber', '');
  const issueDate = readOptionalString(parsed, 'issueDate', '');
  const dueDate = readOptionalString(parsed, 'dueDate', '');
  const paymentTerms = readOptionalString(parsed, 'paymentTerms', '');
  const currencySymbol = readOptionalString(parsed, 'currencySymbol', '$');
  const currencyCode = readOptionalString(parsed, 'currencyCode', 'USD');
  const taxLabel = readOptionalString(parsed, 'taxLabel', 'Tax');
  const globalTaxRate = readOptionalString(parsed, 'globalTaxRate', '');
  const discountValue = readOptionalString(parsed, 'discountValue', '');
  const paymentDetails = readOptionalString(parsed, 'paymentDetails', '');
  const notes = readOptionalString(parsed, 'notes', '');

  const fromName = readOptionalString(fromRaw, 'name', '');
  const fromTaxId = readOptionalString(fromRaw, 'taxId', '');
  const fromAddress = readOptionalString(fromRaw, 'address', '');
  const fromEmail = readOptionalString(fromRaw, 'email', '');

  const toName = readOptionalString(billToRaw, 'name', '');
  const toAddress = readOptionalString(billToRaw, 'address', '');
  const toReference = readOptionalString(billToRaw, 'reference', '');

  if (
    !invoiceNumber.ok ||
    !issueDate.ok ||
    !dueDate.ok ||
    !paymentTerms.ok ||
    !currencySymbol.ok ||
    !currencyCode.ok ||
    !taxLabel.ok ||
    !globalTaxRate.ok ||
    !discountValue.ok ||
    !paymentDetails.ok ||
    !notes.ok ||
    !fromName.ok ||
    !fromTaxId.ok ||
    !fromAddress.ok ||
    !fromEmail.ok ||
    !toName.ok ||
    !toAddress.ok ||
    !toReference.ok
  ) {
    return {
      ok: false,
      errorCode: 'INVALID_SCHEMA',
      message: 'One or more template text fields have an invalid type or length.',
    };
  }

  const lineItems: InvoiceLineItem[] = [];
  for (const rawItem of lineItemsRaw) {
    if (!isPlainRecord(rawItem)) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        message: 'Each line item must be a JSON object.',
      };
    }
    const description = readOptionalString(rawItem, 'description', '');
    const quantity = readOptionalString(rawItem, 'quantity', '1');
    const unitPrice = readOptionalString(rawItem, 'unitPrice', '');
    const taxRate = readOptionalString(rawItem, 'taxRate', '');
    if (!description.ok || !quantity.ok || !unitPrice.ok || !taxRate.ok) {
      return {
        ok: false,
        errorCode: 'INVALID_SCHEMA',
        message: 'One or more line item fields have an invalid type.',
      };
    }
    lineItems.push({
      id: createInvoiceLineId(),
      description: description.value,
      quantity: quantity.value,
      unitPrice: unitPrice.value,
      taxRate: taxRate.value,
    });
  }

  return {
    ok: true,
    draft: {
      mode: modeRaw,
      pageSize: pageSizeRaw,
      invoiceNumber: invoiceNumber.value,
      issueDate: issueDate.value,
      dueDate: dueDate.value,
      paymentTerms: paymentTerms.value,
      currencySymbol: currencySymbol.value || '$',
      currencyCode: currencyCode.value,
      from: {
        name: fromName.value,
        taxId: fromTaxId.value,
        address: fromAddress.value,
        email: fromEmail.value,
      },
      billTo: {
        name: toName.value,
        address: toAddress.value,
        reference: toReference.value,
      },
      lineItems,
      taxMode: taxModeRaw,
      taxLabel: taxLabel.value || 'Tax',
      globalTaxRate: globalTaxRate.value,
      discountType: discountTypeRaw,
      discountValue: discountValue.value,
      paymentDetails: paymentDetails.value,
      notes: notes.value,
    },
  };
}

export function buildInvoiceFilename(draft: InvoiceDraft, ext: 'pdf' | 'invoice.json'): string {
  const prefix = draft.mode;
  const cleanedNum = draft.invoiceNumber
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const stem = cleanedNum ? `${prefix}-${cleanedNum}` : prefix;
  return `${stem}.${ext}`;
}

// Mirrors PDF WinAnsiEncoding (Windows-1252 printable range + newline) so the UI can warn
// instantaneously without eagerly importing `@suite/engine-pdf`.
const WINANSI_EXTRA = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

function isWinAnsiCodePoint(cp: number): boolean {
  if (cp === 0x0a || cp === 0x0d || cp === 0x09) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA.has(cp);
}

/**
 * Returns distinct characters in an invoice draft that cannot be directly encoded in standard
 * PDF-14 WinAnsi fonts and will be deterministically normalized on PDF export.
 */
export function findUnsupportedInvoiceWinAnsiChars(draft: InvoiceDraft): string[] {
  const chunks: string[] = [
    draft.invoiceNumber,
    draft.issueDate,
    draft.dueDate,
    draft.paymentTerms,
    draft.currencySymbol,
    draft.currencyCode,
    draft.from.name,
    draft.from.taxId,
    draft.from.address,
    draft.from.email,
    draft.billTo.name,
    draft.billTo.address,
    draft.billTo.reference,
    draft.taxLabel,
    draft.paymentDetails,
    draft.notes,
    ...draft.lineItems.map((item) => item.description),
  ];

  const seen = new Set<string>();
  const unsupported: string[] = [];
  for (const text of chunks) {
    if (!text) continue;
    for (const ch of text.normalize('NFC')) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined && !isWinAnsiCodePoint(cp) && !seen.has(ch)) {
        seen.add(ch);
        unsupported.push(ch);
      }
    }
  }
  return unsupported;
}
