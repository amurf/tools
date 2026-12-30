import { computed, onBeforeUnmount, onMounted, ref, type ComputedRef } from 'vue';
import { isEditableTarget } from './useKeyboardShortcuts.ts';

export interface UseWindowFileIntakeOptions {
  /**
   * When true (or omitted), prevents browser file navigation on window `dragover` / `drop`.
   */
  readonly preventDropNavigation?: () => boolean;
  /** Optional handler invoked with dropped files when drop intake is enabled. */
  readonly onDropFiles?: (files: File[]) => void;
  /** Optional gate disabling `onDropFiles` and drag veil while still preventing accidental tab navigation. */
  readonly canDropFiles?: () => boolean;
  /** When false, slices dropped/pasted file arrays to a single file. Defaults to true. */
  readonly multiple?: boolean;
  /** Optional handler invoked when matching files are pasted outside editable inputs. */
  readonly onPasteFiles?: (files: File[]) => void;
  /** Optional gate disabling paste handling (e.g. while busy). */
  readonly canPaste?: () => boolean;
  /** Optional MIME prefix filter for pasted files (e.g. `'image/'`). */
  readonly pasteMimePrefix?: string;
}

export interface WindowFileIntakeController {
  readonly isWindowDragOver: ComputedRef<boolean>;
}

function extractClipboardFiles(event: ClipboardEvent, mimePrefix?: string): File[] {
  const matches = (file: File): boolean =>
    !mimePrefix || file.type.toLowerCase().startsWith(mimePrefix);

  const directFiles = event.clipboardData?.files;
  if (directFiles && directFiles.length > 0) {
    const picked = Array.from(directFiles).filter(matches);
    if (picked.length > 0) return picked;
  }

  const items = event.clipboardData?.items;
  if (!items) return [];
  const extracted: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== 'file') continue;
    if (mimePrefix && !item.type.toLowerCase().startsWith(mimePrefix)) continue;
    const file = item.getAsFile();
    if (file && matches(file)) {
      extracted.push(file);
    }
  }
  return extracted;
}

/**
 * Sole owner of global `window` drag/drop/paste intake and full-window drag-veil state for a
 * Tool Workbench. Keeps `<FileDropzone>` strictly local so Stage-1 and Stage-2 listeners never
 * compete or break when `<InspectorPanel>` unmounts on mobile.
 */
export function useWindowFileIntake(
  options: UseWindowFileIntakeOptions,
): WindowFileIntakeController {
  const isWindowDragOver = ref(false);
  let dragDepth = 0;

  const watchDrop =
    options.preventDropNavigation !== undefined || options.onDropFiles !== undefined;
  const watchPaste = options.onPasteFiles !== undefined;
  const allowMultiple = options.multiple ?? true;

  function resetDragState(): void {
    dragDepth = 0;
    isWindowDragOver.value = false;
  }

  function deliver(handler: (files: File[]) => void, files: File[]): void {
    if (files.length === 0) return;
    handler(allowMultiple ? files : files.slice(0, 1));
  }

  function isDropPrevented(): boolean {
    return options.preventDropNavigation ? options.preventDropNavigation() : true;
  }

  function isDropAllowed(): boolean {
    if (!options.onDropFiles) return false;
    return options.canDropFiles ? options.canDropFiles() : true;
  }

  function onDragEnter(event: DragEvent): void {
    if (!isDropPrevented() || !isDropAllowed()) return;
    if (event.dataTransfer?.types && !Array.from(event.dataTransfer.types).includes('Files')) {
      return;
    }
    dragDepth += 1;
    isWindowDragOver.value = true;
  }

  function onDragOver(event: DragEvent): void {
    if (!isDropPrevented()) return;
    event.preventDefault();
  }

  function onDragLeave(event: DragEvent): void {
    if (event.relatedTarget === null) {
      resetDragState();
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      isWindowDragOver.value = false;
    }
  }

  function onDrop(event: DragEvent): void {
    const shouldPrevent = isDropPrevented();
    resetDragState();
    if (!shouldPrevent) return;
    event.preventDefault();
    if (!options.onDropFiles || !isDropAllowed()) return;
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      deliver(options.onDropFiles, Array.from(files));
    }
  }

  function onPaste(event: ClipboardEvent): void {
    if (!options.onPasteFiles) return;
    if (options.canPaste && !options.canPaste()) return;
    if (isEditableTarget(event.target)) return;
    const files = extractClipboardFiles(event, options.pasteMimePrefix);
    if (files.length > 0) {
      event.preventDefault();
      deliver(options.onPasteFiles, files);
    }
  }

  onMounted(() => {
    if (typeof window === 'undefined') return;
    if (watchDrop) {
      window.addEventListener('dragenter', onDragEnter);
      window.addEventListener('dragover', onDragOver);
      window.addEventListener('dragleave', onDragLeave);
      // Capture-phase drop always clears drag-veil state even when a local <FileDropzone @drop.stop>
      // handles the drop and stops bubbling before bubble-phase `onDrop` runs.
      window.addEventListener('drop', resetDragState, true);
      window.addEventListener('drop', onDrop);
      window.addEventListener('dragend', resetDragState);
      window.addEventListener('blur', resetDragState);
    }
    if (watchPaste) {
      window.addEventListener('paste', onPaste);
    }
  });

  onBeforeUnmount(() => {
    if (typeof window === 'undefined') return;
    if (watchDrop) {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', resetDragState, true);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', resetDragState);
      window.removeEventListener('blur', resetDragState);
    }
    if (watchPaste) {
      window.removeEventListener('paste', onPaste);
    }
    resetDragState();
  });

  return {
    isWindowDragOver: computed(() => isWindowDragOver.value),
  };
}
