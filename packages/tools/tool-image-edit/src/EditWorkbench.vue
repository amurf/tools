<script setup lang="ts">
import '@suite/ui/styles/workbench.css';
import { computed, ref, shallowRef } from 'vue';
import {
  detectDeviceProfile,
  evaluateGuardrails,
  getToolById,
  type GuardrailWarning,
} from '@suite/core';
import {
  ActionExportBar,
  DiagnosticsBanner,
  FileDropzone,
  InspectorPanel,
  isPrimaryModifier,
  ProcessingGuardrailStrip,
  ShortcutsPopover,
  SuiteButton,
  SuiteToast,
  useKeyboardShortcuts,
  useToolSession,
  type ShortcutDisplayItem,
} from '@suite/ui';
import { inspectImageMetadata, type InspectedMetadata } from './exif-inspector.ts';
import { stripImageMetadataLossless } from './metadata-stripper.ts';

const tool = getToolById('edit');
const session = useToolSession();

const shortcutsList: readonly ShortcutDisplayItem[] = [
  { keys: '⌘/Ctrl + V', label: 'Paste image from clipboard' },
  { keys: '⌘/Ctrl + S', label: 'Export cleaned image' },
  { keys: 'Esc', label: 'Close sheet / popover' },
  { keys: '?', label: 'Toggle shortcuts' },
];

const sourceFile = shallowRef<File | null>(null);
const previewUrl = ref('');
const naturalWidth = ref(0);
const naturalHeight = ref(0);
const metadata = ref<InspectedMetadata | null>(null);
const inspecting = ref(false);

const strippedUrl = ref('');
const strippedName = ref('');
const strippedFile = shallowRef<File | null>(null);
const strippedSummary = ref('');

const mobileInspectorOpen = ref(false);
const showShortcuts = ref(false);
const guardrailWarnings = ref<readonly GuardrailWarning[]>([]);
const guardrailAccepted = ref(false);
const fatalGuardrailMessage = ref('');
const errorMessage = ref('');
const showDiagnostics = ref(false);
const toastMessage = ref('');

const downloadAnchorRef = shallowRef<HTMLAnchorElement | null>(null);

const blockedByGuardrail = computed(
  () =>
    Boolean(fatalGuardrailMessage.value) ||
    (guardrailWarnings.value.length > 0 && !guardrailAccepted.value),
);

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildCleanFilename(original: string): string {
  const dot = original.lastIndexOf('.');
  if (dot > 0) {
    return `${original.slice(0, dot)}-clean${original.slice(dot)}`;
  }
  return `${original || 'image'}-clean`;
}

function clearExport(): void {
  if (strippedUrl.value) {
    session.urls.revoke(strippedUrl.value);
    strippedUrl.value = '';
  }
  strippedName.value = '';
  strippedFile.value = null;
  strippedSummary.value = '';
}

function readDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener(
      'load',
      () => resolve({ width: img.naturalWidth, height: img.naturalHeight }),
      { once: true },
    );
    img.addEventListener('error', () => resolve({ width: 0, height: 0 }), { once: true });
    img.src = url;
  });
}

async function handleFilesPicked(files: File[]): Promise<void> {
  const file = files[0];
  if (!file) return;

  handleReset();
  sourceFile.value = file;
  previewUrl.value = session.urls.create(file);

  const dims = await readDimensions(previewUrl.value);
  naturalWidth.value = dims.width;
  naturalHeight.value = dims.height;

  const check = evaluateGuardrails({
    toolId: 'edit',
    device: detectDeviceProfile(),
    totalBytes: file.size,
    imageWidth: dims.width,
    imageHeight: dims.height,
    isLosslessMetadataOnly: true,
  });
  guardrailWarnings.value = check.softWarnings;
  guardrailAccepted.value = !check.hasSoftWarning;
  if (check.fatalFlags.exceedsLosslessBypassLimit) {
    fatalGuardrailMessage.value = 'Image exceeds the 50 MB lossless metadata-strip limit.';
  }

  inspecting.value = true;
  try {
    metadata.value = await inspectImageMetadata(file);
  } catch {
    metadata.value = { hasMetadata: false, hasGps: false, entries: [] };
  } finally {
    inspecting.value = false;
  }
}

