<script setup lang="ts">
import { ref, useId, watch } from 'vue';
import { moveArrayItem } from '@tools/core';
import { UiButton, UiInput, UiTextarea } from '@tools/ui';
import ResumeListSection from './ResumeListSection.vue';
import {
  RESUME_SECTION_LABELS,
  nextResumeItemId,
  type ResumeDocument,
  type ResumeLink,
  type ResumeSectionKey,
} from './resume-schema.ts';

const { doc } = defineProps<{ doc: ResumeDocument }>();
const emit = defineEmits<{ update: [next: ResumeDocument] }>();

const idPrefix = useId();
const optionalOpen = ref<Record<'projects' | 'certifications', boolean>>({
  projects: doc.projects.length > 0,
  certifications: doc.certifications.length > 0,
});

const BASICS_FIELDS = [
  { key: 'fullName', label: 'Full name', placeholder: 'Jordan Ellis', span: '' },
  { key: 'location', label: 'Location', placeholder: 'Portland, OR', span: '' },
  {
    key: 'headline',
    label: 'Role / Headline',
    placeholder: 'Senior Software Engineer',
    span: 'sm:col-span-2',
  },
  { key: 'email', label: 'Email', placeholder: 'jordan@example.com', span: '' },
  { key: 'phone', label: 'Phone', placeholder: '+1 (555) 018-4200', span: '' },
  {
    key: 'website',
    label: 'Website',
    placeholder: 'https://jordan.example.dev',
    span: 'sm:col-span-2',
  },
] as const;

const DIRS = [
  { d: -1 as const, icon: '↑', word: 'up' },
  { d: 1 as const, icon: '↓', word: 'down' },
] as const;

watch(
  () => [doc.projects.length, doc.certifications.length] as const,
  ([np, nc], [pp, pc]) => {
    if ((pp === 0 && np > 0) || (pc === 0 && nc > 0)) {
      optionalOpen.value = {
        projects: optionalOpen.value.projects || (pp === 0 && np > 0),
        certifications: optionalOpen.value.certifications || (pc === 0 && nc > 0),
      };
    }
  },
);

function patchDoc(p: Partial<ResumeDocument>): void {
  if (p.projects && p.projects.length > doc.projects.length) {
    optionalOpen.value = { ...optionalOpen.value, projects: true };
  }
  if (p.certifications && p.certifications.length > doc.certifications.length) {
    optionalOpen.value = { ...optionalOpen.value, certifications: true };
  }
  emit('update', { ...doc, ...p });
}

const updateBasics = (p: Partial<ResumeDocument['basics']>) =>
  patchDoc({ basics: { ...doc.basics, ...p } });
const addLink = () =>
  updateBasics({
    links: [...doc.basics.links, { id: nextResumeItemId('link'), label: '', url: '' }],
  });
const patchLink = (id: string, p: Partial<ResumeLink>) =>
  updateBasics({ links: doc.basics.links.map((l) => (l.id === id ? { ...l, ...p } : l)) });
const isOpen = (k: ResumeSectionKey) =>
  k === 'projects'
    ? optionalOpen.value.projects
    : k === 'certifications'
      ? optionalOpen.value.certifications
      : true;
const toggleOpt = (k: 'projects' | 'certifications') => {
  optionalOpen.value = { ...optionalOpen.value, [k]: !optionalOpen.value[k] };
};
</script>

