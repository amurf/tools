import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from 'vue';
import {
  createAbortableOp,
  getToolById,
  triggerBrowserDownload,
  type GuardrailPolicy,
  type ToolCleanupController,
  type ToolCleanupControllerOptions,
  type ToolId,
  type ToolMeta,
} from '@tools/core';
import {
  useGuardrails,
  type GuardrailMetricsInput,
  type GuardrailsController,
} from './useGuardrails.ts';
import { isPrimaryModifier, type ShortcutDefinition } from './useKeyboardShortcuts.ts';
import { useToast, type ToastController, type ToastTone } from './useToast.ts';
import { useToolSession } from './useToolSession.ts';
import { useWindowFileIntake, type UseWindowFileIntakeOptions } from './useWindowFileIntake.ts';

export type {
  GuardrailMetricsInput,
  GuardrailsController,
  ToastController,
  ToastTone,
  UseWindowFileIntakeOptions,
};

export interface WorkbenchTaskErrorResult {
  readonly message: string;
  readonly code?: string;
  readonly diagnostics?: boolean;
}

export interface WorkbenchTaskOptions {
  readonly status?: string;
  readonly initialProgress?: number | null;
  readonly fallbackMessage?: string;
  readonly fallbackCode?: string;
  readonly showDiagnostics?: boolean;
  readonly cancelToast?: string;
  readonly mapError?: (
    error: unknown,
  ) => WorkbenchTaskErrorResult | 'cancel' | 'ignore' | null | undefined;
  readonly onError?: (error: unknown) => void;
}

export interface UseWorkbenchBaseOptions {
  readonly toolId: ToolId;
  readonly guardrailPolicy?: GuardrailPolicy;
  readonly guardrailMetrics?: () => GuardrailMetricsInput | null;
  readonly defaultStatus?: string;
  readonly defaultErrorCode?: string;
  readonly toastTone?: ToastTone;
  readonly sessionOptions?: ToolCleanupControllerOptions;
  readonly intake?: UseWindowFileIntakeOptions;
}

export interface WorkbenchBaseController {
  readonly tool: ToolMeta;
  readonly session: ToolCleanupController;
  readonly toast: ToastController;
  readonly guardrails: GuardrailsController;
  readonly isWindowDragOver: ComputedRef<boolean>;
  readonly processing: Ref<boolean>;
  readonly processingProgress: Ref<number | null>;
  readonly statusLabel: Ref<string>;
  readonly errorMessage: Ref<string>;
  readonly errorCode: Ref<string>;
  readonly showDiagnostics: Ref<boolean>;
  readonly mobileInspectorOpen: Ref<boolean>;
  readonly showShortcuts: Ref<boolean>;
  readonly exportedUrl: Ref<string>;
  readonly exportedName: Ref<string>;
  readonly exportedFile: ShallowRef<File | null>;
  readonly setError: (message: string, code?: string, diagnostics?: boolean) => void;
  readonly clearError: () => void;
  readonly setExport: (blob: Blob, filename: string, download?: boolean) => string;
  readonly clearExport: () => void;
  readonly beginOp: () => AbortSignal;
  readonly isAborted: (signal: AbortSignal) => boolean;
  readonly isCurrentOp: (signal: AbortSignal) => boolean;
  readonly requestCancel: () => void;
  readonly runTask: <T>(
    options: WorkbenchTaskOptions,
    task: (signal: AbortSignal) => Promise<T>,
  ) => Promise<T | undefined>;
  readonly resetBase: () => void;
  readonly shortcutsToggleDef: (canToggle?: () => boolean) => ShortcutDefinition;
}

export const cmdKeyShortcut = (
  id: string,
  key: string,
  label: string,
  handler: (event: KeyboardEvent) => void,
  opts?: { readonly allowInInput?: boolean; readonly shift?: boolean },
): ShortcutDefinition => ({
  id,
  keys: `⌘/Ctrl + ${opts?.shift ? '⇧ + ' : ''}${key.toUpperCase()}`,
  label,
  allowInInput: opts?.allowInInput ?? key.toLowerCase() === 's',
  match: (e) =>
    isPrimaryModifier(e) &&
    Boolean(opts?.shift) === e.shiftKey &&
    e.key.toLowerCase() === key.toLowerCase(),
  handler,
});

export const plainKeyShortcut = (
  id: string,
  key: string,
  label: string,
  handler: (event: KeyboardEvent) => void,
  opts?: { readonly allowInInput?: boolean; readonly keys?: string },
): ShortcutDefinition => ({
  id,
  keys: opts?.keys ?? key.toUpperCase(),
  label,
  allowInInput: opts?.allowInInput,
  match: (e) => !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === key.toLowerCase(),
  handler,
});

export const escapeKeyShortcut = (
  handler: (event: KeyboardEvent) => void,
  label = 'Cancel / close',
): ShortcutDefinition => ({
  id: 'escape',
  keys: 'Esc',
  label,
  allowInInput: true,
  match: (e) => e.key === 'Escape',
  handler,
});

