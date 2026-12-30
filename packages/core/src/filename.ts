const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i;
const MAX_FILENAME_LENGTH = 180;
const MAX_PRESERVED_EXT_LENGTH = 16;

function stripControlAndBidiChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      continue;
    }
    out += raw[i] ?? '';
  }
  return out;
}

function cleanFilenameCore(raw: string): string {
  const cleaned = stripControlAndBidiChars(raw);
  const segments = cleaned.split(/[\\/]+/).filter((segment) => segment.length > 0);
  let base = (segments.at(-1) ?? '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/^[. ]+/, '')
    .replace(/[. ]+$/, '');

  if (!base) return '';

  if (WINDOWS_RESERVED_NAME_RE.test(base)) {
    base = `_${base}`;
  }

  if (base.length > MAX_FILENAME_LENGTH) {
    const dotIdx = base.lastIndexOf('.');
    if (dotIdx > 0 && base.length - dotIdx <= MAX_PRESERVED_EXT_LENGTH) {
      const ext = base.slice(dotIdx);
      const stem = base
        .slice(0, Math.max(1, MAX_FILENAME_LENGTH - ext.length))
        .replace(/[. ]+$/, '');
      base = `${stem || 'file'}${ext}`;
    } else {
      base = base.slice(0, MAX_FILENAME_LENGTH).replace(/[. ]+$/, '');
    }
    if (WINDOWS_RESERVED_NAME_RE.test(base)) {
      base = `_${base.slice(0, MAX_FILENAME_LENGTH - 1)}`;
    }
  }

  return base;
}

export function sanitizeDownloadFilename(raw: string, fallback = 'download'): string {
  const cleaned = cleanFilenameCore(raw);
  if (cleaned) return cleaned;
  return cleanFilenameCore(fallback) || 'download';
}

export function triggerBrowserDownload(url: string, filename: string): void {
  if (typeof document === 'undefined' || !url) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeDownloadFilename(filename);
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
