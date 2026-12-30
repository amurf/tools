import { TOOLS_REPO_URL, TOOLS, TOOLS_VERSION, type ToolId } from './tools.ts';

export type DiagnosticsToolId = ToolId | 'shell' | 'about';

export type FileSizeBucket =
  | 'none'
  | '< 1 MB'
  | '1-10 MB'
  | '10-25 MB'
  | '25-50 MB'
  | '50-100 MB'
  | '100-200 MB'
  | '> 200 MB';

export interface DiagnosticsReport {
  readonly toolsVersion: string;
  readonly toolId: DiagnosticsToolId;
  readonly errorCode: string;
  readonly message: string;
  readonly browser: string;
  readonly os: string;
  readonly viewport: string;
  readonly isOffline: boolean;
  readonly isPWA: boolean;
  readonly fileMime: string;
  readonly fileSizeBucket: FileSizeBucket;
}

export interface DiagnosticsInput {
  readonly toolsVersion?: string;
  readonly toolId?: DiagnosticsToolId;
  readonly errorCode?: string;
  readonly browser?: string;
  readonly os?: string;
  readonly viewport?: string;
  readonly isOffline?: boolean;
  readonly isPWA?: boolean;
  readonly fileMime?: string;
  readonly fileSizeBytes?: number;
  readonly fileSizeBucket?: FileSizeBucket;
}

export const DIAGNOSTIC_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  ABORTED: 'The local operation was cancelled.',
  BG_SEGMENT_FAILED: 'Local background removal failed to complete.',
  CANCELLED: 'The local operation was cancelled.',
  CANVAS_LIMIT_EXCEEDED: 'This image exceeds browser canvas size limits.',
  CAPTURE_FAILED: 'Could not capture frames from this video locally.',
  COMPRESS_FAILED: 'Local image compression failed to complete.',
  CRYPTO_FAILED: 'Local encryption or decryption failed to complete.',
  CRYPTO_FILE_LOCK_FAILED: 'Could not encrypt the file locally.',
  CRYPTO_FILE_UNLOCK_FAILED: 'Could not decrypt the file locally.',
  CRYPTO_LOCK_FAILED: 'Could not encrypt the message locally.',
  CRYPTO_UNLOCK_FAILED: 'Could not decrypt the message locally.',
  DECODE_FAILED: 'Could not decode this image locally.',
  EDIT_FAILED: 'Local image export failed to complete.',
  EMPTY_INPUT: 'No input was provided to process.',
  EMPTY_PASSPHRASE: 'A passphrase is required before continuing.',
  EMPTY_PDF: 'This PDF has no readable pages.',
  ENCODE_FAILED: 'Could not encode the output locally.',
  ENCRYPTED_PDF: 'This PDF is password-protected or encrypted.',
  EXPORT_FAILED: 'Local file export failed to complete.',
  FILE_TOO_LARGE: 'This file exceeds the maximum supported size.',
  FILL_ERROR: 'Local PDF form editing failed to complete.',
  HEAVY_ASSET_UNAVAILABLE: 'The required offline model is not cached on this device yet.',
  IMAGE_DECODE_FAILED: 'Could not decode this image locally.',
  IMAGE_EXPORT_FAILED: 'Could not export the image locally.',
  INFERENCE_FAILED: 'Local image processing failed to complete.',
  INVALID_ASSET_URL: 'The requested local asset address is invalid.',
  INVALID_ENVELOPE: 'The encrypted payload format is invalid or corrupted.',
  INVALID_IMAGE: 'Could not read this image file locally.',
  INVALID_INPUT: 'Could not open this file locally.',
  INVALID_JSON: 'This file is not valid JSON.',
  INVALID_PDF: 'Could not read this PDF file locally.',
  INVALID_QUAD: 'The document crop corners are invalid.',
  INVALID_SCHEMA: 'This file does not match the expected template format.',
  INVOICE_ERROR: 'Local invoice export failed to complete.',
  KDF_UNAVAILABLE: 'The local key derivation module could not be loaded.',
  LOAD_FAILED: 'Could not load this file locally.',
  LOGO_DECODE_FAILED: 'Could not decode the selected logo image locally.',
  MANUAL_REPORT: 'Manual diagnostics report.',
  NETWORK_ERROR: 'Could not download the required local asset.',
  OFFLINE_UNCACHED: 'This tool asset is not cached for offline use yet.',
  OVERLAP_DETECT_FAILED: 'Could not detect image overlap automatically.',
  PASSPORT_EXPORT_FAILED: 'Could not export the passport photo locally.',
  PASSPORT_LOAD_FAILED: 'Could not open this photo locally.',
  PAYLOAD_TOO_LARGE: 'The input exceeds the maximum supported size.',
  PDF_ENCRYPTED: 'This PDF is password-protected or encrypted.',
  PDF_EXPORT_FAILED: 'Could not generate the PDF locally.',
  PDF_FAILED: 'Local PDF processing failed to complete.',
  PDF_LOAD_FAILED: 'Could not open this PDF file locally.',
  PDF_RENDER_FAILED: 'Could not render a PDF page preview locally.',
  PDF_TO_IMAGE_FAILED: 'Could not convert PDF pages to images locally.',
  PREVIEW_RENDER_FAILED: 'Could not render the local preview.',
  PROCESSING_FAILED: 'Local processing failed to complete.',
  PROCESS_FAILED: 'Local document scan processing failed to complete.',
  RENDER_FAILED: 'Could not render this document locally.',
  SEEK_FAILED: 'Could not seek to the requested video frame.',
  SIGN_ERROR: 'Local PDF signing failed to complete.',
  STITCH_EXPORT_FAILED: 'Could not stitch the images locally.',
  TEMPLATE_READ_FAILED: 'Could not read the saved template file locally.',
  TOOL_ERROR: 'A local tool operation failed to complete.',
  TRANSCODE_FAILED: 'Local video encoding failed to complete.',
  UNKNOWN_ERROR: 'An unexpected local error occurred.',
  UNSUPPORTED_BROWSER: 'This browser does not support local video encoding.',
  UNSUPPORTED_FILE: 'This file type is not supported by this tool.',
  UNSUPPORTED_SCHEMA_VERSION: 'This saved template version is not supported.',
  UNSUPPORTED_VERSION: 'This format version is not supported.',
  UNSUPPORTED_VIDEO: 'Could not read this video file in this browser.',
  WASM_LOAD_FAILED: 'Could not load the local processing runtime.',
  WASM_UNAVAILABLE: 'The local processing module is unavailable offline.',
  WEBP_OFFLINE_UNAVAILABLE: 'WebP export is not cached for offline use yet.',
  WORKER_BUSY: 'A background task is already running.',
  WORKER_CANCELLED: 'The background task was cancelled.',
  WORKER_DISPOSED: 'The local background worker was closed before finishing.',
  WORKER_RUNTIME_ERROR: 'The local background worker stopped unexpectedly.',
  WORKER_UNAVAILABLE: 'Local background processing is unavailable in this browser.',
  WRONG_KIND: 'This encrypted payload does not match the selected mode.',
  WRONG_PASSPHRASE: 'The passphrase did not unlock this encrypted payload.',
};

