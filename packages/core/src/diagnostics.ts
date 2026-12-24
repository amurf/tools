import { SUITE_REPO_URL, SUITE_TOOLS, SUITE_VERSION, type ToolId } from './tools.ts';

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
  readonly suiteVersion: string;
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
  readonly suiteVersion?: string;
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

const ALLOWED_TOOL_IDS: ReadonlySet<string> = new Set<DiagnosticsToolId>([
  ...SUITE_TOOLS.map((tool) => tool.id),
  'shell',
  'about',
]);

const ALLOWED_FILE_SIZE_BUCKETS: ReadonlySet<string> = new Set<FileSizeBucket>([
  'none',
  '< 1 MB',
  '1-10 MB',
  '10-25 MB',
  '25-50 MB',
  '50-100 MB',
  '100-200 MB',
  '> 200 MB',
]);

const MIME_PATTERN = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i;
const VIEWPORT_PATTERN = /^\d{2,5}x\d{2,5}$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i;
const MB = 1024 * 1024;

export function toFileSizeBucket(bytes?: number): FileSizeBucket {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return 'none';
  }
  if (bytes < MB) return '< 1 MB';
  if (bytes < 10 * MB) return '1-10 MB';
  if (bytes < 25 * MB) return '10-25 MB';
  if (bytes < 50 * MB) return '25-50 MB';
  if (bytes < 100 * MB) return '50-100 MB';
  if (bytes < 200 * MB) return '100-200 MB';
  return '> 200 MB';
}

function sanitizeCode(raw: string | undefined): string {
  if (!raw) return 'MANUAL_REPORT';
  const cleaned = raw
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
  return cleaned || 'UNKNOWN_ERROR';
}

function sanitizeMessage(raw: string | undefined): string {
  if (!raw) return 'Manual diagnostics report.';
  // Take only the first line so stack frames never survive.
  const firstLine = raw.split(/\r?\n/)[0] ?? '';
  const scrubbed = firstLine
    // Strip URLs and URL #fragments
    .replace(/\b(?:https?|blob|file|data):\/\/[^\s)]+/gi, '[redacted-url]')
    .replace(/#[A-Za-z0-9_-]{4,}/g, '[redacted-fragment]')
    // Strip Unix / Windows file paths and common file names with extensions
    .replace(
      /(?:[A-Za-z]:\\|\/(?:Users|home|var|tmp|etc|mnt|Volumes)\/)[^\s,;)]+/g,
      '[redacted-path]',
    )
    .replace(
      /\b[\w.-]+\.(?:pdf|png|jpe?g|webp|heic|enc|zip|txt|json|csv|docx?|xlsx?)\b/gi,
      '[redacted-file]',
    )
    // Strip stack-frame syntax if inline
    .replace(/\bat\s+\S+\s+\([^)]+\)/g, '')
    // Strip EXIF GPS / coordinate patterns
    .replace(/\b\d{1,3}°\s*\d{1,2}'\s*[\d.]+"?\s*[NSEW]\b/gi, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return scrubbed || 'An unexpected local error occurred.';
}