async function handleLosslessStrip(): Promise<void> {
  const file = sourceFile.value;
  if (!file || blockedByGuardrail.value) return;

  errorMessage.value = '';
  showDiagnostics.value = false;
  clearExport();

  try {
    const raw = new Uint8Array(await file.arrayBuffer());
    const stripped = stripImageMetadataLossless(raw);
    const exactCopy = new Uint8Array(stripped.bytes.byteLength);
    exactCopy.set(stripped.bytes);
    const mime = file.type || 'application/octet-stream';
    const blob = new Blob([exactCopy.buffer], { type: mime });
    const outName = buildCleanFilename(file.name);

    strippedUrl.value = session.urls.create(blob);
    strippedName.value = outName;
    strippedFile.value = new File([blob], outName, { type: mime });
    strippedSummary.value =
      stripped.strippedBytes > 0
        ? `Losslessly removed ${formatSize(stripped.strippedBytes)} (${stripped.strippedSegments.join(', ')}) — pixels untouched.`
        : 'No removable EXIF/XMP/text chunks detected — verified clean without re-encoding.';
    toastMessage.value = 'Metadata stripped losslessly.';
  } catch {
    errorMessage.value = 'Could not strip image metadata locally.';
    showDiagnostics.value = true;
  }
}

function handleReset(): void {
  clearExport();
  if (previewUrl.value) {
    session.urls.revoke(previewUrl.value);
    previewUrl.value = '';
  }
  sourceFile.value = null;
  naturalWidth.value = 0;
  naturalHeight.value = 0;
  metadata.value = null;
  guardrailWarnings.value = [];
  guardrailAccepted.value = false;
  fatalGuardrailMessage.value = '';
  errorMessage.value = '';
  showDiagnostics.value = false;
  session.urls.revokeAll();
  session.markClean();
}

useKeyboardShortcuts(() => [
  {
    id: 'toggle-shortcuts',
    keys: '?',
    label: 'Toggle shortcuts',
    match: (e) => e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey,
    handler: () => {
      showShortcuts.value = !showShortcuts.value;
    },
  },
  {
    id: 'save-clean',
    keys: '⌘S',
    label: 'Export cleaned image',
    allowInInput: true,
    match: (e) => isPrimaryModifier(e) && e.key.toLowerCase() === 's',
    handler: () => {
      if (strippedUrl.value && downloadAnchorRef.value) {
        downloadAnchorRef.value.click();
      } else {
        void handleLosslessStrip();
      }
    },
  },
  {
    id: 'escape',
    keys: 'Esc',
    label: 'Close sheet / popover',
    allowInInput: true,
    match: (e) => e.key === 'Escape',
    handler: () => {
      if (showShortcuts.value) showShortcuts.value = false;
      else if (mobileInspectorOpen.value) mobileInspectorOpen.value = false;
    },
  },
]);
</script>