const DEFAULT_DIAGNOSTIC_MESSAGE = 'An unexpected local error occurred.';

export interface EnvironmentLike {
  readonly userAgent?: string;
  readonly onLine?: boolean;
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly isStandalone?: boolean;
}

const ALLOWED_TOOL_IDS = new Set<string>([...TOOLS.map((t) => t.id), 'shell', 'about']);
const BUCKET_THRESHOLDS: readonly (readonly [number, FileSizeBucket])[] = [
  [1, '< 1 MB'],
  [10, '1-10 MB'],
  [25, '10-25 MB'],
  [50, '25-50 MB'],
  [100, '50-100 MB'],
  [200, '100-200 MB'],
];
const ALLOWED_BUCKETS = new Set<string>([
  'none',
  ...BUCKET_THRESHOLDS.map(([, b]) => b),
  '> 200 MB',
]);

const MIME_RE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;
const VIEWPORT_RE = /^\d{2,5}x\d{2,5}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i;
const BROWSER_LABEL_RE = /^(?:Chrome|Edge|Firefox|Safari)(?: \d+(?:\.\d+)?)?$|^Unknown$/;
const OS_LABEL_RE = /^(?:iOS|Android|macOS)(?: \d+(?:\.\d+)?)?$|^Windows$|^Linux$|^Unknown$/;
const MB = 1024 * 1024;

export function toFileSizeBucket(bytes?: number): FileSizeBucket {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return 'none';
  for (const [mb, label] of BUCKET_THRESHOLDS) {
    if (bytes < mb * MB) return label;
  }
  return '> 200 MB';
}

const sanitizeCode = (raw?: string): string =>
  !raw
    ? 'MANUAL_REPORT'
    : raw
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 48) || 'UNKNOWN_ERROR';

function sanitizeEnvironmentLabel(raw: string | undefined, pattern: RegExp): string {
  const trimmed = (raw ?? '').trim();
  return pattern.test(trimmed) ? trimmed : 'Unknown';
}

function matchUaTable(
  ua: string,
  rules: readonly (readonly [RegExp, string, boolean?])[],
): string | null {
  for (const [re, name, replaceUnderscore] of rules) {
    const m = re.exec(ua);
    if (m?.[1]) return `${name} ${replaceUnderscore ? m[1].replace('_', '.') : m[1]}`;
  }
  return null;
}

