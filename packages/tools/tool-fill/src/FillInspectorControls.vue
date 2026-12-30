<script setup lang="ts">
import { computed, useId } from 'vue';
import type * as PdfEngineNs from '@suite/engine-pdf';
import type { RenderedSignatureAsset, SignatureInkColor } from '@suite/engine-pdf';
import {
  InspectorDisclosure,
  SegmentedControl,
  SignatureCapturePanel,
  SuiteButton,
  SuiteInput,
  SuiteSlider,
  SuiteSwitch,
  SuiteTextarea,
  type SegmentedOption,
  type SignaturePadStroke,
} from '@suite/ui';
import type {
  AcroFormFieldDescriptor,
  FillAnnotation,
  FillFontWeight,
  FormFieldValues,
} from './fill-engine.ts';

export type InspectorTab = 'fields' | 'annotate' | 'sign';

const {
  activeTab,
  fields,
  fieldValues,
  selectedFieldName,
  selectedAnnotation,
  defaultFontSize,
  defaultInkColor,
  defaultFontWeight,
  unsupportedChars,
  flattenForm,
  stripMetadata,
  showAdvanced,
  disabled = false,
} = defineProps<{
  activeTab: InspectorTab;
  fields: readonly AcroFormFieldDescriptor[];
  fieldValues: FormFieldValues;
  selectedFieldName: string | null;
  selectedAnnotation: FillAnnotation | null;
  defaultFontSize: number;
  defaultInkColor: SignatureInkColor;
  defaultFontWeight: FillFontWeight;
  unsupportedChars: readonly string[];
  flattenForm: boolean;
  stripMetadata: boolean;
  showAdvanced: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'update:activeTab': [tab: InspectorTab];
  'update:flattenForm': [value: boolean];
  'update:stripMetadata': [value: boolean];
  'update:showAdvanced': [value: boolean];
  'update:defaultFontSize': [size: number];
  'update:defaultInkColor': [color: SignatureInkColor];
  'update:defaultFontWeight': [weight: FillFontWeight];
  focusField: [fieldName: string];
  updateFieldValue: [payload: { readonly name: string; readonly value: string | boolean }];
  updateAnnotationText: [text: string];
  updateAnnotationFontSize: [size: number];
  updateAnnotationInk: [color: SignatureInkColor];
  updateAnnotationWeight: [weight: FillFontWeight];
  deleteSelectedAnnotation: [];
  placeSignature: [asset: RenderedSignatureAsset];
  error: [message: string];
}>();

const idPrefix = useId();

const tabOptions = computed<readonly SegmentedOption[]>(() =>
  fields.length > 0
    ? [
        { value: 'fields', label: `Fields (${fields.length})` },
        { value: 'annotate', label: 'Annotate' },
        { value: 'sign', label: 'Sign' },
      ]
    : [
        { value: 'annotate', label: 'Annotate' },
        { value: 'sign', label: 'Sign' },
      ],
);

const inkOptions: readonly SegmentedOption[] = [
  { value: 'black', label: 'Black' },
  { value: 'navy', label: 'Dark blue' },
];

const weightOptions: readonly SegmentedOption[] = [
  { value: 'regular', label: 'Regular' },
  { value: 'bold', label: 'Bold' },
];

const activeFontSize = computed(() =>
  selectedAnnotation && (selectedAnnotation.kind === 'text' || selectedAnnotation.kind === 'date')
    ? selectedAnnotation.fontSize
    : defaultFontSize,
);

const activeInkColor = computed<SignatureInkColor>(() =>
  selectedAnnotation && selectedAnnotation.kind !== 'signature'
    ? selectedAnnotation.inkColor
    : defaultInkColor,
);

const activeFontWeight = computed<FillFontWeight>(() =>
  selectedAnnotation && (selectedAnnotation.kind === 'text' || selectedAnnotation.kind === 'date')
    ? selectedAnnotation.fontWeight
    : defaultFontWeight,
);

function setTab(next: string): void {
  if (next === 'fields' || next === 'annotate' || next === 'sign') {
    emit('update:activeTab', next);
  }
}

function handleInkChange(next: string): void {
  if (next !== 'black' && next !== 'navy') return;
  emit('update:defaultInkColor', next);
  if (selectedAnnotation && selectedAnnotation.kind !== 'signature') {
    emit('updateAnnotationInk', next);
  }
}

function handleWeightChange(next: string): void {
  if (next !== 'regular' && next !== 'bold') return;
  emit('update:defaultFontWeight', next);
  if (
    selectedAnnotation &&
    (selectedAnnotation.kind === 'text' || selectedAnnotation.kind === 'date')
  ) {
    emit('updateAnnotationWeight', next);
  }
}

