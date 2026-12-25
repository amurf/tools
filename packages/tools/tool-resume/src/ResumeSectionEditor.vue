<script setup lang="ts">
import { ref, useId, watch } from 'vue';
import { SuiteButton, SuiteInput } from '@suite/ui';
import ResumeCredentialsSection from './ResumeCredentialsSection.vue';
import ResumeExperienceSection from './ResumeExperienceSection.vue';
import ResumeOptionalSections from './ResumeOptionalSections.vue';
import {
  RESUME_SECTION_LABELS,
  nextResumeItemId,
  type ResumeCertificationItem,
  type ResumeDocument,
  type ResumeEducationItem,
  type ResumeExperienceItem,
  type ResumeLink,
  type ResumeProjectItem,
  type ResumeSectionKey,
  type ResumeSkillGroup,
} from './resume-schema.ts';

const { doc } = defineProps<{
  doc: ResumeDocument;
}>();

const emit = defineEmits<{
  update: [next: ResumeDocument];
}>();

const idPrefix = useId();
const fullNameInputRef = ref<InstanceType<typeof SuiteInput> | null>(null);
const optionalOpen = ref<Record<'projects' | 'certifications', boolean>>({
  projects: doc.projects.length > 0,
  certifications: doc.certifications.length > 0,
});

watch(
  () => doc.projects.length,
  (nextLen, prevLen) => {
    if (prevLen === 0 && nextLen > 0) {
      optionalOpen.value = { ...optionalOpen.value, projects: true };
    }
  },
);

watch(
  () => doc.certifications.length,
  (nextLen, prevLen) => {
    if (prevLen === 0 && nextLen > 0) {
      optionalOpen.value = { ...optionalOpen.value, certifications: true };
    }
  },
);

function focusFullName(): void {
  fullNameInputRef.value?.focus();
}

defineExpose({ focusFullName });

function updateBasics(patch: Partial<ResumeDocument['basics']>): void {
  emit('update', {
    ...doc,
    basics: { ...doc.basics, ...patch },
  });
}

function addProfileLink(): void {
  const next: ResumeLink = { id: nextResumeItemId('link'), label: '', url: '' };
  updateBasics({ links: [...doc.basics.links, next] });
}

