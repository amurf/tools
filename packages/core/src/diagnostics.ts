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
  readonly message?: string;
  readonly browser?: string;
  readonly os?: string;
  readonly viewport?: string;
  readonly isOffline?: boolean;
  readonly isPWA?: boolean;
  readonly fileMime?: string;
  readonly fileSizeBytes?: number;
  readonly fileSizeBucket?: FileSizeBucket;
}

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

function sanitizeMessage(raw?: string): string {
  if (!raw) return 'Manual diagnostics report.';
  return (
    (raw.split(/\r?\n/)[0] ?? '')
      .replace(/\b(?:https?|blob|file|data):\/\/[^\s)]+/gi, '[redacted-url]')
      .replace(/#[A-Za-z0-9_-]{4,}/g, '[redacted-fragment]')
      .replace(
        /(?:[A-Za-z]:\\|\/(?:Users|home|var|tmp|etc|mnt|Volumes)\/)[^\s,;)]+/g,
        '[redacted-path]',
      )
      .replace(
        /\b[\w.-]+\.(?:pdf|png|jpe?g|webp|heic|enc|zip|txt|json|csv|docx?|xlsx?)\b/gi,
        '[redacted-file]',
      )
      .replace(/\bat\s+\S+\s+\([^)]+\)/g, '')
      .replace(/\b\d{1,3}°\s*\d{1,2}'\s*[\d.]+"?\s*[NSEW]\b/gi, '[redacted]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140) || 'An unexpected local error occurred.'
  );
}

function sanitizeShortLabel(raw: string | undefined, fallback: string): string {
  const cleaned = (raw ?? '')
    .replace(/[^A-Za-z0-9 ._-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return cleaned || fallback;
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

  return {
    toolsVersion: VERSION_RE.test(version) ? version : TOOLS_VERSION,
    toolId: input.toolId && ALLOWED_TOOL_IDS.has(input.toolId) ? input.toolId : 'shell',
    errorCode: sanitizeCode(input.errorCode),
    message: sanitizeMessage(input.message),
    browser: sanitizeShortLabel(input.browser ?? detected.browser, 'Unknown'),
    os: sanitizeShortLabel(input.os ?? detected.os, 'Unknown'),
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

export function buildGitHubIssueUrl(report: DiagnosticsReport, customTitle?: string): string {
  const safe = buildDiagnosticsReport(report);
  const params = new URLSearchParams({
    template: 'bug_report.yml',
    title: sanitizeMessage(customTitle ?? `[${safe.toolId}] ${safe.errorCode}`),
    diagnostics: formatDiagnosticsMarkdown(safe),
  });
  return `${TOOLS_REPO_URL}/issues/new?${params.toString()}`;
}
