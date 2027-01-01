import { computed, ref, shallowRef } from 'vue';
import {
  STANDARD_PDF_GUARDRAIL_POLICY,
  clampNumber,
  formatByteSize,
  isPdfEngineError,
  isPdfFile,
  loadHtmlImage,
  nextLocalId,
  toExactArrayBuffer,
} from '@tools/core';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type {
  PdfFlattenMode,
  PdfPageStamp,
  RenderedSignatureAsset,
  SignatureInkColor,
} from '@tools/engine-pdf';
import {
  cmdKeyShortcut,
  escapeKeyShortcut,
  plainKeyShortcut,
  useKeyboardShortcuts,
  usePdfOverlayEditor,
  useWorkbenchBase,
  type SegmentedOption,
  type ShortcutDefinition,
  type ShortcutDisplayItem,
} from '@tools/ui';
import { drawSignStageCanvas } from './sign-canvas.ts';
import {
  STAMP_OVERLAY_BOUNDS,
  buildSignedFilename,
  createCenteredStampRect,
  type PlacedStamp,
  type SessionStampAsset,
} from './sign-types.ts';

export const NON_PKI_DISCLOSURE =
  'Visual ink signature for everyday forms — not a cryptographic PKI/eIDAS digital certificate signature.';

export const SIGN_SHORTCUTS: readonly ShortcutDisplayItem[] = [
  { keys: '← / →', label: 'Previous / next page' },
  { keys: '⌘/Ctrl + Z', label: 'Undo placement' },
  { keys: '⌘/Ctrl + ⇧ + Z', label: 'Redo placement' },
  { keys: 'Delete', label: 'Remove selected stamp' },
  { keys: '⌘/Ctrl + S', label: 'Export signed PDF' },
  { keys: 'Esc', label: 'Deselect stamp / close menu' },
  { keys: '?', label: 'Toggle shortcuts' },
];

export const SIGN_FLATTEN_OPTIONS: readonly SegmentedOption[] = [
  { value: 'signed-pages', label: 'Signed' },
  { value: 'all-pages', label: 'All' },
  { value: 'none', label: 'Vector' },
];

export interface LoadedSignDocument {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly size: number;
  readonly pageCount: number;
  readonly signatureCount: number;
}

const FLATTEN_HINTS: Record<PdfFlattenMode, string> = {
  'signed-pages':
    'Rasterizes only signed pages (180 DPI) so signatures cannot be lifted; unsigned pages stay vector.',
  'all-pages': "Flattens every page into an image so text and signatures can't be edited.",
  none: 'Keeps all pages vector with embedded signature images and selectable text.',
};

const loadPdfEngine = (): Promise<typeof PdfEngineNs> => import('@tools/engine-pdf');