export function useWorkbenchBase(options: UseWorkbenchBaseOptions): WorkbenchBaseController {
  const tool = getToolById(options.toolId);
  const session = useToolSession(options.sessionOptions);
  const toast = useToast(options.toastTone ?? 'default');
  const guardrails = useGuardrails(options.guardrailPolicy ?? { rules: [] }, {
    metrics: options.guardrailMetrics,
  });
  const isWindowDragOver = options.intake
    ? useWindowFileIntake(options.intake).isWindowDragOver
    : computed(() => false);

  const defaultStatus = options.defaultStatus ?? 'Working locally…';
  const defaultCode = options.defaultErrorCode ?? '';
  const processing = ref(false);
  const processingProgress = ref<number | null>(null);
  const statusLabel = ref(defaultStatus);
  const errorMessage = ref('');
  const errorCode = ref(defaultCode);
  const showDiagnostics = ref(false);
  const mobileInspectorOpen = ref(false);
  const showShortcuts = ref(false);
  const exportedUrl = ref('');
  const exportedName = ref('');
  const exportedFile = shallowRef<File | null>(null);

  const abortOpCtrl = createAbortableOp();

  function clearExport(): void {
    if (exportedUrl.value) {
      session.urls.revoke(exportedUrl.value);
      exportedUrl.value = '';
    }
    exportedName.value = '';
    exportedFile.value = null;
  }

  function setExport(blob: Blob, filename: string, download = true): string {
    clearExport();
    const url = session.urls.create(blob);
    exportedUrl.value = url;
    exportedName.value = filename;
    exportedFile.value = new File([blob], filename, {
      type: blob.type || 'application/octet-stream',
    });
    if (download) triggerBrowserDownload(url, filename);
    return url;
  }

  function clearError(): void {
    errorMessage.value = '';
    errorCode.value = defaultCode;
    showDiagnostics.value = false;
  }

  function setError(message: string, code = defaultCode, diagnostics = false): void {
    errorMessage.value = message;
    errorCode.value = code;
    showDiagnostics.value = diagnostics;
  }

  async function runTask<T>(
    taskOpts: WorkbenchTaskOptions,
    task: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | undefined> {
    clearError();
    const signal = abortOpCtrl.begin();
    processing.value = true;
    processingProgress.value = taskOpts.initialProgress ?? null;
    statusLabel.value = taskOpts.status ?? defaultStatus;
    try {
      return await task(signal);
    } catch (error: unknown) {
      if (abortOpCtrl.signal() !== signal) return undefined;
      taskOpts.onError?.(error);
      const mapped = taskOpts.mapError?.(error);
      if (mapped === 'ignore') return undefined;
      if (signal.aborted || mapped === 'cancel') {
        if (taskOpts.cancelToast) toast.show(taskOpts.cancelToast, 'default');
        return undefined;
      }
      const message =
        mapped?.message ??
        (error instanceof Error && error.message
          ? error.message
          : (taskOpts.fallbackMessage ?? 'Operation failed.'));
      setError(
        message,
        mapped?.code ?? taskOpts.fallbackCode ?? defaultCode,
        mapped?.diagnostics ?? taskOpts.showDiagnostics ?? true,
      );
      return undefined;
    } finally {
      if (abortOpCtrl.signal() === signal) {
        processing.value = false;
        processingProgress.value = null;
      }
    }
  }

  function resetBase(): void {
    abortOpCtrl.abort();
    clearExport();
    clearError();
    guardrails.reset();
    processing.value = false;
    processingProgress.value = null;
    statusLabel.value = defaultStatus;
    mobileInspectorOpen.value = false;
    showShortcuts.value = false;
    session.reset();
  }

  session.onDispose(() => {
    abortOpCtrl.abort();
  });

  return {
    tool,
    session,
    toast,
    guardrails,
    isWindowDragOver,
    processing,
    processingProgress,
    statusLabel,
    errorMessage,
    errorCode,
    showDiagnostics,
    mobileInspectorOpen,
    showShortcuts,
    exportedUrl,
    exportedName,
    exportedFile,
    setError,
    clearError,
    setExport,
    clearExport,
    beginOp: () => abortOpCtrl.begin(),
    isAborted: (signal) => signal.aborted,
    isCurrentOp: (signal) => abortOpCtrl.signal() === signal,
    requestCancel: () => abortOpCtrl.abort(),
    runTask,
    resetBase,
    shortcutsToggleDef: (canToggle?: () => boolean) =>
      plainKeyShortcut(
        'toggle-shortcuts',
        '?',
        'Toggle shortcuts',
        () => {
          if (!canToggle || canToggle()) showShortcuts.value = !showShortcuts.value;
        },
        { keys: '?' },
      ),
  };
}
