<script setup lang="ts">
import { ref, watch } from 'vue';
import { SuiteButton, SuiteInput } from '@suite/ui';
import {
  nextResumeItemId,
  type ResumeEducationItem,
  type ResumeSkillGroup,
} from './resume-schema.ts';

const { mode, education, skills } = defineProps<{
  mode: 'education' | 'skills';
  education: readonly ResumeEducationItem[];
  skills: readonly ResumeSkillGroup[];
}>();

const emit = defineEmits<{
  'update:education': [next: ResumeEducationItem[]];
  'update:skills': [next: ResumeSkillGroup[]];
}>();

const skillDrafts = ref<Record<string, string>>({});

function parseSkillItems(rawCommaList: string): string[] {
  return rawCommaList
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function itemsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, idx) => item === b[idx]);
}

watch(
  () => skills,
  (nextSkills) => {
    const nextDrafts: Record<string, string> = {};
    for (const group of nextSkills) {
      const existing = skillDrafts.value[group.id];
      if (existing !== undefined && itemsEqual(parseSkillItems(existing), group.items)) {
        nextDrafts[group.id] = existing;
      }
    }
    skillDrafts.value = nextDrafts;
  },
  { immediate: true },
);

function getSkillDraft(group: ResumeSkillGroup): string {
  return skillDrafts.value[group.id] ?? group.items.join(', ');
}

function moveItem<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (target < 0 || target >= list.length) return [...list];
  const copy = [...list];
  const current = copy[index];
  const swapped = copy[target];
  if (current === undefined || swapped === undefined) return copy;
  copy[index] = swapped;
  copy[target] = current;
  return copy;
}

function addEducation(): void {
  const next: ResumeEducationItem = {
    id: nextResumeItemId('edu'),
    institution: '',
    degree: '',
    dates: '',
    honors: '',
  };
  emit('update:education', [...education, next]);
}

function updateEducation(id: string, patch: Partial<ResumeEducationItem>): void {
  emit(
    'update:education',
    education.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  );
}

function removeEducation(id: string): void {
  emit(
    'update:education',
    education.filter((item) => item.id !== id),
  );
}

function moveEducation(index: number, delta: -1 | 1): void {
  emit('update:education', moveItem(education, index, delta));
}

function addSkillGroup(): void {
  const next: ResumeSkillGroup = {
    id: nextResumeItemId('skill'),
    category: '',
    items: [],
  };
  emit('update:skills', [...skills, next]);
}

function updateSkillCategory(id: string, category: string): void {
  emit(
    'update:skills',
    skills.map((group) => (group.id === id ? { ...group, category } : group)),
  );
}

function updateSkillItems(id: string, rawCommaList: string): void {
  skillDrafts.value = { ...skillDrafts.value, [id]: rawCommaList };
  const items = parseSkillItems(rawCommaList);
  emit(
    'update:skills',
    skills.map((group) => (group.id === id ? { ...group, items } : group)),
  );
}

function removeSkillGroup(id: string): void {
  const { [id]: _removed, ...rest } = skillDrafts.value;
  skillDrafts.value = rest;
  emit(
    'update:skills',
    skills.filter((group) => group.id !== id),
  );
}

function moveSkillGroup(index: number, delta: -1 | 1): void {
  emit('update:skills', moveItem(skills, index, delta));
}
</script>

<template>
  <!-- EDUCATION -->
  <div v-if="mode === 'education'" class="mt-3 space-y-3">
    <div
      v-for="(item, idx) in education"
      :key="item.id"
      class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-[11px] text-ink-muted tabular-nums"
          >Education {{ idx + 1 }}</span
        >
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
            :disabled="idx === education.length - 1"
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
  <div v-else class="mt-3 space-y-2.5">
    <div
      v-for="(group, idx) in skills"
      :key="group.id"
      class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-[11px] text-ink-muted tabular-nums">Group {{ idx + 1 }}</span>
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
            :disabled="idx === skills.length - 1"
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
          :model-value="getSkillDraft(group)"
          :label="`Skill group ${idx + 1} items`"
          placeholder="TypeScript, Python, SQL"
          @update:model-value="updateSkillItems(group.id, $event)"
        />
      </div>
    </div>

    <SuiteButton variant="outline" compact @click="addSkillGroup">+ Add skill group</SuiteButton>
  </div>
</template>
