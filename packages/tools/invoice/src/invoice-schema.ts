import { formatTodayIso, isRecord, nextLocalId } from '@tools/core';
import type { InvoiceDiscountType, InvoiceTaxMode } from './invoice-math.ts';

export const INVOICE_SCHEMA_VERSION = 1 as const;
export const MAX_INVOICE_JSON_BYTES = 1024 * 1024;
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
export interface InvoiceJsonTemplateV1 extends Omit<InvoiceDraft, 'lineItems'> {
  readonly schemaVersion: typeof INVOICE_SCHEMA_VERSION;
  readonly lineItems: readonly InvoiceJsonTemplateLineV1[];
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

export interface InvoiceModeMeta {
  readonly numberLabel: string;
  readonly dueDateLabel: string;
  readonly hasDueDateAndTerms: boolean;
}

export const INVOICE_MODE_META: Readonly<Record<InvoiceMode, InvoiceModeMeta>> = {
  invoice: { numberLabel: 'Invoice #', dueDateLabel: 'Due date', hasDueDateAndTerms: true },
  'tax-invoice': { numberLabel: 'Invoice #', dueDateLabel: 'Due date', hasDueDateAndTerms: true },
  receipt: { numberLabel: 'Receipt #', dueDateLabel: 'Due date', hasDueDateAndTerms: false },
  estimate: { numberLabel: 'Estimate #', dueDateLabel: 'Valid until', hasDueDateAndTerms: true },
};

export interface InvoiceCurrencyPreset {
  readonly code: string;
  readonly symbol: string;
  readonly label: string;
  readonly taxIdLabel: string;
  readonly taxIdPlaceholder: string;
}

const DEFAULT_TAX_ID_FIELD = {
  label: 'Tax ID',
  placeholder: 'Tax registration number',
} as const;

export const INVOICE_CURRENCY_PRESETS: readonly InvoiceCurrencyPreset[] = [
  {
    code: 'USD',
    symbol: '$',
    label: 'USD ($)',
    taxIdLabel: 'EIN / Tax ID',
    taxIdPlaceholder: '12-3456789',
  },
  {
    code: 'EUR',
    symbol: '€',
    label: 'EUR (€)',
    taxIdLabel: 'VAT number',
    taxIdPlaceholder: 'DE123456789',
  },
  {
    code: 'GBP',
    symbol: '£',
    label: 'GBP (£)',
    taxIdLabel: 'VAT number',
    taxIdPlaceholder: 'GB123456789',
  },
  {
    code: 'AUD',
    symbol: 'A$',
    label: 'AUD (A$)',
    taxIdLabel: 'ABN',
    taxIdPlaceholder: 'ABN 12 345 678 901',
  },
  {
    code: 'CAD',
    symbol: 'C$',
    label: 'CAD (C$)',
    taxIdLabel: 'BN / GST #',
    taxIdPlaceholder: '12345 6789 RT0001',
  },
  {
    code: 'NZD',
    symbol: 'NZ$',
    label: 'NZD (NZ$)',
    taxIdLabel: 'GST / NZBN',
    taxIdPlaceholder: 'NZBN 9429000000000',
  },
  {
    code: 'CHF',
    symbol: 'CHF ',
    label: 'CHF',
    taxIdLabel: 'UID / VAT',
    taxIdPlaceholder: 'CHE-123.456.789',
  },
  {
    code: 'JPY',
    symbol: '¥',
    label: 'JPY (¥)',
    taxIdLabel: DEFAULT_TAX_ID_FIELD.label,
    taxIdPlaceholder: DEFAULT_TAX_ID_FIELD.placeholder,
  },
];

export function getInvoiceTaxIdField(currencyCode: string): {
  readonly label: string;
  readonly placeholder: string;
} {
  const code = currencyCode.trim().toUpperCase();
  const preset = INVOICE_CURRENCY_PRESETS.find((p) => p.code === code);
  return preset
    ? { label: preset.taxIdLabel, placeholder: preset.taxIdPlaceholder }
    : DEFAULT_TAX_ID_FIELD;
}

export const createInvoiceLineId = (): string => nextLocalId('item');

export const createEmptyLineItem = (): InvoiceLineItem => ({
  id: createInvoiceLineId(),
  description: '',
  quantity: '1',
  unitPrice: '',
  taxRate: '',
});

export function formatIsoDateLocal(date?: Date): string {
  if (!date) return formatTodayIso();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function addDaysIsoDate(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return m ? formatIsoDateLocal(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days)) : '';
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
    from: { name: '', taxId: '', address: '', email: '' },
    billTo: { name: '', address: '', reference: '' },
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
  const payload: InvoiceJsonTemplateV1 = {
    schemaVersion: INVOICE_SCHEMA_VERSION,
    ...draft,
    from: { ...draft.from },
    billTo: { ...draft.billTo },
    lineItems:
      (options.includeLineItems ?? true)
        ? draft.lineItems.map(({ description, quantity, unitPrice, taxRate }) => ({
            description,
            quantity,
            unitPrice,
            taxRate,
          }))
        : [],
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

const VALID_MODES: readonly InvoiceMode[] = ['invoice', 'tax-invoice', 'receipt', 'estimate'];
const VALID_PAGE_SIZES: readonly InvoicePageSize[] = ['a4', 'letter'];
const VALID_TAX_MODES: readonly InvoiceTaxMode[] = ['global', 'per-line'];
const VALID_DISCOUNTS: readonly InvoiceDiscountType[] = ['none', 'percent', 'fixed'];

const matchEnum = <T extends string>(raw: unknown, allowed: readonly T[]): T | null =>
  allowed.find((v) => v === raw) ?? null;

const fail = (errorCode: InvoiceParseErrorCode, message: string): InvoiceParseResult => ({
  ok: false,
  errorCode,
  message,
});

function readStr(obj: Record<string, unknown>, key: string, fallback = ''): string {
  const raw = obj[key];
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || raw.length > MAX_TEXT_FIELD_LEN) throw new RangeError(key);
  return raw;
}

/** Validates an imported `.invoice.json` payload against permanent `schemaVersion: 1`. */
export function parseInvoiceTemplateJson(
  rawText: string,
  options: { readonly byteLength?: number } = {},
): InvoiceParseResult {
  if (
    (options.byteLength ?? new TextEncoder().encode(rawText).byteLength) > MAX_INVOICE_JSON_BYTES
  ) {
    return fail('FILE_TOO_LARGE', 'Template file exceeds the 1 MB limit.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return fail('INVALID_JSON', 'Could not parse .invoice.json — file is not valid JSON.');
  }
  if (!isRecord(parsed)) return fail('INVALID_SCHEMA', 'Template must be a JSON object.');
  if (parsed.schemaVersion !== INVOICE_SCHEMA_VERSION) {
    return fail(
      'UNSUPPORTED_VERSION',
      typeof parsed.schemaVersion === 'number'
        ? `Unsupported template schemaVersion (${parsed.schemaVersion}). Expected schemaVersion: 1.`
        : 'Missing or invalid schemaVersion. Expected schemaVersion: 1.',
    );
  }

  const mode = matchEnum(parsed.mode ?? 'invoice', VALID_MODES);
  if (!mode) return fail('INVALID_SCHEMA', 'Invalid invoice document mode.');
  const pageSize = matchEnum(parsed.pageSize ?? 'a4', VALID_PAGE_SIZES);
  if (!pageSize) return fail('INVALID_SCHEMA', 'Invalid page size (expected a4 or letter).');
  const taxMode = matchEnum(parsed.taxMode ?? 'global', VALID_TAX_MODES);
  if (!taxMode) return fail('INVALID_SCHEMA', 'Invalid tax mode.');
  const discountType = matchEnum(parsed.discountType ?? 'none', VALID_DISCOUNTS);
  if (!discountType) return fail('INVALID_SCHEMA', 'Invalid discount type.');

  const fromRaw = parsed.from ?? {};
  const billToRaw = parsed.billTo ?? {};
  if (!isRecord(fromRaw) || !isRecord(billToRaw)) {
    return fail('INVALID_SCHEMA', 'Invalid sender or recipient block.');
  }
  const lineItemsRaw = parsed.lineItems ?? [];
  if (!Array.isArray(lineItemsRaw) || lineItemsRaw.length > MAX_LINE_ITEMS_HARD) {
    return fail('INVALID_SCHEMA', 'Invalid line items list.');
  }

  let draftBase: Omit<InvoiceDraft, 'lineItems'>;
  try {
    draftBase = {
      mode,
      pageSize,
      invoiceNumber: readStr(parsed, 'invoiceNumber'),
      issueDate: readStr(parsed, 'issueDate'),
      dueDate: readStr(parsed, 'dueDate'),
      paymentTerms: readStr(parsed, 'paymentTerms'),
      currencySymbol: readStr(parsed, 'currencySymbol', '$') || '$',
      currencyCode: readStr(parsed, 'currencyCode', 'USD'),
      from: {
        name: readStr(fromRaw, 'name'),
        taxId: readStr(fromRaw, 'taxId'),
        address: readStr(fromRaw, 'address'),
        email: readStr(fromRaw, 'email'),
      },
      billTo: {
        name: readStr(billToRaw, 'name'),
        address: readStr(billToRaw, 'address'),
        reference: readStr(billToRaw, 'reference'),
      },
      taxMode,
      taxLabel: readStr(parsed, 'taxLabel', 'Tax') || 'Tax',
      globalTaxRate: readStr(parsed, 'globalTaxRate'),
      discountType,
      discountValue: readStr(parsed, 'discountValue'),
      paymentDetails: readStr(parsed, 'paymentDetails'),
      notes: readStr(parsed, 'notes'),
    };
  } catch {
    return fail(
      'INVALID_SCHEMA',
      'One or more template text fields have an invalid type or length.',
    );
  }

  const lineItems: InvoiceLineItem[] = [];
  for (const rawItem of lineItemsRaw) {
    if (!isRecord(rawItem)) return fail('INVALID_SCHEMA', 'Each line item must be a JSON object.');
    try {
      lineItems.push({
        id: createInvoiceLineId(),
        description: readStr(rawItem, 'description'),
        quantity: readStr(rawItem, 'quantity', '1'),
        unitPrice: readStr(rawItem, 'unitPrice'),
        taxRate: readStr(rawItem, 'taxRate'),
      });
    } catch {
      return fail('INVALID_SCHEMA', 'One or more line item fields have an invalid type.');
    }
  }
  return { ok: true, draft: { ...draftBase, lineItems } };
}

export function buildInvoiceFilename(draft: InvoiceDraft, ext: 'pdf' | 'invoice.json'): string {
  const num = draft.invoiceNumber
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${num ? `${draft.mode}-${num}` : draft.mode}.${ext}`;
}

const WINANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

const isWinAnsi = (cp: number): boolean =>
  cp === 0x0a ||
  cp === 0x0d ||
  cp === 0x09 ||
  (cp >= 0x20 && cp <= 0x7e) ||
  (cp >= 0xa0 && cp <= 0xff) ||
  WINANSI_EXTRA.has(cp);

export function findUnsupportedInvoiceWinAnsiChars(draft: InvoiceDraft): string[] {
  const modeMeta = INVOICE_MODE_META[draft.mode];
  const chunks = [
    draft.invoiceNumber,
    draft.issueDate,
    ...(modeMeta.hasDueDateAndTerms ? [draft.dueDate, draft.paymentTerms] : []),
    draft.currencySymbol,
    draft.currencyCode,
    draft.taxLabel,
    draft.paymentDetails,
    draft.notes,
    draft.from.name,
    draft.from.taxId,
    draft.from.address,
    draft.from.email,
    draft.billTo.name,
    draft.billTo.address,
    draft.billTo.reference,
    ...draft.lineItems.map((i) => i.description),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const text of chunks) {
    if (!text) continue;
    for (const ch of text.normalize('NFC')) {
      const cp = ch.codePointAt(0);
      if (cp !== undefined && !isWinAnsi(cp) && !seen.has(ch)) {
        seen.add(ch);
        out.push(ch);
      }
    }
  }
  return out;
}