function handleFontSizeChange(next: number): void {
  emit('update:defaultFontSize', next);
  if (
    selectedAnnotation &&
    (selectedAnnotation.kind === 'text' || selectedAnnotation.kind === 'date')
  ) {
    emit('updateAnnotationFontSize', next);
  }
}

function readStringValue(name: string): string {
  const val = fieldValues[name];
  return typeof val === 'string' ? val : '';
}

function readBooleanValue(name: string): boolean {
  return fieldValues[name] === true;
}

function handleMultilineFieldInput(field: AcroFormFieldDescriptor, value: string): void {
  const next = field.kind === 'text' && field.maxLength ? value.slice(0, field.maxLength) : value;
  emit('updateFieldValue', { name: field.name, value: next });
}

function onNativeSelectChange(name: string, event: Event): void {
  const target = event.target as HTMLSelectElement | null;
  if (!target) return;
  emit('updateFieldValue', { name, value: target.value });
}

let pdfEngineMod: typeof PdfEngineNs | null = null;

async function ensurePdfEngine(): Promise<typeof PdfEngineNs> {
  pdfEngineMod ??= await import('@suite/engine-pdf');
  return pdfEngineMod;
}

async function handleSubmitStrokes(payload: {
  readonly strokes: readonly SignaturePadStroke[];
  readonly inkColor: SignatureInkColor;
}): Promise<void> {
  try {
    const engine = await ensurePdfEngine();
    const asset = await engine.renderInkSignatureToPng(payload.strokes, {
      color: payload.inkColor,
      lineWidth: 2.8,
      scale: 3,
    });
    if (asset) emit('placeSignature', asset);
  } catch {
    emit('error', 'Could not render drawn signature locally.');
  }
}

async function handleSubmitTyped(payload: {
  readonly text: string;
  readonly inkColor: SignatureInkColor;
}): Promise<void> {
  try {
    const engine = await ensurePdfEngine();
    const asset = await engine.renderTypedSignatureToPng(payload.text, {
      color: payload.inkColor,
      scale: 3,
    });
    if (asset) emit('placeSignature', asset);
  } catch {
    emit('error', 'Could not render typed signature locally.');
  }
}
</script>