<template>
  <div class="space-y-4">
    <section
      :aria-labelledby="`${idPrefix}-header`"
      class="rounded-lg border border-border bg-surface p-4"
    >
      <div class="mb-3 flex items-center justify-between border-b border-border pb-2">
        <h2 :id="`${idPrefix}-header`" class="text-xs font-medium text-ink">Header & Contact</h2>
        <UiButton variant="outline" compact @click="addLink">+ Link</UiButton>
      </div>
      <div class="grid gap-3 sm:grid-cols-2">
        <div v-for="f in BASICS_FIELDS" :key="f.key" :class="f.span">
          <UiInput
            :model-value="doc.basics[f.key]"
            :label="f.label"
            :placeholder="f.placeholder"
            @update:model-value="updateBasics({ [f.key]: $event })"
          />
        </div>
      </div>
      <div v-if="doc.basics.links.length > 0" class="mt-3 space-y-2 border-t border-border pt-3">
        <div
          v-for="(link, idx) in doc.basics.links"
          :key="link.id"
          class="grid gap-2 sm:grid-cols-[minmax(0,0.85fr)_minmax(0,1.65fr)_auto] sm:items-end"
        >
          <UiInput
            :model-value="link.label"
            label="Label"
            :aria-label="`Link ${idx + 1} label`"
            placeholder="GitHub"
            @update:model-value="patchLink(link.id, { label: $event })"
          />
          <UiInput
            :model-value="link.url"
            label="URL"
            :aria-label="`Link ${idx + 1} URL`"
            placeholder="https://github.com/username"
            @update:model-value="patchLink(link.id, { url: $event })"
          />
          <UiButton
            variant="ghost"
            compact
            class="min-w-11 md:min-w-7"
            :aria-label="`Remove link ${idx + 1}`"
            @click="updateBasics({ links: doc.basics.links.filter((l) => l.id !== link.id) })"
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M4.5 4.5l7 7m0-7l-7 7" />
            </svg>
          </UiButton>
        </div>
      </div>
    </section>

    <section
      v-for="(sec, sIdx) in doc.sectionOrder"
      :key="sec"
      :aria-labelledby="`${idPrefix}-sec-${sec}`"
      class="rounded-lg border border-border bg-surface p-4"
      :class="doc.sectionVisibility[sec] ? '' : 'opacity-60'"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div class="flex items-center gap-2">
          <h2 :id="`${idPrefix}-sec-${sec}`" class="text-xs font-medium text-ink">
            {{ RESUME_SECTION_LABELS[sec] }}
          </h2>
          <span v-if="!doc.sectionVisibility[sec]" class="font-mono text-xs text-ink-muted">
            Hidden
          </span>
          <button
            v-if="sec === 'projects' || sec === 'certifications'"
            type="button"
            class="ui-touch-target inline-flex items-center gap-1 rounded px-2 text-xs text-ink-muted hover:text-ink cursor-pointer md:min-h-6"
            :aria-expanded="isOpen(sec)"
            @click="toggleOpt(sec)"
          >
            <span>{{ isOpen(sec) ? 'Collapse' : 'Expand' }}</span>
            <svg
              class="h-4 w-4 shrink-0"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path :d="isOpen(sec) ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'" />
            </svg>
          </button>
        </div>
        <div class="flex items-center gap-1">
          <UiButton
            v-for="dir in DIRS"
            :key="dir.word"
            variant="ghost"
            compact
            :disabled="dir.d === -1 ? sIdx === 0 : sIdx === doc.sectionOrder.length - 1"
            :aria-label="`Move ${RESUME_SECTION_LABELS[sec]} ${dir.word}`"
            @click="patchDoc({ sectionOrder: moveArrayItem(doc.sectionOrder, sIdx, sIdx + dir.d) })"
          >
            {{ dir.icon }}
          </UiButton>
        </div>
      </div>

      <div v-if="sec === 'summary' && doc.sectionVisibility.summary" class="mt-3">
        <UiTextarea
          :model-value="doc.summary"
          label="Summary text"
          :rows="3"
          placeholder="Concise 2–3 sentence summary of your impact, domain focus, and core strengths"
          @update:model-value="patchDoc({ summary: $event })"
        />
      </div>
      <ResumeListSection
        v-else-if="sec !== 'summary' && doc.sectionVisibility[sec] && isOpen(sec)"
        :mode="sec"
        :doc
        @update="patchDoc"
      />
    </section>
  </div>
</template>
