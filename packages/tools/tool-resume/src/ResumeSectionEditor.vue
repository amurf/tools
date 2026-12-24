<script setup lang="ts">
import { ref, useId } from 'vue';
import { SuiteButton, SuiteInput } from '@suite/ui';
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
  projects: false,
  certifications: false,
});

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

function moveItem<T>(items: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= items.length) return [...items];
  const copy = [...items];
  const current = copy[index];
  const swapped = copy[target];
  if (current === undefined || swapped === undefined) return copy;
  copy[index] = swapped;
  copy[target] = current;
  return copy;
}

function moveSection(index: number, delta: -1 | 1): void {
  emit('update', {
    ...doc,
    sectionOrder: moveItem(doc.sectionOrder, index, delta),
  });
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
    return optionalOpen.value.projects || doc.projects.length > 0;
  }
  if (key === 'certifications') {
    return optionalOpen.value.certifications || doc.certifications.length > 0;
  }
  return true;
}

function toggleOptionalSection(key: 'projects' | 'certifications'): void {
  optionalOpen.value = {
    ...optionalOpen.value,
    [key]: !optionalOpen.value[key],
  };
}

// Experience CRUD
function addExperience(): void {
  const next: ResumeExperienceItem = {
    id: nextResumeItemId('exp'),
    role: '',
    company: '',
    location: '',
    dateRange: '',
    bullets: [''],
  };
  emit('update', { ...doc, experience: [...doc.experience, next] });
}

