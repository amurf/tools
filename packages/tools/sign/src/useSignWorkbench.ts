import { computed, ref, shallowRef, watch } from 'vue';
import {
  STANDARD_PDF_GUARDRAIL_POLICY,
  clampNumber,
  formatByteSize,
  isPdfEngineError,
  isPdfFile,
  loadHtmlImage,
  nextLocalId,
  toExactArrayBuffer,
  type NormalizedBox,
  type OverlayPoint,
  type OverlayViewportSize,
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
  useOverlayHistory,
  usePdfPagePreview,
  useWorkbenchBase,
  type PdfOverlayPointerAction,
  type SegmentedOption,
  type ShortcutDefinition,
  type ShortcutDisplayItem,
} from '@tools/ui';
import { drawSignStageCanvas } from './sign-canvas.ts';
import {
  buildSignedFilename,
  createCenteredStampRect,
  hitTestPageStamps,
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

const cloneStamps = (list: readonly PlacedStamp[]): PlacedStamp[] =>
  list.map((s) => ({ ...s, rect: { ...s.rect } }));
const loadPdfEngine = (): Promise<typeof PdfEngineNs> => import('@tools/engine-pdf');

export function useSignWorkbench() {
  const doc = shallowRef<LoadedSignDocument | null>(null);
  const currentPageIndex = ref(0);
  const sessionAssets = ref<SessionStampAsset[]>([]);
  const stampImageMap = shallowRef<Map<string, HTMLImageElement>>(new Map());
  const selectedStampId = ref<string | null>(null);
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

  const preview = usePdfPagePreview({
    urls: base.session.urls,
    renderPage: async (bytes, idx, signal) =>
      (await loadPdfEngine()).renderPdfPageToBlob(bytes, idx + 1, {
        maxWidthPx: 1120,
        background: '#ffffff',
        mime: 'image/png',
        signal,
      }),
    onError: (msg) => base.setError(msg, 'PDF_RENDER_FAILED'),
  });
  const history = useOverlayHistory<PlacedStamp>({ clone: cloneStamps });
  const placedStamps = history.items;

  const currentPageStamps = computed(() =>
    placedStamps.value.filter((s) => s.pageIndex === currentPageIndex.value),
  );
  const selectedStamp = computed(
    () => placedStamps.value.find((s) => s.id === selectedStampId.value) ?? null,
  );
  const signedPageCount = computed(() => new Set(placedStamps.value.map((s) => s.pageIndex)).size);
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
    const sc = placedStamps.value.length;
    return `${d.name} · ${formatByteSize(d.size)} · ${d.pageCount} ${d.pageCount === 1 ? 'page' : 'pages'} · ${sc} stamp${sc === 1 ? '' : 's'}`;
  });

  function setFlattenMode(next: string): void {
    if (next === 'signed-pages' || next === 'all-pages' || next === 'none')
      flattenMode.value = next;
  }

  function stepHistory(dir: 'undo' | 'redo'): void {
    if (!(dir === 'undo' ? history.undo() : history.redo())) return;
    if (selectedStampId.value && !placedStamps.value.some((s) => s.id === selectedStampId.value)) {
      selectedStampId.value = null;
    }
    base.clearExport();
  }
  const undo = () => stepHistory('undo');
  const redo = () => stepHistory('redo');

  const renderCurrentPage = async () => {
    if (doc.value) await preview.loadPage(doc.value.bytes, currentPageIndex.value);
  };

  function wipeAllState(): void {
    preview.cancel();
    preview.release();
    doc.value = null;
    currentPageIndex.value = 0;
    sessionAssets.value = [];
    stampImageMap.value = new Map();
    history.reset();
    selectedStampId.value = null;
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
      await renderCurrentPage();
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
    history.pushSnapshot(placedStamps.value);
    const img = preview.pageImage.value;
    const pageAspect =
      img && img.naturalWidth > 0 && img.naturalHeight > 0
        ? img.naturalWidth / img.naturalHeight
        : 0.75;
    const placed: PlacedStamp = {
      id: nextLocalId('placed'),
      assetId: asset.id,
      kind: asset.kind,
      label: asset.label,
      pageIndex: currentPageIndex.value,
      rect: createCenteredStampRect(
        asset.aspectRatio,
        pageAspect,
        currentPageStamps.value.length,
        asset.kind === 'text' ? 0.24 : 0.3,
      ),
      aspectRatio: asset.aspectRatio,
      text: asset.kind === 'text' ? asset.text : undefined,
      inkColor: asset.kind === 'text' ? asset.inkColor : undefined,
    };
    placedStamps.value = [...placedStamps.value, placed];
    selectedStampId.value = placed.id;
    base.clearExport();
    base.session.markDirty();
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
      `${payload.label} placed on page ${currentPageIndex.value + 1}.`,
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
      `Placed "${payload.text}" on page ${currentPageIndex.value + 1}.`,
    );
  }

  function onPlaceExistingAsset(assetId: string): void {
    const asset = sessionAssets.value.find((e) => e.id === assetId);
    if (asset) placeAsset(asset);
  }

  function updateStampRect(
    payload: { readonly id: string; readonly rect: NormalizedBox },
    commit: boolean,
  ): void {
    if (commit) history.commitDrag();
    else history.beginDrag();
    placedStamps.value = placedStamps.value.map((s) =>
      s.id === payload.id ? { ...s, rect: payload.rect } : s,
    );
    if (commit) {
      base.clearExport();
      base.session.markDirty();
    }
  }

  function deleteStampById(stampId: string): void {
    if (!placedStamps.value.some((s) => s.id === stampId)) return;
    history.pushSnapshot(placedStamps.value);
    placedStamps.value = placedStamps.value.filter((s) => s.id !== stampId);
    if (selectedStampId.value === stampId) selectedStampId.value = null;
    base.clearExport();
    base.session.markDirty();
  }

  function goToPage(nextIndex: number): void {
    if (!doc.value) return;
    const clamped = clampNumber(nextIndex, 0, doc.value.pageCount - 1);
    if (clamped === currentPageIndex.value) return;
    currentPageIndex.value = clamped;
    selectedStampId.value = null;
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
      const engineStamps: PdfPageStamp[] = placedStamps.value.flatMap((p) => {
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

  watch(currentPageIndex, () => {
    if (doc.value) void renderCurrentPage();
  });
  base.session.onDispose(wipeAllState);

  useKeyboardShortcuts(() => {
    const selId = selectedStampId.value;
    const d = doc.value;
    const defs: ShortcutDefinition[] = [];
    if (base.showShortcuts.value || base.mobileInspectorOpen.value || selId) {
      defs.push(
        escapeKeyShortcut(() => {
          if (base.showShortcuts.value) base.showShortcuts.value = false;
          else if (base.mobileInspectorOpen.value) base.mobileInspectorOpen.value = false;
          else selectedStampId.value = null;
        }, 'Deselect stamp or close overlays'),
      );
    }
    if (d) {
      defs.push(
        base.shortcutsToggleDef(),
        cmdKeyShortcut('sign-undo', 'z', 'Undo placement', undo),
        cmdKeyShortcut('sign-redo', 'z', 'Redo placement', redo, { shift: true }),
        cmdKeyShortcut('sign-export', 's', 'Export signed PDF', () => {
          if (!base.processing.value && !base.guardrails.isBlocked.value) void exportSignedPdf();
        }),
      );
      for (const [key, dir] of [
        ['ArrowLeft', -1],
        ['ArrowRight', 1],
      ] as const) {
        if (dir < 0 ? currentPageIndex.value > 0 : currentPageIndex.value < d.pageCount - 1) {
          defs.push(
            plainKeyShortcut(`sign-${key}`, key, 'Change page', () =>
              goToPage(currentPageIndex.value + dir),
            ),
          );
        }
      }
    }
    if (selId) {
      for (const k of ['Delete', 'Backspace']) {
        defs.push(
          plainKeyShortcut(`sign-${k}`, k, 'Delete selected stamp', () => deleteStampById(selId)),
        );
      }
    }
    return defs;
  });

  const canvasAriaLabel = computed(
    () =>
      `PDF page ${currentPageIndex.value + 1} signing canvas with ${currentPageStamps.value.length} placed stamp${currentPageStamps.value.length === 1 ? '' : 's'}`,
  );
  const canvasRenderKey = computed(
    () => [currentPageStamps.value, selectedStampId.value, stampImageMap.value.size] as const,
  );

  function drawSignCanvas(canvas: HTMLCanvasElement, pageImage: HTMLImageElement): void {
    drawSignStageCanvas({
      canvas,
      pageImage,
      pageStamps: currentPageStamps.value,
      selectedStampId: selectedStampId.value,
      stampImages: stampImageMap.value,
    });
  }

  function handleSignPointerDown(
    point: OverlayPoint,
    viewport: OverlayViewportSize,
  ): PdfOverlayPointerAction {
    const hit = hitTestPageStamps(currentPageStamps.value, selectedStampId.value, point, viewport);
    if (!hit) {
      selectedStampId.value = null;
    } else if (hit.target === 'delete') {
      deleteStampById(hit.stampId);
    } else {
      const stamp = currentPageStamps.value.find((e) => e.id === hit.stampId);
      if (stamp) {
        selectedStampId.value = stamp.id;
        return {
          kind: 'drag',
          mode: hit.target,
          id: stamp.id,
          startRect: stamp.rect,
          aspectRatio: stamp.aspectRatio,
          lockAspect: stamp.kind === 'image',
        };
      }
    }
    return { kind: 'handled' };
  }

  return {
    ...base,
    doc,
    preview,
    history,
    currentPageIndex,
    sessionAssets,
    selectedStamp,
    flattenMode,
    stripMetadata,
    showAdvanced,
    headerMeta,
    signedPageCount,
    exportButtonLabel,
    flattenHint,
    canvasAriaLabel,
    canvasRenderKey,
    drawSignCanvas,
    handleSignPointerDown,
    setFlattenMode,
    undo,
    redo,
    handlePdfFiles,
    onCreateImageAsset,
    onCreateTextAsset,
    onPlaceExistingAsset,
    updateStampRect,
    deleteStampById,
    goToPage,
    exportSignedPdf,
    cancelProcessing,
    wipeAllState,
  };
}

export type SignWorkbenchController = ReturnType<typeof useSignWorkbench>;
