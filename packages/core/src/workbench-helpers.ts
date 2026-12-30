export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const clampNumber = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

export const isPdfFile = (file: Pick<File, 'type' | 'name'>): boolean =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

export const isImageFile = (file: Pick<File, 'type' | 'name'>): boolean =>
  file.type.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(file.name);

export const isVideoFile = (file: Pick<File, 'type' | 'name'>): boolean =>
  file.type.startsWith('video/') || /\.(?:mp4|webm|mov|m4v|mkv|ogv)$/i.test(file.name);

export const stripFileExtension = (filename: string): string => filename.replace(/\.[^.]+$/, '');

export function sanitizeFileStem(name: string, fallback = 'export'): string {
  const cleaned = stripFileExtension(name)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

export function moveArrayItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

export function nextLocalId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function formatClockTime(seconds: number, decimals = 1): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem.toFixed(decimals).padStart(decimals > 0 ? 3 + decimals : 2, '0')}`;
}

export function formatTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export interface AbortableOpController {
  readonly begin: () => AbortSignal;
  readonly abort: () => void;
  readonly signal: () => AbortSignal | null;
}

export function createAbortableOp(): AbortableOpController {
  let controller: AbortController | null = null;
  return {
    begin() {
      controller?.abort();
      controller = new AbortController();
      return controller.signal;
    },
    abort() {
      controller?.abort();
      controller = null;
    },
    signal: () => controller?.signal ?? null,
  };
}
