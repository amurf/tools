export {
  isPngBytes,
  stripPngMetadata,
  stripPngMetadataDetailed,
  type PngMetadataStripResult,
} from './png-metadata.ts';

export {
  canvasToBlob,
  copyTextToClipboard,
  formatByteSize,
  loadHtmlImage,
  releaseCanvas,
  rotateClockwise90,
  rotateNormalizedBox90,
  toExactArrayBuffer,
  type NormalizedBox,
  type QuarterTurnDegrees,
} from './bytes.ts';

export * from './filename.ts';
export * from './zip.ts';

export {
  OVERLAY_HANDLE_TOUCH_SIZE_CSS_PX,
  clampOverlayRect,
  drawOverlaySelectionHandles,
  hitTestOverlayRects,
  moveOverlayRect,
  resizeOverlayRect,
  type OverlayBoxBounds,
  type OverlayHitResult,
  type OverlayHitTarget,
  type OverlayPoint,
  type OverlayRectItem,
  type OverlayViewportSize,
  type ResizeOverlayRectOptions,
} from './overlay-geometry.ts';

export { parsePageRange, type PageRangeResult, type ParsePageRangeOptions } from './page-range.ts';

export {
  SIGNATURE_INK_STYLES,
  TYPED_SIGNATURE_FONT_STACK,
  paintQuadraticBezierStrokes,
  type InkPoint,
  type InkStroke,
  type PaintQuadraticBezierOptions,
  type SignatureInkColor,
  type SignatureInkStyle,
} from './signature.ts';

export { isComposingEvent, isEditableTarget, isPrimaryModifier } from './keyboard.ts';

export {
  TOOLS_NAME,
  TOOLS_ORIGIN,
  TOOLS_REPO_URL,
  TOOLS_ROUTES,
  TOOLS_SPONSORS_URL,
  TOOLS_TAGLINE,
  TOOLS,
  TOOLS_VERSION,
  getRouteTitle,
  getToolById,
  normalizeRoutePath,
  type ToolCategoryId,
  type ToolId,
  type ToolMeta,
} from './tools.ts';

export {
  TOOL_CATEGORIES,
  groupToolsByCategory,
  type ToolCategoryGroup,
  type ToolCategoryMeta,
} from './tool-categories.ts';

export {
  buildDiagnosticsReport,
  buildGitHubIssueUrl,
  collectEnvironmentDiagnostics,
  formatDiagnosticsMarkdown,
  parseBrowserLabel,
  parseOsLabel,
  toFileSizeBucket,
  type DiagnosticsInput,
  type DiagnosticsReport,
  type DiagnosticsToolId,
  type EnvironmentLike,
  type FileSizeBucket,
} from './diagnostics.ts';

export {
  BYTES_PER_MB,
  IOS_MAX_CANVAS_PIXELS,
  MOBILE_EDIT_MAX_EDGE_PX,
  PDF_SIZE_GUARDRAIL_RULE,
  STANDARD_PDF_GUARDRAIL_POLICY,
  createImageMegapixelGuardrailRule,
  createImageSizeGuardrailRule,
  createPdfPagesGuardrailRule,
  detectDeviceProfile,
  evaluateGuardrails,
  type CanvasFatalMode,
  type DeviceProfile,
  type GuardrailFatalFlags,
  type GuardrailInput,
  type GuardrailMetric,
  type GuardrailPolicy,
  type GuardrailResult,
  type GuardrailWarning,
  type SoftGuardrailRule,
} from './guardrails.ts';

export {
  WorkerCodedError,
  WorkerRunnerError,
  bindEphemeralWorkerHandler,
  createEphemeralWorkerRunner,
  type BindEphemeralWorkerOptions,
  type EphemeralWorkerRunner,
  type RunWorkerOptions,
  type WorkerEnvelope,
  type WorkerErrorEventLike,
  type WorkerHandlerContext,
  type WorkerHandlerResult,
  type WorkerLike,
  type WorkerMessageEventLike,
  type WorkerRunnerErrorCode,
  type WorkerScopeLike,
} from './worker-runner.ts';

export {
  DISCARD_UNSAVED_PROMPT,
  createObjectUrlRegistry,
  createToolCleanupController,
  type ManagedWorkerLike,
  type ObjectUrlRegistry,
  type ToolCleanupController,
  type ToolCleanupControllerOptions,
  type UrlApiLike,
} from './object-url-registry.ts';

export {
  HEAVY_ASSET_CACHE_NAME,
  HEAVY_ASSET_MAX_SINGLE_BYTES,
  HEAVY_ASSET_THRESHOLD_BYTES,
  HeavyAssetLoadError,
  TOOL_PAGES_CACHE_NAME,
  cacheValidatedAsset,
  ensureHeavyAssetsCached,
  getHeavyAssetsTotalBytes,
  isHeavyAssetSetCached,
  isValidCachedAssetResponse,
  loadCachedAssetBytes,
  notifyAssetCacheChanged,
  subscribeAssetCacheChanges,
  type CacheValidatedAssetOptions,
  type CacheValidatedAssetResult,
  type EnsureHeavyAssetsOptions,
  type EnsureHeavyAssetsResult,
  type HeavyAssetCacheCheckOptions,
  type HeavyAssetDescriptor,
  type HeavyAssetLoadErrorCode,
  type HeavyAssetLoadState,
  type HeavyAssetProgress,
  type LoadCachedAssetBytesOptions,
} from './heavy-assets.ts';

export {
  OFFLINE_MANIFEST_VERSION,
  parseOfflineAssetsManifest,
  serializeOfflineAssetsManifest,
  type HeavyToolOfflineEntry,
  type OfflineAssetEntry,
  type OfflineAssetsManifest,
  type SerializedOfflineAssetsManifestV3,
  type SerializedOfflineToolEntryV3,
  type StandardOfflineTier,
  type ToolOfflineEntry,
} from './offline-manifest-schema.ts';