const BROWSER_RULES: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/, 'Edge'],
  [/(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/, 'Firefox'],
  [/CriOS\/(\d+(?:\.\d+)?)/, 'Chrome'],
  [/Chrome\/(\d+(?:\.\d+)?)/, 'Chrome'],
  [/Version\/(\d+(?:\.\d+)?).*Safari\//, 'Safari'],
];

const OS_RULES: readonly (readonly [RegExp, string, boolean?])[] = [
  [/(?:iPhone|iPad|iPod).*?OS (\d+[_.]\d+)/, 'iOS', true],
  [/Android (\d+(?:\.\d+)?)/, 'Android'],
  [/Mac OS X (\d+[_.]\d+)/, 'macOS', true],
];

export function parseBrowserLabel(userAgent: string): string {
  return (
    matchUaTable(userAgent, BROWSER_RULES) ?? (userAgent.includes('Safari/') ? 'Safari' : 'Unknown')
  );
}

export function parseOsLabel(userAgent: string): string {
  return (
    matchUaTable(userAgent, OS_RULES) ??
    (userAgent.includes('Windows NT')
      ? 'Windows'
      : userAgent.includes('Linux')
        ? 'Linux'
        : 'Unknown')
  );
}

export function collectEnvironmentDiagnostics(env?: EnvironmentLike): {
  readonly browser: string;
  readonly os: string;
  readonly viewport: string;
  readonly isOffline: boolean;
  readonly isPWA: boolean;
} {
  const hasWin = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';
  const ua = env?.userAgent ?? (hasNav ? navigator.userAgent : '');
  const onLine = env?.onLine ?? (hasNav ? navigator.onLine : true);
  const width = env?.innerWidth ?? (hasWin ? window.innerWidth : 0);
  const height = env?.innerHeight ?? (hasWin ? window.innerHeight : 0);
  const isPWA =
    env?.isStandalone ??
    (hasWin &&
      ((typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
        (hasNav && Reflect.get(navigator, 'standalone') === true)));

  return {
    browser: parseBrowserLabel(ua),
    os: parseOsLabel(ua),
    viewport: width > 0 && height > 0 ? `${Math.round(width)}x${Math.round(height)}` : 'unknown',
    isOffline: !onLine,
    isPWA,
  };
}

export function buildDiagnosticsReport(
  input: DiagnosticsInput = {},
  env?: EnvironmentLike,
): DiagnosticsReport {
  const detected = collectEnvironmentDiagnostics(env);
  const version = input.toolsVersion?.trim() ?? TOOLS_VERSION;
  const mime = (input.fileMime?.split(';')[0] ?? '').trim().toLowerCase();
  const vp = (input.viewport ?? detected.viewport).trim().toLowerCase();
  const errorCode = sanitizeCode(input.errorCode);
  const message = Object.hasOwn(DIAGNOSTIC_ERROR_MESSAGES, errorCode)
    ? (DIAGNOSTIC_ERROR_MESSAGES[errorCode] ?? DEFAULT_DIAGNOSTIC_MESSAGE)
    : DEFAULT_DIAGNOSTIC_MESSAGE;

  return {
    toolsVersion: VERSION_RE.test(version) ? version : TOOLS_VERSION,
    toolId: input.toolId && ALLOWED_TOOL_IDS.has(input.toolId) ? input.toolId : 'shell',
    errorCode,
    message,
    browser: sanitizeEnvironmentLabel(input.browser ?? detected.browser, BROWSER_LABEL_RE),
    os: sanitizeEnvironmentLabel(input.os ?? detected.os, OS_LABEL_RE),
    viewport: VIEWPORT_RE.test(vp) ? vp : 'unknown',
    isOffline: input.isOffline ?? detected.isOffline,
    isPWA: input.isPWA ?? detected.isPWA,
    fileMime: MIME_RE.test(mime) ? mime : 'none',
    fileSizeBucket:
      input.fileSizeBucket && ALLOWED_BUCKETS.has(input.fileSizeBucket)
        ? input.fileSizeBucket
        : toFileSizeBucket(input.fileSizeBytes),
  };
}

export function formatDiagnosticsMarkdown(report: DiagnosticsReport): string {
  const safe = buildDiagnosticsReport(report);
  return Object.entries(safe)
    .map(([key, val]) => `- ${key}: ${String(val)}`)
    .join('\n');
}

export function buildGitHubIssueUrl(report: DiagnosticsReport): string {
  const safe = buildDiagnosticsReport(report);
  const params = new URLSearchParams({
    template: 'bug_report.yml',
    title: `[${safe.toolId}] ${safe.errorCode}`,
    diagnostics: formatDiagnosticsMarkdown(safe),
  });
  return `${TOOLS_REPO_URL}/issues/new?${params.toString()}`;
}
