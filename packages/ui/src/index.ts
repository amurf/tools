// Shell vs lazy `ui-workbench` chunk split is governed by EXCLUDED_UI_MODULES_RE in apps/web/vite.config.ts.
export { default as ActionExportBar } from './components/ActionExportBar.vue';
export { default as DiagnosticsBanner } from './components/DiagnosticsBanner.vue';
export { default as FileDropzone } from './components/FileDropzone.vue';
export { default as HeavyAssetCue } from './components/HeavyAssetCue.vue';
export { default as InspectorDisclosure } from './components/InspectorDisclosure.vue';
export { default as InspectorPanel } from './components/InspectorPanel.vue';
export {
  default as PdfOverlayCanvas,
  type PdfOverlayPointerAction,
} from './components/PdfOverlayCanvas.vue';
export { default as ProcessingGuardrailStrip } from './components/ProcessingGuardrailStrip.vue';
export { default as QuietFooter } from './components/QuietFooter.vue';
export {
  default as SegmentedControl,
  type SegmentedOption,
} from './components/SegmentedControl.vue';
export { default as ShellLayout } from './components/ShellLayout.vue';
export {
  default as ShortcutsPopover,
  type ShortcutDisplayItem,
} from './components/ShortcutsPopover.vue';
export { default as SignatureCapturePanel } from './components/SignatureCapturePanel.vue';
export {
  default as SignaturePad,
  type SignaturePadInkColor,
  type SignaturePadPoint,
  type SignaturePadStroke,
} from './components/SignaturePad.vue';
export { default as StagePreviewFrame } from './components/StagePreviewFrame.vue';
export { default as StatusPill, type ShellStatus } from './components/StatusPill.vue';
export { default as ToolFeedbackRegion } from './components/ToolFeedbackRegion.vue';
export { default as ToolIntakeStage } from './components/ToolIntakeStage.vue';
export { default as ToolLazyLoader } from './components/ToolLazyLoader.vue';
export { default as UiButton } from './components/UiButton.vue';
export { default as UiInput } from './components/UiInput.vue';
export { default as UiSlider } from './components/UiSlider.vue';
export { default as UiSwitch } from './components/UiSwitch.vue';
export { default as UiTextarea } from './components/UiTextarea.vue';
export { default as UiToast } from './components/UiToast.vue';
export { default as WindowDropVeil } from './components/WindowDropVeil.vue';
export { default as WorkbenchHeader } from './components/WorkbenchHeader.vue';
export * from './composables/useGuardrails.ts';
export * from './composables/useHeavyAssets.ts';
export * from './composables/useKeyboardShortcuts.ts';
export * from './composables/useOverlayHistory.ts';
export * from './composables/usePdfPagePreview.ts';
export * from './composables/useToast.ts';
export * from './composables/useToolSession.ts';
export * from './composables/useWindowFileIntake.ts';
export * from './composables/useWorkbenchBase.ts';
