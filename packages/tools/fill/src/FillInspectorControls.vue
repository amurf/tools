<script setup lang="ts">
import { computed, useId } from 'vue';
import type * as PdfEngineNs from '@tools/engine-pdf';
import type { RenderedSignatureAsset, SignatureInkColor } from '@tools/engine-pdf';
import {
  InspectorDisclosure,
  SegmentedControl,
  SignatureCapturePanel,
  UiButton,
  UiInput,
  UiSlider,
  UiSwitch,
  UiTextarea,
  type SegmentedOption,
  type SignaturePadStroke,
} from '@tools/ui';
import type { AcroFormFieldDescriptor, FillFontWeight, TextFillAnnotation } from './fill-engine.ts';
import type { FillWorkbenchController } from './useFillWorkbench.ts';

export type InspectorTab = 'fields' | 'annotate' | 'sign';

const { wb } = defineProps<{ wb: FillWorkbenchController }>();

const idPrefix = useId();
const INK_OPTIONS: readonly SegmentedOption[] = [
  { value: 'black', label: 'Black' },
  { value: 'navy', label: 'Dark blue' },
];
const WEIGHT_OPTIONS: readonly SegmentedOption[] = [
  { value: 'regular', label: 'Regular' },
  { value: 'bold', label: 'Bold' },
];
const SELECTED_LABELS = {
  signature: 'Selected signature',
  mark: 'Selected mark',
  date: 'Selected date stamp',
  text: 'Selected text',
} as const;

const fields = computed(() => wb.doc.value?.fields ?? []);
const tabOptions = computed<readonly SegmentedOption[]>(() => [
  ...(fields.value.length > 0
    ? [{ value: 'fields', label: `Fields (${fields.value.length})` }]
    : []),
  { value: 'annotate', label: 'Annotate' },
  { value: 'sign', label: 'Sign' },
]);

const sel = computed(() => wb.selectedAnnotation.value);
const textSel = computed(() =>
  sel.value && (sel.value.kind === 'text' || sel.value.kind === 'date') ? sel.value : null,
);
const activeFontSize = computed(() => textSel.value?.fontSize ?? wb.defaultFontSize.value);
const activeInkColor = computed<SignatureInkColor>(() =>
  sel.value && sel.value.kind !== 'signature' ? sel.value.inkColor : wb.defaultInkColor.value,
);
const activeFontWeight = computed<FillFontWeight>(
  () => textSel.value?.fontWeight ?? wb.defaultFontWeight.value,
);

const readStr = (name: string): string => {
  const v = wb.fieldValues.value[name];
  return typeof v === 'string' ? v : '';
};

const patchText = (partial: Partial<TextFillAnnotation>, checkWinAnsi = false): void =>
  wb.patchSelectedAnnotation(
    (a) => (a.kind === 'text' || a.kind === 'date' ? { ...a, ...partial } : a),
    checkWinAnsi,
  );

function setTab(next: string): void {
  if (next === 'fields' || next === 'annotate' || next === 'sign') wb.inspectorTab.value = next;
}
function setFontSize(fontSize: number): void {
  wb.defaultFontSize.value = fontSize;
  if (textSel.value) patchText({ fontSize });
}
function setInk(inkColor: string): void {
  if (inkColor !== 'black' && inkColor !== 'navy') return;
  wb.defaultInkColor.value = inkColor;
  if (sel.value && sel.value.kind !== 'signature') {
    wb.patchSelectedAnnotation((a) => (a.kind !== 'signature' ? { ...a, inkColor } : a));
  }
}
function setWeight(fontWeight: string): void {
  if (fontWeight !== 'regular' && fontWeight !== 'bold') return;
  wb.defaultFontWeight.value = fontWeight;
  if (textSel.value) patchText({ fontWeight });
}
function onTextField(field: AcroFormFieldDescriptor, value: string): void {
  wb.updateFieldValue(
    field.name,
    field.kind === 'text' && field.maxLength ? value.slice(0, field.maxLength) : value,
  );
}
function onSelectChange(name: string, event: Event): void {
  if (event.target instanceof HTMLSelectElement) wb.updateFieldValue(name, event.target.value);
}

let engineMod: typeof PdfEngineNs | null = null;
async function renderAndPlace(
  render: (engine: typeof PdfEngineNs) => Promise<RenderedSignatureAsset | null>,
  errorMsg: string,
): Promise<void> {
  try {
    const asset = await render((engineMod ??= await import('@tools/engine-pdf')));
    if (asset) await wb.handlePlaceSignature(asset);
  } catch {
    wb.errorMessage.value = errorMsg;
  }
}

const onStrokes = (p: {
  readonly strokes: readonly SignaturePadStroke[];
  readonly inkColor: SignatureInkColor;
}) =>
  renderAndPlace(
    (e) => e.renderInkSignatureToPng(p.strokes, { color: p.inkColor, lineWidth: 2.8, scale: 3 }),
    'Could not render drawn signature locally.',
  );
const onTyped = (p: { readonly text: string; readonly inkColor: SignatureInkColor }) =>
  renderAndPlace(
    (e) => e.renderTypedSignatureToPng(p.text, { color: p.inkColor, scale: 3 }),
    'Could not render typed signature locally.',
  );
</script>