function updateProfileLink(id: string, patch: Partial<ResumeLink>): void {
  updateBasics({
    links: doc.basics.links.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
}

function removeProfileLink(id: string): void {
  updateBasics({ links: doc.basics.links.filter((item) => item.id !== id) });
}

function moveSection(index: number, delta: -1 | 1): void {
  const target = index + delta;
  if (target < 0 || target >= doc.sectionOrder.length) return;
  const copy = [...doc.sectionOrder];
  const current = copy[index];
  const swapped = copy[target];
  if (current === undefined || swapped === undefined) return;
  copy[index] = swapped;
  copy[target] = current;
  emit('update', { ...doc, sectionOrder: copy });
}

function toggleSectionVisibility(key: ResumeSectionKey): void {
  emit('update', {
    ...doc,
    sectionVisibility: {
      ...doc.sectionVisibility,
      [key]: !doc.sectionVisibility[key],
    },
  });
}

function isSectionExpanded(key: ResumeSectionKey): boolean {
  if (key === 'projects') {
    return optionalOpen.value.projects;
  }
  if (key === 'certifications') {
    return optionalOpen.value.certifications;
  }
  return true;
}

function toggleOptionalSection(key: 'projects' | 'certifications'): void {
  optionalOpen.value = {
    ...optionalOpen.value,
    [key]: !optionalOpen.value[key],
  };
}

function onSummaryInput(event: Event): void {
  if (event.target instanceof HTMLTextAreaElement) {
    emit('update', { ...doc, summary: event.target.value });
  }
}

function updateExperience(next: ResumeExperienceItem[]): void {
  emit('update', { ...doc, experience: next });
}

function updateEducation(next: ResumeEducationItem[]): void {
  emit('update', { ...doc, education: next });
}

function updateSkills(next: ResumeSkillGroup[]): void {
  emit('update', { ...doc, skills: next });
}

function updateProjects(next: ResumeProjectItem[]): void {
  if (next.length > doc.projects.length) {
    optionalOpen.value = { ...optionalOpen.value, projects: true };
  }
  emit('update', { ...doc, projects: next });
}

function updateCertifications(next: ResumeCertificationItem[]): void {
  if (next.length > doc.certifications.length) {
    optionalOpen.value = { ...optionalOpen.value, certifications: true };
  }
  emit('update', { ...doc, certifications: next });
}
</script>

<template>
  <div class="space-y-3.5">
    <!-- Header / Contact Card -->
    <section
      :aria-labelledby="`${idPrefix}-header`"
      class="rounded-lg border border-border bg-surface p-3.5"
    >
      <div class="mb-3 flex items-center justify-between border-b border-border pb-2">
        <h2 :id="`${idPrefix}-header`" class="text-xs font-medium text-ink">Header & Contact</h2>
        <SuiteButton variant="outline" compact @click="addProfileLink">+ Link</SuiteButton>
      </div>

      <div class="grid gap-2.5 sm:grid-cols-2">
        <SuiteInput
          ref="fullNameInputRef"
          :model-value="doc.basics.fullName"
          label="Full name"
          placeholder="Jordan Ellis"
          @update:model-value="updateBasics({ fullName: $event })"
        />
        <SuiteInput
          :model-value="doc.basics.headline"
          label="Role / Headline"
          placeholder="Senior Software Engineer"
          @update:model-value="updateBasics({ headline: $event })"
        />
        <SuiteInput
          :model-value="doc.basics.location"
          label="Location"
          placeholder="Portland, OR"
          @update:model-value="updateBasics({ location: $event })"
        />
        <SuiteInput
          :model-value="doc.basics.email"
          label="Email"
          placeholder="jordan@example.com"
          @update:model-value="updateBasics({ email: $event })"
        />
        <SuiteInput
          :model-value="doc.basics.phone"
          label="Phone"
          placeholder="+1 (555) 018-4200"
          @update:model-value="updateBasics({ phone: $event })"
        />
        <SuiteInput
          :model-value="doc.basics.website"
          label="Website"
          placeholder="https://jordan.example.dev"
          @update:model-value="updateBasics({ website: $event })"
        />
      </div>

      <div v-if="doc.basics.links.length > 0" class="mt-3 space-y-2 border-t border-border pt-2.5">
        <div
          v-for="(link, idx) in doc.basics.links"
          :key="link.id"
          class="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto] sm:items-end"
        >
          <SuiteInput
            :model-value="link.label"
            :label="`Link ${idx + 1} label`"
            placeholder="GitHub"
            @update:model-value="updateProfileLink(link.id, { label: $event })"
          />
          <SuiteInput
            :model-value="link.url"
            :label="`Link ${idx + 1} URL`"
            placeholder="https://github.com/username"
            @update:model-value="updateProfileLink(link.id, { url: $event })"
          />
          <SuiteButton
            variant="ghost"
            compact
            :aria-label="`Remove link ${idx + 1}`"
            @click="removeProfileLink(link.id)"
          >
            Remove
          </SuiteButton>
        </div>
      </div>
    </section>

    <!-- Ordered, Toggleable ATS Sections -->
    <section
      v-for="(sectionKey, sIdx) in doc.sectionOrder"
      :key="sectionKey"
      :aria-labelledby="`${idPrefix}-sec-${sectionKey}`"
      class="rounded-lg border border-border bg-surface p-3.5"
      :class="doc.sectionVisibility[sectionKey] ? '' : 'opacity-60'"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div class="flex items-center gap-2">
          <h2 :id="`${idPrefix}-sec-${sectionKey}`" class="text-xs font-medium text-ink">
            {{ RESUME_SECTION_LABELS[sectionKey] }}
          </h2>
          <button
            v-if="sectionKey === 'projects' || sectionKey === 'certifications'"
            type="button"
            class="suite-touch-target inline-flex items-center rounded px-1.5 text-[11px] text-ink-muted hover:text-ink cursor-pointer md:min-h-6"
            :aria-expanded="isSectionExpanded(sectionKey)"
            @click="toggleOptionalSection(sectionKey)"
          >
            {{ isSectionExpanded(sectionKey) ? 'Collapse ▾' : 'Expand ▸' }}
          </button>
        </div>

        <div class="flex items-center gap-1">
          <SuiteButton
            variant="ghost"
            compact
            :disabled="sIdx === 0"
            :aria-label="`Move ${RESUME_SECTION_LABELS[sectionKey]} up`"
            @click="moveSection(sIdx, -1)"
          >
            ↑
          </SuiteButton>
          <SuiteButton
            variant="ghost"
            compact
            :disabled="sIdx === doc.sectionOrder.length - 1"
            :aria-label="`Move ${RESUME_SECTION_LABELS[sectionKey]} down`"
            @click="moveSection(sIdx, 1)"
          >
            ↓
          </SuiteButton>
          <SuiteButton
            variant="outline"
            compact
            :aria-label="
              doc.sectionVisibility[sectionKey]
                ? `Hide ${RESUME_SECTION_LABELS[sectionKey]}`
                : `Show ${RESUME_SECTION_LABELS[sectionKey]}`
            "
            @click="toggleSectionVisibility(sectionKey)"
          >
            {{ doc.sectionVisibility[sectionKey] ? 'Shown' : 'Hidden' }}
          </SuiteButton>
        </div>
      </div>

      <!-- SUMMARY -->
      <div v-if="sectionKey === 'summary' && doc.sectionVisibility.summary" class="mt-3">
        <label
          :for="`${idPrefix}-summary`"
          class="mb-1 block text-xs font-medium text-ink-secondary"
        >
          Summary text
        </label>
        <textarea
          :id="`${idPrefix}-summary`"
          :value="doc.summary"
          rows="3"
          placeholder="Concise 2–3 sentence summary of your impact, domain focus, and core strengths…"
          class="w-full rounded-md border border-border bg-surface px-3 py-2 text-xs leading-relaxed text-ink outline-none focus:border-border-strong"
          @input="onSummaryInput"
        />
      </div>

      <ResumeExperienceSection
        v-else-if="sectionKey === 'experience' && doc.sectionVisibility.experience"
        :items="doc.experience"
        @update="updateExperience"
      />

      <ResumeCredentialsSection
        v-else-if="
          (sectionKey === 'education' && doc.sectionVisibility.education) ||
          (sectionKey === 'skills' && doc.sectionVisibility.skills)
        "
        :mode="sectionKey"
        :education="doc.education"
        :skills="doc.skills"
        @update:education="updateEducation"
        @update:skills="updateSkills"
      />

      <ResumeOptionalSections
        v-else-if="
          (sectionKey === 'projects' &&
            doc.sectionVisibility.projects &&
            isSectionExpanded('projects')) ||
          (sectionKey === 'certifications' &&
            doc.sectionVisibility.certifications &&
            isSectionExpanded('certifications'))
        "
        :mode="sectionKey"
        :projects="doc.projects"
        :certifications="doc.certifications"
        @update:projects="updateProjects"
        @update:certifications="updateCertifications"
      />
    </section>
  </div>
</template>
