import { computed, onBeforeUnmount, onMounted, ref, type ComputedRef } from 'vue';
import { isEditableTarget } from './useKeyboardShortcuts.ts';

export interface UseWindowFileIntakeOptions {
  readonly preventDropNavigation?: () => boolean;
  readonly onDropFiles?: (files: File[]) => void;
  readonly canDropFiles?: () => boolean;
  readonly multiple?: boolean;
  readonly onPasteFiles?: (files: File[]) => void;
  readonly canPaste?: () => boolean;
  readonly pasteMimePrefix?: string;
}

export interface WindowFileIntakeController {
  readonly isWindowDragOver: ComputedRef<boolean>;
}

function extractClipboardFiles(event: ClipboardEvent, mimePrefix?: string): File[] {
  const matches = (file: File): boolean =>
    !mimePrefix || file.type.toLowerCase().startsWith(mimePrefix);
  const direct = event.clipboardData?.files;
  if (direct && direct.length > 0) {
    const picked = Array.from(direct).filter(matches);
    if (picked.length > 0) return picked;
  }
  const items = event.clipboardData?.items;
  if (!items) return [];
  const extracted: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== 'file') continue;
    if (mimePrefix && !item.type.toLowerCase().startsWith(mimePrefix)) continue;
    const file = item.getAsFile();
    if (file && matches(file)) extracted.push(file);
  }
  return extracted;
}

export function useWindowFileIntake(
  options: UseWindowFileIntakeOptions,
): WindowFileIntakeController {
  const isWindowDragOver = ref(false);
  let dragDepth = 0;

  const watchDrop =
    options.preventDropNavigation !== undefined || options.onDropFiles !== undefined;
  const watchPaste = options.onPasteFiles !== undefined;
  const allowMultiple = options.multiple ?? true;

  const resetDrag = (): void => {
    dragDepth = 0;
    isWindowDragOver.value = false;
  };
  const deliver = (handler: (files: File[]) => void, files: File[]): void => {
    if (files.length > 0) handler(allowMultiple ? files : files.slice(0, 1));
  };
  const isDropPrevented = (): boolean => options.preventDropNavigation?.() ?? true;
  const isDropAllowed = (): boolean =>
    Boolean(options.onDropFiles) && (options.canDropFiles?.() ?? true);

  const onDragEnter = (e: DragEvent): void => {
    if (!isDropPrevented() || !isDropAllowed()) return;
    if (e.dataTransfer?.types && !Array.from(e.dataTransfer.types).includes('Files')) return;
    dragDepth += 1;
    isWindowDragOver.value = true;
  };
  const onDragOver = (e: DragEvent): void => {
    if (isDropPrevented()) e.preventDefault();
  };
  const onDragLeave = (e: DragEvent): void => {
    if (e.relatedTarget === null) {
      resetDrag();
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) isWindowDragOver.value = false;
  };
  const onDrop = (e: DragEvent): void => {
    const prevent = isDropPrevented();
    resetDrag();
    if (!prevent) return;
    e.preventDefault();
    if (options.onDropFiles && isDropAllowed() && e.dataTransfer?.files.length) {
      deliver(options.onDropFiles, Array.from(e.dataTransfer.files));
    }
  };
  const onPaste = (e: ClipboardEvent): void => {
    if (
      !options.onPasteFiles ||
      (options.canPaste && !options.canPaste()) ||
      isEditableTarget(e.target)
    ) {
      return;
    }
    const files = extractClipboardFiles(e, options.pasteMimePrefix);
    if (files.length > 0) {
      e.preventDefault();
      deliver(options.onPasteFiles, files);
    }
  };

  onMounted(() => {
    if (typeof window === 'undefined') return;
    if (watchDrop) {
      window.addEventListener('dragenter', onDragEnter);
      window.addEventListener('dragover', onDragOver);
      window.addEventListener('dragleave', onDragLeave);
      window.addEventListener('drop', resetDrag, true);
      window.addEventListener('drop', onDrop);
      window.addEventListener('dragend', resetDrag);
      window.addEventListener('blur', resetDrag);
    }
    if (watchPaste) window.addEventListener('paste', onPaste);
  });

  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
      if (watchDrop) {
        window.removeEventListener('dragenter', onDragEnter);
        window.removeEventListener('dragover', onDragOver);
        window.removeEventListener('dragleave', onDragLeave);
        window.removeEventListener('drop', resetDrag, true);
        window.removeEventListener('drop', onDrop);
        window.removeEventListener('dragend', resetDrag);
        window.removeEventListener('blur', resetDrag);
      }
      if (watchPaste) window.removeEventListener('paste', onPaste);
    }
    resetDrag();
  });

  return { isWindowDragOver: computed(() => isWindowDragOver.value) };
}
