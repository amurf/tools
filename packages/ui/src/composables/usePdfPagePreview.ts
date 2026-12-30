import { ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { createAbortableOp, loadHtmlImage, type ObjectUrlRegistry } from '@tools/core';

export interface UsePdfPagePreviewOptions {
  readonly urls: ObjectUrlRegistry;
  readonly renderPage: (
    pdfBytes: Uint8Array,
    pageIndex: number,
    signal: AbortSignal,
  ) => Promise<{ readonly blob: Blob } | null>;
  readonly onError?: (message: string) => void;
}

export interface PdfPagePreviewController {
  readonly pageImage: ShallowRef<HTMLImageElement | null>;
  readonly pageLoading: Ref<boolean>;
  readonly loadPage: (pdfBytes: Uint8Array, pageIndex: number) => Promise<void>;
  readonly release: () => void;
  readonly cancel: () => void;
}

export function usePdfPagePreview(options: UsePdfPagePreviewOptions): PdfPagePreviewController {
  const pageImage = shallowRef<HTMLImageElement | null>(null);
  const pageLoading = ref(false);
  const abortOp = createAbortableOp();
  let currentUrl = '';
  let requestSeq = 0;

  function release(): void {
    if (currentUrl) {
      options.urls.revoke(currentUrl);
      currentUrl = '';
    }
    pageImage.value = null;
  }

  function cancel(): void {
    requestSeq += 1;
    abortOp.abort();
    pageLoading.value = false;
  }

  async function loadPage(pdfBytes: Uint8Array, pageIndex: number): Promise<void> {
    const signal = abortOp.begin();
    const seq = ++requestSeq;
    release();
    pageLoading.value = true;

    try {
      const preview = await options.renderPage(pdfBytes, pageIndex, signal);
      if (!preview || signal.aborted || seq !== requestSeq) return;

      const url = options.urls.create(preview.blob);
      currentUrl = url;
      const img = await loadHtmlImage(url);
      if (!img || seq !== requestSeq) {
        if (currentUrl === url) {
          options.urls.revoke(url);
          currentUrl = '';
        }
        return;
      }
      pageImage.value = img;
    } catch (error: unknown) {
      if (!signal.aborted && seq === requestSeq) {
        options.onError?.(
          error instanceof Error && /offline|fetch|import/i.test(error.message)
            ? 'This tool needs a one-time download while online, or use "Download all tools for offline use" in About.'
            : 'Could not render this PDF page locally.',
        );
      }
    } finally {
      if (seq === requestSeq) pageLoading.value = false;
    }
  }

  return { pageImage, pageLoading, loadPage, release, cancel };
}
