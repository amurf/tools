import { ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { loadHtmlImage, type ObjectUrlRegistry } from '@tools/core';

export interface UsePdfPagePreviewOptions {
  readonly urls: ObjectUrlRegistry;
  /** Callback injected by the Tool from lazy `@tools/engine-pdf` (keeps `@tools/ui` engine-free per ADR-0003). */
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

/**
 * Manages abortable single-page PDF preview rendering, ObjectURL revocation, and HTMLImageElement
 * decoding across interactive PDF workbenches (`/sign`, `/fill`).
 */
export function usePdfPagePreview(options: UsePdfPagePreviewOptions): PdfPagePreviewController {
  const pageImage = shallowRef<HTMLImageElement | null>(null);
  const pageLoading = ref(false);
  let currentUrl = '';
  let activeAbort: AbortController | null = null;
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
    activeAbort?.abort();
    activeAbort = null;
    pageLoading.value = false;
  }

  async function loadPage(pdfBytes: Uint8Array, pageIndex: number): Promise<void> {
    activeAbort?.abort();
    const controller = new AbortController();
    activeAbort = controller;
    const seq = ++requestSeq;

    release();
    pageLoading.value = true;

    try {
      const preview = await options.renderPage(pdfBytes, pageIndex, controller.signal);
      if (!preview || controller.signal.aborted || seq !== requestSeq) return;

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
      if (!controller.signal.aborted && seq === requestSeq) {
        const message =
          error instanceof Error && /offline|fetch|import/i.test(error.message)
            ? 'This tool needs a one-time download while online, or use "Download all tools for offline use" in About.'
            : 'Could not render this PDF page locally.';
        options.onError?.(message);
      }
    } finally {
      if (seq === requestSeq) {
        pageLoading.value = false;
      }
      if (activeAbort === controller) {
        activeAbort = null;
      }
    }
  }

  return {
    pageImage,
    pageLoading,
    loadPage,
    release,
    cancel,
  };
}