export function useSignWorkbench() {
  const doc = shallowRef<LoadedSignDocument | null>(null);
  const sessionAssets = ref<SessionStampAsset[]>([]);
  const stampImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
  const flattenMode = ref<PdfFlattenMode>('signed-pages');
  const stripMetadata = ref(true);
  const showAdvanced = ref(false);

  const base = useWorkbenchBase({
    toolId: 'sign',
    guardrailPolicy: STANDARD_PDF_GUARDRAIL_POLICY,
    defaultErrorCode: 'SIGN_ERROR',
    intake: {
      multiple: false,
      canDropFiles: () => !doc.value && !base.processing.value,
      onDropFiles: (files) => {
        void handlePdfFiles(files);
      },
    },
  });

  const editor = usePdfOverlayEditor<PlacedStamp>({
    urls: base.session.urls,
    document: () => doc.value,
    bounds: STAMP_OVERLAY_BOUNDS,
    renderPage: async (bytes, pageNumber, signal) =>
      (await loadPdfEngine()).renderPdfPageToBlob(bytes, pageNumber, {
        maxWidthPx: 1120,
        background: '#ffffff',
        mime: 'image/png',
        signal,
      }),
    getDragSpec: (stamp) => ({
      aspectRatio: stamp.aspectRatio,
      lockAspect: stamp.kind === 'image',
    }),
    onMutate: (reason) => {
      base.clearExport();
      if (reason !== 'undo' && reason !== 'redo') base.session.markDirty();
    },
    onRenderError: (msg) => base.setError(msg, 'PDF_RENDER_FAILED'),
  });

  const signedPageCount = computed(() => new Set(editor.items.value.map((s) => s.pageIndex)).size);
  const exportButtonLabel = computed(() =>
    base.processing.value
      ? 'Exporting…'
      : flattenMode.value === 'none'
        ? 'Export signed PDF'
        : 'Export flattened PDF',
  );
  const flattenHint = computed(() => FLATTEN_HINTS[flattenMode.value]);
  const headerMeta = computed(() => {
    const d = doc.value;
    if (!d) return '';
    const sc = editor.items.value.length;
    return `${d.name} · ${formatByteSize(d.size)} · ${d.pageCount} ${d.pageCount === 1 ? 'page' : 'pages'} · ${sc} stamp${sc === 1 ? '' : 's'}`;
  });
  const canvasAriaLabel = computed(
    () =>
      `PDF page ${editor.currentPageNumber.value} signing canvas with ${editor.currentPageItems.value.length} placed stamp${editor.currentPageItems.value.length === 1 ? '' : 's'}`,
  );
  const stampImageCount = computed(() => stampImageMap.value.size);

  function setFlattenMode(next: string): void {
    if (next === 'signed-pages' || next === 'all-pages' || next === 'none')
      flattenMode.value = next;
  }

  function wipeAllState(): void {
    doc.value = null;
    editor.reset();
    sessionAssets.value = [];
    stampImageMap.value = new Map();
    base.resetBase();
  }

  async function handlePdfFiles(files: File[]): Promise<void> {
    const file = files[0];
    if (!file) return;
    base.clearError();
    if (!isPdfFile(file)) {
      base.setError('Please choose a local .pdf document.', 'UNSUPPORTED_FILE');
      return;
    }
    base.processing.value = true;
    base.processingProgress.value = null;
    base.statusLabel.value = 'Inspecting PDF locally…';
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await (await loadPdfEngine()).inspectPdfDocument(bytes);
      if (info.pageCount <= 0) {
        base.setError('This PDF contains no pages to sign.', 'EMPTY_PDF');
        return;
      }
      wipeAllState();
      doc.value = {
        bytes,
        name: file.name,
        size: file.size,
        pageCount: info.pageCount,
        signatureCount: info.signatures.signatureCount,
      };
      base.guardrails.evaluate({ totalBytes: file.size, pageCount: info.pageCount });
      base.session.markDirty();
      await editor.renderCurrentPage();
    } catch (error: unknown) {
      const encrypted = isPdfEngineError(error) && error.code === 'ENCRYPTED_PDF';
      base.setError(
        encrypted
          ? 'This PDF is password-protected or encrypted. Remove password protection before signing it locally.'
          : 'Could not open this PDF. Confirm it is a valid, unencrypted PDF document.',
        encrypted ? 'ENCRYPTED_PDF' : 'PDF_LOAD_FAILED',
        !encrypted,
      );
    } finally {
      base.processing.value = false;
    }
  }

  function placeAsset(asset: SessionStampAsset): void {
    const img = editor.pageImage.value;
    const pageAspect =
      img && img.naturalWidth > 0 && img.naturalHeight > 0
        ? img.naturalWidth / img.naturalHeight
        : 0.75;
    editor.addItem({
      id: nextLocalId('placed'),
      assetId: asset.id,
      kind: asset.kind,
      label: asset.label,
      pageIndex: editor.currentPageIndex.value,
      rect: createCenteredStampRect(
        asset.aspectRatio,
        pageAspect,
        editor.currentPageItems.value.length,
        asset.kind === 'text' ? 0.24 : 0.3,
      ),
      aspectRatio: asset.aspectRatio,
      text: asset.kind === 'text' ? asset.text : undefined,
      inkColor: asset.kind === 'text' ? asset.inkColor : undefined,
    });
    base.mobileInspectorOpen.value = false;
  }

  function addAndPlaceAsset(entry: SessionStampAsset, toastMsg: string): void {
    sessionAssets.value = [...sessionAssets.value, entry];
    placeAsset(entry);
    base.toast.show(toastMsg, 'success');
  }

  async function onCreateImageAsset(payload: {
    readonly source: 'draw' | 'type' | 'upload';
    readonly label: string;
    readonly asset: RenderedSignatureAsset;
  }): Promise<void> {
    const previewUrl = base.session.urls.create(
      new Blob([toExactArrayBuffer(payload.asset.bytes)], { type: 'image/png' }),
    );
    const img = await loadHtmlImage(previewUrl);
    const id = nextLocalId('asset');
    if (img) stampImageMap.value = new Map(stampImageMap.value).set(id, img);
    addAndPlaceAsset(
      {
        id,
        kind: 'image',
        label: payload.label,
        source: payload.source,
        bytes: payload.asset.bytes,
        mime: 'image/png',
        previewUrl,
        aspectRatio: payload.asset.aspectRatio,
      },
      `${payload.label} placed on page ${editor.currentPageNumber.value}.`,
    );
  }

  function onCreateTextAsset(payload: {
    readonly label: string;
    readonly text: string;
    readonly inkColor: SignatureInkColor;
  }): void {
    addAndPlaceAsset(
      {
        id: nextLocalId('asset'),
        kind: 'text',
        label: payload.label,
        text: payload.text,
        inkColor: payload.inkColor,
        aspectRatio: clampNumber(payload.text.length * 0.52, 2.4, 8),
      },
      `Placed "${payload.text}" on page ${editor.currentPageNumber.value}.`,
    );
  }

  function onPlaceExistingAsset(assetId: string): void {
    const asset = sessionAssets.value.find((e) => e.id === assetId);
    if (asset) placeAsset(asset);
  }

  async function exportSignedPdf(): Promise<void> {
    const d = doc.value;
    if (!d || base.processing.value || base.guardrails.isBlocked.value) return;
    base.clearError();
    base.processing.value = true;
    base.processingProgress.value = 0;
    base.statusLabel.value =
      flattenMode.value === 'none'
        ? 'Stamping PDF locally…'
        : 'Stamping and flattening PDF locally…';

    const signal = base.beginOp();
    try {
      const engine = await loadPdfEngine();
      const assetsById = new Map(sessionAssets.value.map((a) => [a.id, a]));
      const engineStamps: PdfPageStamp[] = editor.items.value.flatMap((p) => {
        const a = assetsById.get(p.assetId);
        if (!a) return [];
        const common = { id: p.id, pageIndex: p.pageIndex, rect: p.rect };
        return [
          a.kind === 'image'
            ? { ...common, kind: 'image' as const, imageBytes: a.bytes, mime: a.mime }
            : {
                ...common,
                kind: 'text' as const,
                text: a.text,
                colorRgb: engine.SIGNATURE_INK_STYLES[a.inkColor].rgb,
              },
        ];
      });

      const outBytes = await engine.applyStampsAndExportPdf(d.bytes, engineStamps, {
        flattenMode: flattenMode.value,
        stripMetadata: stripMetadata.value,
        isMobile: base.guardrails.device.isMobile,
        rasterDpi: 180,
        onProgress: (pct) => {
          base.processingProgress.value = pct;
        },
        shouldCancel: () => base.isAborted(signal),
        signal,
      });
      if (base.isAborted(signal)) return;

      const outName = buildSignedFilename(d.name);
      base.setExport(
        new Blob([toExactArrayBuffer(outBytes)], { type: 'application/pdf' }),
        outName,
      );
      base.session.markClean();
      base.toast.show(`Downloaded ${outName} (${formatByteSize(outBytes.byteLength)})`, 'success');
    } catch (error: unknown) {
      if (!base.isAborted(signal)) {
        const offline = error instanceof Error && /offline|fetch|import/i.test(error.message);
        base.setError(
          offline
            ? 'Offline PDF engine asset is uncached. Connect once or warm up tools in About.'
            : 'Could not export signed PDF locally.',
          'PDF_EXPORT_FAILED',
        );
      }
    } finally {
      base.processing.value = false;
      base.processingProgress.value = null;
    }
  }

  function cancelProcessing(): void {
    base.requestCancel();
    base.processing.value = false;
    base.processingProgress.value = null;
    base.toast.show('Export cancelled.', 'default');
  }

  function drawSignCanvas(canvas: HTMLCanvasElement, pageImage: HTMLImageElement): void {
    drawSignStageCanvas({
      canvas,
      pageImage,
      pageStamps: editor.currentPageItems.value,
      selectedStampId: editor.selectedId.value,
      stampImages: stampImageMap.value,
    });
  }

  base.session.onDispose(wipeAllState);

  useKeyboardShortcuts(() => {
    const selId = editor.selectedId.value;
    const d = doc.value;
    const defs: ShortcutDefinition[] = [];
    if (base.showShortcuts.value || base.mobileInspectorOpen.value || selId) {
      defs.push(
        escapeKeyShortcut(() => {
          if (base.showShortcuts.value) base.showShortcuts.value = false;
          else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
          else editor.select(null);
        }, 'Deselect stamp or close overlays'),
      );
    }
    if (d) {
      defs.push(
        base.shortcutsToggleDef(),
        cmdKeyShortcut('sign-undo', 'z', 'Undo placement', () => editor.undo()),
        cmdKeyShortcut('sign-redo', 'z', 'Redo placement', () => editor.redo(), { shift: true }),
        cmdKeyShortcut('sign-export', 's', 'Export signed PDF', () => {
          if (!base.processing.value && !base.guardrails.isBlocked.value) void exportSignedPdf();
        }),
      );
      if (editor.canGoPrev.value) {
        defs.push(
          plainKeyShortcut('sign-ArrowLeft', 'ArrowLeft', 'Change page', () =>
            editor.goToPage(editor.currentPageIndex.value - 1),
          ),
        );
      }
      if (editor.canGoNext.value) {
        defs.push(
          plainKeyShortcut('sign-ArrowRight', 'ArrowRight', 'Change page', () =>
            editor.goToPage(editor.currentPageIndex.value + 1),
          ),
        );
      }
    }
    if (selId) {
      for (const k of ['Delete', 'Backspace']) {
        defs.push(
          plainKeyShortcut(`sign-${k}`, k, 'Delete selected stamp', () => editor.deleteSelected()),
        );
      }
    }
    return defs;
  });

  return {
    ...base,
    doc,
    editor,
    sessionAssets,
    flattenMode,
    stripMetadata,
    showAdvanced,
    headerMeta,
    signedPageCount,
    exportButtonLabel,
    flattenHint,
    canvasAriaLabel,
    stampImageCount,
    drawSignCanvas,
    setFlattenMode,
    handlePdfFiles,
    onCreateImageAsset,
    onCreateTextAsset,
    onPlaceExistingAsset,
    exportSignedPdf,
    cancelProcessing,
    wipeAllState,
  };
}

export type SignWorkbenchController = ReturnType<typeof useSignWorkbench>;