<template>
  <div class="space-y-4">
    <SegmentedControl
      :model-value="wb.inspectorTab.value"
      :options="tabOptions"
      label="Form inspector sections"
      @update:model-value="setTab"
    />

    <p
      v-if="wb.unsupportedChars.value.length > 0"
      role="status"
      class="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11px] leading-relaxed text-warning"
    >
      Standard PDF fonts support Latin characters. Unsupported glyphs ({{
        wb.unsupportedChars.value.slice(0, 6).join(' ')
      }}) will be normalized on export.
    </p>

    <div v-if="wb.inspectorTab.value === 'fields' && fields.length > 0" class="space-y-3">
      <p class="text-[11px] leading-relaxed text-ink-muted">
        Click any highlighted field on the page or step through fields below with Tab.
      </p>
      <div class="max-h-96 space-y-2.5 overflow-y-auto pr-0.5">
        <div
          v-for="(field, idx) in fields"
          :key="field.name"
          class="rounded-md border p-2.5 transition-colors"
          :class="
            wb.selectedFieldName.value === field.name
              ? 'border-border-strong bg-surface-subtle'
              : 'border-border bg-surface'
          "
        >
          <div v-if="field.kind === 'text'" @focusin="wb.focusField(field.name)">
            <component
              :is="field.multiline ? UiTextarea : UiInput"
              :model-value="readStr(field.name)"
              :label="field.name"
              :rows="field.multiline ? 3 : undefined"
              :disabled="wb.processing.value || field.readOnly"
              :hint="field.maxLength ? `Max ${field.maxLength} chars` : ''"
              @update:model-value="onTextField(field, $event)"
            />
          </div>

          <UiSwitch
            v-else-if="field.kind === 'checkbox'"
            :model-value="wb.fieldValues.value[field.name] === true"
            :label="field.name"
            :disabled="wb.processing.value || field.readOnly"
            @update:model-value="
              wb.focusField(field.name);
              wb.updateFieldValue(field.name, $event);
            "
          />

          <div v-else-if="field.kind === 'radio'" class="space-y-1.5">
            <span class="block text-xs font-medium text-ink-secondary">{{ field.name }}</span>
            <div role="radiogroup" :aria-label="field.name" class="flex flex-wrap gap-1.5">
              <button
                v-for="opt in field.options"
                :key="opt"
                type="button"
                role="radio"
                :aria-checked="readStr(field.name) === opt"
                :disabled="wb.processing.value || field.readOnly"
                class="ui-touch-target cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors md:min-h-7"
                :class="
                  readStr(field.name) === opt
                    ? 'border-border-strong bg-surface-subtle text-ink shadow-2xs'
                    : 'border-border bg-canvas text-ink-secondary hover:border-border-strong hover:text-ink'
                "
                @click="
                  wb.focusField(field.name);
                  wb.updateFieldValue(field.name, opt);
                "
              >
                {{ opt }}
              </button>
            </div>
          </div>

          <div v-else class="space-y-1.5">
            <label
              :for="`${idPrefix}-f-${idx}`"
              class="block text-xs font-medium text-ink-secondary"
            >
              {{ field.name }}
            </label>
            <select
              :id="`${idPrefix}-f-${idx}`"
              :value="readStr(field.name)"
              :disabled="wb.processing.value || field.readOnly"
              class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 py-1.5 text-sm text-ink focus:border-border-strong focus:outline-none disabled:opacity-50 md:min-h-8 md:text-xs"
              @focus="wb.focusField(field.name)"
              @change="onSelectChange(field.name, $event)"
            >
              <option value="">Select…</option>
              <option v-for="opt in field.options" :key="opt" :value="opt">{{ opt }}</option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <div v-else-if="wb.inspectorTab.value === 'annotate'" class="space-y-3">
      <p v-if="!sel" class="text-[11px] leading-relaxed text-ink-muted">
        Choose Text or Mark in the toolbar, then click anywhere on the page to place an annotation.
      </p>
      <div
        v-if="sel"
        class="space-y-3 rounded-md border border-border-strong bg-surface-subtle p-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-ink">{{ SELECTED_LABELS[sel.kind] }}</span>
          <UiButton
            variant="ghost"
            compact
            :disabled="wb.processing.value"
            @click="wb.deleteAnnotation(sel.id)"
          >
            Remove
          </UiButton>
        </div>
        <UiTextarea
          v-if="textSel"
          :model-value="textSel.text"
          label="Annotation text"
          :rows="2"
          placeholder="Type text to stamp on PDF…"
          :disabled="wb.processing.value"
          @update:model-value="patchText({ text: $event }, true)"
        />
      </div>

      <div class="space-y-3">
        <UiSlider
          :model-value="activeFontSize"
          label="Font size"
          :min="8"
          :max="24"
          :step="1"
          :value-label="`${activeFontSize} pt`"
          :disabled="wb.processing.value"
          @update:model-value="setFontSize"
        />
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Ink color</span>
          <SegmentedControl
            :model-value="activeInkColor"
            :options="INK_OPTIONS"
            label="Annotation ink color"
            @update:model-value="setInk"
          />
        </div>
        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Font weight</span>
          <SegmentedControl
            :model-value="activeFontWeight"
            :options="WEIGHT_OPTIONS"
            label="Font weight"
            @update:model-value="setWeight"
          />
        </div>
      </div>
    </div>

    <SignatureCapturePanel
      v-else
      :disabled="wb.processing.value"
      @submit-strokes="onStrokes"
      @submit-typed="onTyped"
    />

    <InspectorDisclosure
      v-model="wb.showAdvanced.value"
      label="Advanced"
      :summary="wb.flattenForm.value ? 'Flattened' : 'Editable'"
    >
      <UiSwitch
        v-model="wb.flattenForm.value"
        label="Flatten form fields"
        description="Bakes filled values into the page so recipients cannot alter them."
        :disabled="wb.processing.value"
      />
      <UiSwitch
        v-model="wb.stripMetadata.value"
        label="Strip PDF metadata"
        description="Removes document metadata on export."
        :disabled="wb.processing.value"
      />
    </InspectorDisclosure>
  </div>
</template>