function sanitizeShortLabel(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw
    .replace(/[^A-Za-z0-9 ._-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return cleaned || fallback;
}

function sanitizeMime(raw: string | undefined): string {
  if (!raw) return 'none';
  const base = (raw.split(';')[0] ?? '').trim().toLowerCase();
  return MIME_PATTERN.test(base) ? base : 'none';
}

function sanitizeViewport(raw: string | undefined): string {
  if (!raw) return 'unknown';
  const trimmed = raw.trim().toLowerCase();
  return VIEWPORT_PATTERN.test(trimmed) ? trimmed : 'unknown';
}

function isDiagnosticsToolId(value: string): value is DiagnosticsToolId {
  return ALLOWED_TOOL_IDS.has(value);
}

function sanitizeToolId(raw: string | undefined): DiagnosticsToolId {
  if (raw && isDiagnosticsToolId(raw)) {
    return raw;
  }
  return 'shell';
}

function sanitizeBucket(
  raw: FileSizeBucket | undefined,
  bytes: number | undefined,
): FileSizeBucket {
  if (raw && ALLOWED_FILE_SIZE_BUCKETS.has(raw)) {
    return raw;
  }
  return toFileSizeBucket(bytes);
}

export function parseBrowserLabel(userAgent: string): string {
  const edg = /Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/.exec(userAgent);
  if (edg?.[1]) return `Edge ${edg[1]}`;

  const firefox = /(?:Firefox|FxiOS)\/(\d+(?:\.\d+)?)/.exec(userAgent);
  if (firefox?.[1]) return `Firefox ${firefox[1]}`;

  const crios = /CriOS\/(\d+(?:\.\d+)?)/.exec(userAgent);
  if (crios?.[1]) return `Chrome ${crios[1]}`;

  const chrome = /Chrome\/(\d+(?:\.\d+)?)/.exec(userAgent);
  if (chrome?.[1]) return `Chrome ${chrome[1]}`;

  const safari = /Version\/(\d+(?:\.\d+)?).*Safari\//.exec(userAgent);
  if (safari?.[1]) return `Safari ${safari[1]}`;

  if (userAgent.includes('Safari/')) return 'Safari';
  return 'Unknown';
}

export function parseOsLabel(userAgent: string): string {
  const ios = /(?:iPhone|iPad|iPod).*?OS (\d+[_.]\d+)/.exec(userAgent);
  if (ios?.[1]) return `iOS ${ios[1].replace('_', '.')}`;

  const android = /Android (\d+(?:\.\d+)?)/.exec(userAgent);
  if (android?.[1]) return `Android ${android[1]}`;

  const macos = /Mac OS X (\d+[_.]\d+)/.exec(userAgent);
  if (macos?.[1]) return `macOS ${macos[1].replace('_', '.')}`;

  if (userAgent.includes('Windows NT')) return 'Windows';
  if (userAgent.includes('Linux')) return 'Linux';
  return 'Unknown';
}

export function collectEnvironmentDiagnostics(env?: EnvironmentLike): {
  readonly browser: string;
  readonly os: string;
  readonly viewport: string;
  readonly isOffline: boolean;
  readonly isPWA: boolean;
} {
  const hasWindow = typeof window !== 'undefined';
  const hasNav = typeof navigator !== 'undefined';

  const ua = env?.userAgent ?? (hasNav ? navigator.userAgent : '');
  const onLine = env?.onLine ?? (hasNav ? navigator.onLine : true);
  const width = env?.innerWidth ?? (hasWindow ? window.innerWidth : 0);
  const height = env?.innerHeight ?? (hasWindow ? window.innerHeight : 0);

  let isStandalone = env?.isStandalone ?? false;
  if (env?.isStandalone === undefined && hasWindow) {
    const standaloneMedia =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const iosStandalone = hasNav && Reflect.get(navigator, 'standalone') === true;
    isStandalone = standaloneMedia || iosStandalone;
  }

  return {
    browser: parseBrowserLabel(ua),
    os: parseOsLabel(ua),
    viewport: width > 0 && height > 0 ? `${Math.round(width)}x${Math.round(height)}` : 'unknown',
    isOffline: !onLine,
    isPWA: isStandalone,
  };
}

/**
 * Constructs a strictly allowlisted DiagnosticsReport.
 * Any unknown properties, stack traces, filenames, #fragments, EXIF, or secrets are discarded.
 */
export function buildDiagnosticsReport(
  input: DiagnosticsInput = {},
  env?: EnvironmentLike,
): DiagnosticsReport {
  const detected = collectEnvironmentDiagnostics(env);
  const versionCandidate = input.suiteVersion?.trim() ?? SUITE_VERSION;

  return {
    suiteVersion: VERSION_PATTERN.test(versionCandidate) ? versionCandidate : SUITE_VERSION,
    toolId: sanitizeToolId(input.toolId),
    errorCode: sanitizeCode(input.errorCode),
    message: sanitizeMessage(input.message),
    browser: sanitizeShortLabel(input.browser ?? detected.browser, 'Unknown'),
    os: sanitizeShortLabel(input.os ?? detected.os, 'Unknown'),
    viewport: sanitizeViewport(input.viewport ?? detected.viewport),
    isOffline: input.isOffline ?? detected.isOffline,
    isPWA: input.isPWA ?? detected.isPWA,
    fileMime: sanitizeMime(input.fileMime),
    fileSizeBucket: sanitizeBucket(input.fileSizeBucket, input.fileSizeBytes),
  };
}

export function formatDiagnosticsMarkdown(report: DiagnosticsReport): string {
  const safe = buildDiagnosticsReport(report);
  return [
    `- suiteVersion: ${safe.suiteVersion}`,
    `- toolId: ${safe.toolId}`,
    `- errorCode: ${safe.errorCode}`,
    `- message: ${safe.message}`,
    `- browser: ${safe.browser}`,
    `- os: ${safe.os}`,
    `- viewport: ${safe.viewport}`,
    `- isOffline: ${safe.isOffline ? 'true' : 'false'}`,
    `- isPWA: ${safe.isPWA ? 'true' : 'false'}`,
    `- fileMime: ${safe.fileMime}`,
    `- fileSizeBucket: ${safe.fileSizeBucket}`,
  ].join('\n');
}

export function buildGitHubIssueUrl(report: DiagnosticsReport, customTitle?: string): string {
  const safe = buildDiagnosticsReport(report);
  const title = sanitizeMessage(customTitle ?? `[${safe.toolId}] ${safe.errorCode}`);
  const markdown = formatDiagnosticsMarkdown(safe);
  const body = [
    '## Summary',
    '',
    'Describe what happened and how to reproduce it:',
    '',
    '## Scrubbed Diagnostics',
    '',
    markdown,
  ].join('\n');

  const params = new URLSearchParams({
    title,
    body,
  });

  return `${SUITE_REPO_URL}/issues/new?${params.toString()}`;
}