<template>
  <div class="space-y-4">
    <SegmentedControl
      :model-value="activeTab"
      :options="tabOptions"
      label="Form inspector sections"
      @update:model-value="setTab"
    />

    <!-- WinAnsi unsupported glyph warning -->
    <p
      v-if="unsupportedChars.length > 0"
      role="status"
      class="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11px] leading-relaxed text-warning"
    >
      Standard PDF fonts support Latin characters. Unsupported glyphs ({{
        unsupportedChars.slice(0, 6).join(' ')
      }}) will be normalized on export.
    </p>

    <!-- Tab 1: AcroForm Fields -->
    <div v-if="activeTab === 'fields' && fields.length > 0" class="space-y-3">
      <p class="text-[11px] leading-relaxed text-ink-muted">
        Click any highlighted field on the page or step through fields below with Tab.
      </p>

      <div class="max-h-96 space-y-2.5 overflow-y-auto pr-0.5">
        <div
          v-for="(field, idx) in fields"
          :key="field.name"
          class="rounded-md border p-2.5 transition-colors"
          :class="
            selectedFieldName === field.name
              ? 'border-border-strong bg-surface-subtle'
              : 'border-border bg-surface'
          "
        >
          <div
            v-if="field.kind === 'text' && field.multiline"
            @focusin="emit('focusField', field.name)"
          >
            <SuiteTextarea
              :model-value="readStringValue(field.name)"
              :label="field.name"
              :rows="3"
              :disabled="disabled || field.readOnly"
              :hint="field.maxLength ? `Max ${field.maxLength} chars` : ''"
              @update:model-value="handleMultilineFieldInput(field, $event)"
            />
          </div>

          <div
            v-else-if="field.kind === 'text'"
            class="space-y-1"
            @focusin="emit('focusField', field.name)"
          >
            <SuiteInput
              :model-value="readStringValue(field.name)"
              :label="field.name"
              :disabled="disabled || field.readOnly"
              :hint="field.maxLength ? `Max ${field.maxLength} chars` : ''"
              @update:model-value="emit('updateFieldValue', { name: field.name, value: $event })"
            />
          </div>

          <div v-else-if="field.kind === 'checkbox'">
            <SuiteSwitch
              :model-value="readBooleanValue(field.name)"
              :label="field.name"
              :disabled="disabled || field.readOnly"
              @update:model-value="
                emit('focusField', field.name);
                emit('updateFieldValue', { name: field.name, value: $event });
              "
            />
          </div>

          <div v-else-if="field.kind === 'radio'" class="space-y-1.5">
            <span class="block text-xs font-medium text-ink-secondary">{{ field.name }}</span>
            <div role="radiogroup" :aria-label="field.name" class="flex flex-wrap gap-1.5">
              <button
                v-for="opt in field.options"
                :key="opt"
                type="button"
                role="radio"
                :aria-checked="readStringValue(field.name) === opt"
                :disabled="disabled || field.readOnly"
                class="suite-touch-target cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors md:min-h-7"
                :class="
                  readStringValue(field.name) === opt
                    ? 'border-ink bg-ink text-canvas'
                    : 'border-border bg-surface text-ink-secondary hover:border-border-strong hover:text-ink'
                "
                @click="
                  emit('focusField', field.name);
                  emit('updateFieldValue', { name: field.name, value: opt });
                "
              >
                {{ opt }}
              </button>
            </div>
          </div>

          <div
            v-else-if="field.kind === 'dropdown' || field.kind === 'option-list'"
            class="space-y-1.5"
          >
            <label
              :for="`${idPrefix}-f-${idx}`"
              class="block text-xs font-medium text-ink-secondary"
            >
              {{ field.name }}
            </label>
            <select
              :id="`${idPrefix}-f-${idx}`"
              :value="readStringValue(field.name)"
              :disabled="disabled || field.readOnly"
              class="min-h-11 w-full rounded-md border border-border bg-canvas px-2.5 py-1.5 text-sm text-ink focus:border-border-strong focus:outline-none disabled:opacity-50 md:min-h-8 md:text-xs"
              @focus="emit('focusField', field.name)"
              @change="onNativeSelectChange(field.name, $event)"
            >
              <option value="">Select…</option>
              <option v-for="opt in field.options" :key="opt" :value="opt">
                {{ opt }}
              </option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <!-- Tab 2: Flat-PDF Free-Placement Annotations -->
    <div v-else-if="activeTab === 'annotate'" class="space-y-3">
      <p v-if="!selectedAnnotation" class="text-[11px] leading-relaxed text-ink-muted">
        Choose Text or Mark in the toolbar, then click anywhere on the page to place an annotation.
      </p>

      <!-- Selected annotation editor -->
      <div
        v-if="selectedAnnotation"
        class="space-y-3 rounded-md border border-border-strong bg-surface-subtle p-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-ink">
            {{
              selectedAnnotation.kind === 'signature'
                ? 'Selected signature'
                : selectedAnnotation.kind === 'mark'
                  ? 'Selected mark'
                  : selectedAnnotation.kind === 'date'
                    ? 'Selected date stamp'
                    : 'Selected text'
            }}
          </span>
          <SuiteButton variant="ghost" compact :disabled @click="emit('deleteSelectedAnnotation')">
            Remove
          </SuiteButton>
        </div>

        <SuiteTextarea
          v-if="selectedAnnotation.kind === 'text' || selectedAnnotation.kind === 'date'"
          :model-value="selectedAnnotation.text"
          label="Annotation text"
          :rows="2"
          placeholder="Type text to stamp on PDF…"
          :disabled
          @update:model-value="emit('updateAnnotationText', $event)"
        />
      </div>

      <!-- Styling defaults / active annotation style -->
      <div class="space-y-3">
        <SuiteSlider
          :model-value="activeFontSize"
          label="Font size"
          :min="8"
          :max="24"
          :step="1"
          :value-label="`${activeFontSize} pt`"
          :disabled
          @update:model-value="handleFontSizeChange"
        />

        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Ink color</span>
          <SegmentedControl
            :model-value="activeInkColor"
            :options="inkOptions"
            label="Annotation ink color"
            @update:model-value="handleInkChange"
          />
        </div>

        <div class="space-y-1.5">
          <span class="block text-[11px] font-medium text-ink-secondary">Font weight</span>
          <SegmentedControl
            :model-value="activeFontWeight"
            :options="weightOptions"
            label="Font weight"
            @update:model-value="handleWeightChange"
          />
        </div>
      </div>
    </div>

    <!-- Tab 3: Draw / Type Signature -->
    <SignatureCapturePanel
      v-else
      :disabled
      @submit-strokes="handleSubmitStrokes"
      @submit-typed="handleSubmitTyped"
    />

    <!-- Progressive Disclosure: Export & Privacy Options -->
    <InspectorDisclosure
      :model-value="showAdvanced"
      label="Advanced"
      :summary="flattenForm ? 'Flattened' : 'Editable'"
      @update:model-value="emit('update:showAdvanced', $event)"
    >
      <SuiteSwitch
        :model-value="flattenForm"
        label="Flatten form fields"
        description="Bakes filled values into the page so recipients cannot alter them."
        :disabled
        @update:model-value="emit('update:flattenForm', $event)"
      />
      <SuiteSwitch
        :model-value="stripMetadata"
        label="Strip PDF metadata"
        description="Removes document metadata on export."
        :disabled
        @update:model-value="emit('update:stripMetadata', $event)"
      />
    </InspectorDisclosure>
  </div>
</template>
