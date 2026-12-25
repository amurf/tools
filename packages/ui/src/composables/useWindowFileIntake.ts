import { onBeforeUnmount, onMounted } from 'vue';
import { isEditableTarget } from './useKeyboardShortcuts.ts';

export interface UseWindowFileIntakeOptions {
  /**
   * When true (or omitted), prevents browser file navigation on window `dragover` / `drop`.
   * Return `false` on Stage 1 when `FileDropzone` handles drag-and-drop directly.
   */
  readonly preventDropNavigation?: () => boolean;
  /** Optional handler invoked with dropped files when `preventDropNavigation()` is active. */
  readonly onDropFiles?: (files: File[]) => void;
  /** Optional gate disabling `onDropFiles` while still preventing accidental tab navigation. */
  readonly canDropFiles?: () => boolean;
  /** Optional handler invoked when matching files are pasted outside editable inputs. */
  readonly onPasteFiles?: (files: File[]) => void;
  /** Optional gate disabling paste handling (e.g. while idle or busy). */
  readonly canPaste?: () => boolean;
  /** Optional MIME prefix filter for pasted files (e.g. `'image/'`). */
  readonly pasteMimePrefix?: string;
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
 * Tree-shakeable composable managing Stage-2 `window` file drop prevention/intake and
 * editable-target-safe clipboard file paste with automatic unmount cleanup.
 */
export function useWindowFileIntake(options: UseWindowFileIntakeOptions): void {
  const watchDrop =
    options.preventDropNavigation !== undefined || options.onDropFiles !== undefined;
  const watchPaste = options.onPasteFiles !== undefined;

  function onDragOver(event: DragEvent): void {
    if (options.preventDropNavigation && !options.preventDropNavigation()) return;
    event.preventDefault();
  }

  function onDrop(event: DragEvent): void {
    if (options.preventDropNavigation && !options.preventDropNavigation()) return;
    event.preventDefault();
    if (!options.onDropFiles) return;
    if (options.canDropFiles && !options.canDropFiles()) return;
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      options.onDropFiles(Array.from(files));
    }
  }

  function onPaste(event: ClipboardEvent): void {
    if (!options.onPasteFiles) return;
    if (options.canPaste && !options.canPaste()) return;
    if (isEditableTarget(event.target)) return;
    const files = extractClipboardFiles(event, options.pasteMimePrefix);
    if (files.length > 0) {
      event.preventDefault();
      options.onPasteFiles(files);
    }
  }

  onMounted(() => {
    if (typeof window === 'undefined') return;
    if (watchDrop) {
      window.addEventListener('dragover', onDragOver);
      window.addEventListener('drop', onDrop);
    }
    if (watchPaste) {
      window.addEventListener('paste', onPaste);
    }
  });

  onBeforeUnmount(() => {
    if (typeof window === 'undefined') return;
    if (watchDrop) {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    }
    if (watchPaste) {
      window.removeEventListener('paste', onPaste);
    }
  });
}