function updateExperience(id: string, patch: Partial<ResumeExperienceItem>): void {
  emit('update', {
    ...doc,
    experience: doc.experience.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
}

function removeExperience(id: string): void {
  emit('update', { ...doc, experience: doc.experience.filter((item) => item.id !== id) });
}

function moveExperience(index: number, delta: -1 | 1): void {
  emit('update', { ...doc, experience: moveItem(doc.experience, index, delta) });
}

function updateExpBullet(exp: ResumeExperienceItem, bulletIdx: number, value: string): void {
  const bullets = exp.bullets.map((b, i) => (i === bulletIdx ? value : b));
  updateExperience(exp.id, { bullets });
}

function addExpBullet(exp: ResumeExperienceItem): void {
  updateExperience(exp.id, { bullets: [...exp.bullets, ''] });
}

function moveExpBullet(exp: ResumeExperienceItem, bulletIdx: number, delta: -1 | 1): void {
  updateExperience(exp.id, { bullets: moveItem(exp.bullets, bulletIdx, delta) });
}

function removeExpBullet(exp: ResumeExperienceItem, bulletIdx: number): void {
  updateExperience(exp.id, { bullets: exp.bullets.filter((_, i) => i !== bulletIdx) });
}

// Education CRUD
function addEducation(): void {
  const next: ResumeEducationItem = {
    id: nextResumeItemId('edu'),
    institution: '',
    degree: '',
    dates: '',
    honors: '',
  };
  emit('update', { ...doc, education: [...doc.education, next] });
}

function updateEducation(id: string, patch: Partial<ResumeEducationItem>): void {
  emit('update', {
    ...doc,
    education: doc.education.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
}

function removeEducation(id: string): void {
  emit('update', { ...doc, education: doc.education.filter((item) => item.id !== id) });
}

function moveEducation(index: number, delta: -1 | 1): void {
  emit('update', { ...doc, education: moveItem(doc.education, index, delta) });
}

// Skills CRUD
function addSkillGroup(): void {
  const next: ResumeSkillGroup = {
    id: nextResumeItemId('skill'),
    category: '',
    items: [],
  };
  emit('update', { ...doc, skills: [...doc.skills, next] });
}

function updateSkillCategory(id: string, category: string): void {
  emit('update', {
    ...doc,
    skills: doc.skills.map((group) => (group.id === id ? { ...group, category } : group)),
  });
}

function updateSkillItems(id: string, rawCommaList: string): void {
  const items = rawCommaList
    .split(',')
    .map((part) => part.trim())
    .filter((part, idx, arr) => part.length > 0 || idx < arr.length - 1);
  emit('update', {
    ...doc,
    skills: doc.skills.map((group) => (group.id === id ? { ...group, items } : group)),
  });
}

function removeSkillGroup(id: string): void {
  emit('update', { ...doc, skills: doc.skills.filter((group) => group.id !== id) });
}

function moveSkillGroup(index: number, delta: -1 | 1): void {
  emit('update', { ...doc, skills: moveItem(doc.skills, index, delta) });
}

// Projects CRUD
function addProject(): void {
  optionalOpen.value = { ...optionalOpen.value, projects: true };
  const next: ResumeProjectItem = {
    id: nextResumeItemId('proj'),
    name: '',
    roleOrTech: '',
    dates: '',
    url: '',
    bullets: [''],
  };
  emit('update', { ...doc, projects: [...doc.projects, next] });
}

function updateProject(id: string, patch: Partial<ResumeProjectItem>): void {
  emit('update', {
    ...doc,
    projects: doc.projects.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  });
}

function removeProject(id: string): void {
  emit('update', { ...doc, projects: doc.projects.filter((item) => item.id !== id) });
}

function moveProject(index: number, delta: -1 | 1): void {
  emit('update', { ...doc, projects: moveItem(doc.projects, index, delta) });
}

function updateProjectBullet(proj: ResumeProjectItem, bulletIdx: number, value: string): void {
  updateProject(proj.id, {
    bullets: proj.bullets.map((b, i) => (i === bulletIdx ? value : b)),
  });
}

function addProjectBullet(proj: ResumeProjectItem): void {
  updateProject(proj.id, { bullets: [...proj.bullets, ''] });
}

function removeProjectBullet(proj: ResumeProjectItem, bulletIdx: number): void {
  updateProject(proj.id, { bullets: proj.bullets.filter((_, i) => i !== bulletIdx) });
}

// Certifications CRUD
function addCertification(): void {
  optionalOpen.value = { ...optionalOpen.value, certifications: true };
  const next: ResumeCertificationItem = {
    id: nextResumeItemId('cert'),
    name: '',
    issuer: '',
    date: '',
    url: '',
  };
  emit('update', { ...doc, certifications: [...doc.certifications, next] });
}

function updateCertification(id: string, patch: Partial<ResumeCertificationItem>): void {
  emit('update', {
    ...doc,
    certifications: doc.certifications.map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    ),
  });
}

function removeCertification(id: string): void {
  emit('update', { ...doc, certifications: doc.certifications.filter((item) => item.id !== id) });
}

function moveCertification(index: number, delta: -1 | 1): void {
  emit('update', { ...doc, certifications: moveItem(doc.certifications, index, delta) });
}

function onSummaryInput(event: Event): void {
  if (event.target instanceof HTMLTextAreaElement) {
    emit('update', { ...doc, summary: event.target.value });
  }
}

function onInputTargetValue(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : '';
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

      <!-- EXPERIENCE -->
      <div
        v-else-if="sectionKey === 'experience' && doc.sectionVisibility.experience"
        class="mt-3 space-y-3"
      >
        <div
          v-for="(item, idx) in doc.experience"
          :key="item.id"
          class="space-y-2.5 rounded-md border border-border bg-surface-subtle/50 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] text-ink-muted">Role {{ idx + 1 }}</span>
            <div class="flex items-center gap-1">
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === 0"
                :aria-label="`Move experience ${idx + 1} up`"
                @click="moveExperience(idx, -1)"
              >
                ↑
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === doc.experience.length - 1"
                :aria-label="`Move experience ${idx + 1} down`"
                @click="moveExperience(idx, 1)"
              >
                ↓
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove experience ${idx + 1}`"
                @click="removeExperience(item.id)"
              >
                Remove
              </SuiteButton>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <SuiteInput
              :model-value="item.role"
              :label="`Experience ${idx + 1} role`"
              placeholder="Senior Frontend Engineer"
              @update:model-value="updateExperience(item.id, { role: $event })"
            />
            <SuiteInput
              :model-value="item.company"
              :label="`Experience ${idx + 1} company`"
              placeholder="Cascadia Cloud Systems"
              @update:model-value="updateExperience(item.id, { company: $event })"
            />
            <SuiteInput
              :model-value="item.location"
              :label="`Experience ${idx + 1} location`"
              placeholder="Portland, OR"
              @update:model-value="updateExperience(item.id, { location: $event })"
            />
            <SuiteInput
              :model-value="item.dateRange"
              :label="`Experience ${idx + 1} dates`"
              placeholder="2022 – Present"
              @update:model-value="updateExperience(item.id, { dateRange: $event })"
            />
          </div>

          <div class="space-y-1.5 pt-1">
            <span class="block text-[11px] font-medium text-ink-secondary">Highlights</span>
            <div
              v-for="(bullet, bIdx) in item.bullets"
              :key="`${item.id}-b-${bIdx}`"
              class="flex items-center gap-1.5"
            >
              <input
                type="text"
                :value="bullet"
                :aria-label="`Experience ${idx + 1} bullet ${bIdx + 1}`"
                placeholder="Quantified achievement or impact…"
                class="suite-touch-target min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-border-strong md:min-h-8"
                @input="updateExpBullet(item, bIdx, onInputTargetValue($event))"
              />
              <SuiteButton
                variant="ghost"
                compact
                :disabled="bIdx === 0"
                :aria-label="`Move experience ${idx + 1} bullet ${bIdx + 1} up`"
                @click="moveExpBullet(item, bIdx, -1)"
              >
                ↑
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="bIdx === item.bullets.length - 1"
                :aria-label="`Move experience ${idx + 1} bullet ${bIdx + 1} down`"
                @click="moveExpBullet(item, bIdx, 1)"
              >
                ↓
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove experience ${idx + 1} bullet ${bIdx + 1}`"
                @click="removeExpBullet(item, bIdx)"
              >
                ×
              </SuiteButton>
            </div>
            <SuiteButton variant="outline" compact @click="addExpBullet(item)">
              + Add bullet
            </SuiteButton>
          </div>
        </div>

        <SuiteButton variant="outline" compact @click="addExperience">+ Add experience</SuiteButton>
      </div>

      <!-- EDUCATION -->
      <div
        v-else-if="sectionKey === 'education' && doc.sectionVisibility.education"
        class="mt-3 space-y-3"
      >
        <div
          v-for="(item, idx) in doc.education"
          :key="item.id"
          class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] text-ink-muted">Education {{ idx + 1 }}</span>
            <div class="flex items-center gap-1">
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === 0"
                :aria-label="`Move education ${idx + 1} up`"
                @click="moveEducation(idx, -1)"
              >
                ↑
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === doc.education.length - 1"
                :aria-label="`Move education ${idx + 1} down`"
                @click="moveEducation(idx, 1)"
              >
                ↓
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove education ${idx + 1}`"
                @click="removeEducation(item.id)"
              >
                Remove
              </SuiteButton>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <SuiteInput
              :model-value="item.institution"
              :label="`Education ${idx + 1} institution`"
              placeholder="Oregon State University"
              @update:model-value="updateEducation(item.id, { institution: $event })"
            />
            <SuiteInput
              :model-value="item.degree"
              :label="`Education ${idx + 1} degree`"
              placeholder="B.S. in Computer Science"
              @update:model-value="updateEducation(item.id, { degree: $event })"
            />
            <SuiteInput
              :model-value="item.dates"
              :label="`Education ${idx + 1} dates`"
              placeholder="2015 – 2019"
              @update:model-value="updateEducation(item.id, { dates: $event })"
            />
            <SuiteInput
              :model-value="item.honors"
              :label="`Education ${idx + 1} honors or GPA`"
              placeholder="GPA 3.85 · Magna Cum Laude"
              @update:model-value="updateEducation(item.id, { honors: $event })"
            />
          </div>
        </div>

        <SuiteButton variant="outline" compact @click="addEducation">+ Add education</SuiteButton>
      </div>

      <!-- SKILLS -->
      <div
        v-else-if="sectionKey === 'skills' && doc.sectionVisibility.skills"
        class="mt-3 space-y-2.5"
      >
        <div
          v-for="(group, idx) in doc.skills"
          :key="group.id"
          class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] text-ink-muted">Group {{ idx + 1 }}</span>
            <div class="flex items-center gap-1">
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === 0"
                :aria-label="`Move skill group ${idx + 1} up`"
                @click="moveSkillGroup(idx, -1)"
              >
                ↑
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === doc.skills.length - 1"
                :aria-label="`Move skill group ${idx + 1} down`"
                @click="moveSkillGroup(idx, 1)"
              >
                ↓
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove skill group ${idx + 1}`"
                @click="removeSkillGroup(group.id)"
              >
                Remove
              </SuiteButton>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-[1fr_2fr]">
            <SuiteInput
              :model-value="group.category"
              :label="`Skill group ${idx + 1} category`"
              placeholder="Languages"
              @update:model-value="updateSkillCategory(group.id, $event)"
            />
            <SuiteInput
              :model-value="group.items.join(', ')"
              :label="`Skill group ${idx + 1} items`"
              placeholder="TypeScript, Python, SQL"
              @update:model-value="updateSkillItems(group.id, $event)"
            />
          </div>
        </div>

        <SuiteButton variant="outline" compact @click="addSkillGroup"
          >+ Add skill group</SuiteButton
        >
      </div>

      <!-- PROJECTS (optional collapsible) -->
      <div
        v-else-if="
          sectionKey === 'projects' &&
          doc.sectionVisibility.projects &&
          isSectionExpanded('projects')
        "
        class="mt-3 space-y-3"
      >
        <div
          v-for="(item, idx) in doc.projects"
          :key="item.id"
          class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] text-ink-muted">Project {{ idx + 1 }}</span>
            <div class="flex items-center gap-1">
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === 0"
                :aria-label="`Move project ${idx + 1} up`"
                @click="moveProject(idx, -1)"
              >
                ↑
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === doc.projects.length - 1"
                :aria-label="`Move project ${idx + 1} down`"
                @click="moveProject(idx, 1)"
              >
                ↓
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove project ${idx + 1}`"
                @click="removeProject(item.id)"
              >
                Remove
              </SuiteButton>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <SuiteInput
              :model-value="item.name"
              :label="`Project ${idx + 1} name`"
              placeholder="Offline Budget Ledger"
              @update:model-value="updateProject(item.id, { name: $event })"
            />
            <SuiteInput
              :model-value="item.roleOrTech"
              :label="`Project ${idx + 1} stack or role`"
              placeholder="TypeScript · PWA"
              @update:model-value="updateProject(item.id, { roleOrTech: $event })"
            />
            <SuiteInput
              :model-value="item.dates"
              :label="`Project ${idx + 1} dates`"
              placeholder="2024"
              @update:model-value="updateProject(item.id, { dates: $event })"
            />
            <SuiteInput
              :model-value="item.url"
              :label="`Project ${idx + 1} URL`"
              placeholder="https://github.com/..."
              @update:model-value="updateProject(item.id, { url: $event })"
            />
          </div>

          <div class="space-y-1.5 pt-1">
            <div
              v-for="(bullet, bIdx) in item.bullets"
              :key="`${item.id}-pb-${bIdx}`"
              class="flex items-center gap-1.5"
            >
              <input
                type="text"
                :value="bullet"
                :aria-label="`Project ${idx + 1} bullet ${bIdx + 1}`"
                placeholder="Project highlight…"
                class="suite-touch-target min-w-0 flex-1 rounded-md border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-border-strong md:min-h-8"
                @input="updateProjectBullet(item, bIdx, onInputTargetValue($event))"
              />
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove project ${idx + 1} bullet ${bIdx + 1}`"
                @click="removeProjectBullet(item, bIdx)"
              >
                ×
              </SuiteButton>
            </div>
            <SuiteButton variant="outline" compact @click="addProjectBullet(item)">
              + Add bullet
            </SuiteButton>
          </div>
        </div>

        <SuiteButton variant="outline" compact @click="addProject">+ Add project</SuiteButton>
      </div>

      <!-- CERTIFICATIONS (optional collapsible) -->
      <div
        v-else-if="
          sectionKey === 'certifications' &&
          doc.sectionVisibility.certifications &&
          isSectionExpanded('certifications')
        "
        class="mt-3 space-y-2.5"
      >
        <div
          v-for="(item, idx) in doc.certifications"
          :key="item.id"
          class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] text-ink-muted">Certification {{ idx + 1 }}</span>
            <div class="flex items-center gap-1">
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === 0"
                :aria-label="`Move certification ${idx + 1} up`"
                @click="moveCertification(idx, -1)"
              >
                ↑
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :disabled="idx === doc.certifications.length - 1"
                :aria-label="`Move certification ${idx + 1} down`"
                @click="moveCertification(idx, 1)"
              >
                ↓
              </SuiteButton>
              <SuiteButton
                variant="ghost"
                compact
                :aria-label="`Remove certification ${idx + 1}`"
                @click="removeCertification(item.id)"
              >
                Remove
              </SuiteButton>
            </div>
          </div>

          <div class="grid gap-2 sm:grid-cols-2">
            <SuiteInput
              :model-value="item.name"
              :label="`Certification ${idx + 1} name`"
              placeholder="AWS Solutions Architect"
              @update:model-value="updateCertification(item.id, { name: $event })"
            />
            <SuiteInput
              :model-value="item.issuer"
              :label="`Certification ${idx + 1} issuer`"
              placeholder="Amazon Web Services"
              @update:model-value="updateCertification(item.id, { issuer: $event })"
            />
            <SuiteInput
              :model-value="item.date"
              :label="`Certification ${idx + 1} date`"
              placeholder="2024"
              @update:model-value="updateCertification(item.id, { date: $event })"
            />
            <SuiteInput
              :model-value="item.url"
              :label="`Certification ${idx + 1} URL`"
              placeholder="https://..."
              @update:model-value="updateCertification(item.id, { url: $event })"
            />
          </div>
        </div>

        <SuiteButton variant="outline" compact @click="addCertification">
          + Add certification
        </SuiteButton>
      </div>
    </section>
  </div>
</template>