<template>
  <!-- STAGE 1: Centered focal dropzone + clipboard paste -->
  <section
    v-if="!sourceFile"
    class="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center py-8"
  >
    <header class="mb-6 text-center">
      <h1 class="text-xl font-medium tracking-tight text-ink">
        {{ tool.name }}
      </h1>
      <p class="mt-2 text-sm leading-relaxed text-ink-secondary">
        {{ tool.summary }}
      </p>
    </header>

    <FileDropzone
      title="Drop, pick, or paste (⌘/Ctrl+V) an image"
      description="Inspect EXIF/GPS metadata and strip it losslessly without re-encoding pixels."
      formats="PNG, JPEG, WebP"
      accept="image/png,image/jpeg,image/webp"
      enable-paste
      button-label="Choose image"
      @files="handleFilesPicked"
    />
  </section>

  <!-- STAGE 2: Single-image workbench + EXIF Inspector -->
  <section v-else class="flex w-full flex-1 flex-col gap-4 py-2">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-lg font-medium tracking-tight text-ink">
          {{ tool.name }}
        </h1>
        <p class="mt-0.5 font-mono text-xs text-ink-secondary">
          {{ sourceFile.name }} · {{ formatSize(sourceFile.size) }}
          <span v-if="naturalWidth > 0"> · {{ naturalWidth }}×{{ naturalHeight }} px</span>
        </p>
      </div>

      <div class="flex items-center gap-2">
        <SuiteButton
          variant="outline"
          compact
          class="md:hidden"
          @click="mobileInspectorOpen = true"
        >
          Metadata &amp; Export
        </SuiteButton>
        <ShortcutsPopover
          :open="showShortcuts"
          :shortcuts="shortcutsList"
          @toggle="showShortcuts = !showShortcuts"
          @close="showShortcuts = false"
        />
      </div>
    </header>

    <ProcessingGuardrailStrip
      :warnings="guardrailWarnings"
      :override-accepted="guardrailAccepted"
      :fatal-message="fatalGuardrailMessage"
      @override="guardrailAccepted = true"
    />

    <div
      v-if="errorMessage"
      role="alert"
      class="rounded-md border border-danger bg-surface-subtle px-3.5 py-2.5 text-xs font-medium text-danger"
    >
      {{ errorMessage }}
    </div>

    <div v-if="showDiagnostics">
      <DiagnosticsBanner
        variant="error"
        :input="{
          toolId: 'edit',
          errorCode: 'EDIT_METADATA_FAILED',
          message: errorMessage,
          fileMime: sourceFile.type,
          fileSizeBytes: sourceFile.size,
        }"
        @dismiss="showDiagnostics = false"
      />
    </div>

    <div class="flex flex-1 flex-col gap-4 md:flex-row">
      <!-- Image preview stage -->
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <div
          class="suite-checker-backdrop flex min-h-72 flex-1 items-center justify-center overflow-auto rounded-lg border border-border p-4"
        >
          <img
            :src="previewUrl"
            :alt="sourceFile.name"
            class="max-h-[60dvh] max-w-full rounded border border-border/60 object-contain"
          />
        </div>

        <div
          v-if="strippedSummary"
          role="status"
          class="rounded-md border border-success bg-surface px-3.5 py-2.5 text-xs text-ink"
        >
          <p class="font-medium text-success">{{ strippedSummary }}</p>
        </div>

        <div class="sticky bottom-0 z-20 rounded-lg border border-border bg-surface p-3">
          <ActionExportBar
            :download-url="strippedUrl"
            :download-name="strippedName"
            :download-label="strippedName ? `Download ${strippedName}` : 'Download'"
            :share-file="strippedFile"
            clear-label="Clear"
            @clear="handleReset"
          >
            <SuiteButton
              variant="primary"
              :disabled="blockedByGuardrail"
              @click="handleLosslessStrip"
            >
              Strip metadata losslessly
            </SuiteButton>
          </ActionExportBar>
          <a
            v-if="strippedUrl"
            ref="downloadAnchorRef"
            :href="strippedUrl"
            :download="strippedName"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
          >
            Hidden export download
          </a>
        </div>
      </div>

      <!-- EXIF & GPS Inspector -->
      <InspectorPanel v-model:mobile-open="mobileInspectorOpen" title="EXIF & Privacy" collapsible>
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-ink">Detected metadata</span>
            <span
              v-if="metadata?.hasGps"
              class="rounded border border-warning px-1.5 py-0.5 font-mono text-[10px] font-medium text-warning"
            >
              GPS FOUND
            </span>
          </div>

          <p v-if="inspecting" class="text-xs text-ink-secondary">Inspecting EXIF &amp; XMP…</p>

          <dl
            v-else-if="metadata && metadata.entries.length > 0"
            class="divide-y divide-border rounded-md border border-border bg-surface-subtle text-xs"
          >
            <div
              v-for="entry in metadata.entries"
              :key="entry.label"
              class="flex items-baseline justify-between gap-2 px-3 py-2"
            >
              <dt class="shrink-0 text-ink-secondary">{{ entry.label }}</dt>
              <dd
                class="truncate text-right font-mono"
                :class="entry.sensitive ? 'font-medium text-warning' : 'text-ink'"
              >
                {{ entry.value }}
              </dd>
            </div>
          </dl>

          <p
            v-else
            class="rounded-md border border-border bg-surface-subtle p-3 text-xs text-ink-secondary"
          >
            No EXIF or GPS metadata detected in this image.
          </p>

          <p class="text-xs leading-relaxed text-ink-muted">
            Lossless stripping removes JPEG EXIF/XMP/IPTC/COM and PNG text/EXIF chunks directly from
            file bytes without touching pixels.
          </p>
        </div>
      </InspectorPanel>
    </div>

    <SuiteToast :message="toastMessage" tone="success" @dismiss="toastMessage = ''" />
  </section>
</template>
