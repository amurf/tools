<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { moveArrayItem } from '@tools/core';
import { UiButton, UiInput } from '@tools/ui';
import {
  nextResumeItemId,
  type ResumeCertificationItem,
  type ResumeDocument,
  type ResumeEducationItem,
  type ResumeExperienceItem,
  type ResumeProjectItem,
  type ResumeSkillGroup,
} from './resume-schema.ts';

type ListMode = 'experience' | 'education' | 'skills' | 'projects' | 'certifications';
type AnyItem =
  | ResumeExperienceItem
  | ResumeEducationItem
  | ResumeSkillGroup
  | ResumeProjectItem
  | ResumeCertificationItem;
interface ResumeFieldDef {
  readonly key: string;
  readonly label: string;
  readonly placeholder: string;
  readonly full?: boolean;
}

const { mode, doc } = defineProps<{ mode: ListMode; doc: ResumeDocument }>();
const emit = defineEmits<{ update: [patch: Partial<ResumeDocument>] }>();

interface ModeMeta {
  readonly card: string;
  readonly prefix: string;
  readonly kind: string;
  readonly space: string;
  readonly fields: readonly ResumeFieldDef[];
  readonly bulletPh?: string;
  readonly bulletHeading?: string;
  readonly reorderBullets?: boolean;
  readonly create: () => AnyItem;
}

const META: Readonly<Record<ListMode, ModeMeta>> = {
  experience: {
    card: 'Role',
    prefix: 'Experience',
    kind: 'experience',
    space: 'space-y-3',
    bulletHeading: 'Highlights',
    bulletPh: 'Quantified achievement or impact…',
    reorderBullets: true,
    fields: [
      { key: 'role', label: 'Role', placeholder: 'Senior Frontend Engineer' },
      { key: 'company', label: 'Company', placeholder: 'Cascadia Cloud Systems' },
      { key: 'location', label: 'Location', placeholder: 'Portland, OR' },
      { key: 'dateRange', label: 'Dates', placeholder: '2022 – Present' },
    ],
    create: () => ({
      id: nextResumeItemId('exp'),
      role: '',
      company: '',
      location: '',
      dateRange: '',
      bullets: [''],
    }),
  },
  education: {
    card: 'Education',
    prefix: 'Education',
    kind: 'education',
    space: 'space-y-3',
    fields: [
      { key: 'institution', label: 'Institution', placeholder: 'Oregon State University' },
      { key: 'degree', label: 'Degree', placeholder: 'B.S. in Computer Science' },
      { key: 'dates', label: 'Dates', placeholder: '2015 – 2019' },
      { key: 'honors', label: 'Honors / GPA', placeholder: 'GPA 3.85 · Magna Cum Laude' },
    ],
    create: () => ({
      id: nextResumeItemId('edu'),
      institution: '',
      degree: '',
      dates: '',
      honors: '',
    }),
  },
  skills: {
    card: 'Group',
    prefix: 'Skill group',
    kind: 'skill group',
    space: 'space-y-3',
    fields: [
      { key: 'category', label: 'Category', placeholder: 'Languages', full: true },
      { key: 'items', label: 'Skills', placeholder: 'TypeScript, Python, SQL', full: true },
    ],
    create: () => ({ id: nextResumeItemId('skill'), category: '', items: [] }),
  },
  projects: {
    card: 'Project',
    prefix: 'Project',
    kind: 'project',
    space: 'space-y-3',
    bulletPh: 'Project highlight…',
    fields: [
      { key: 'name', label: 'Name', placeholder: 'Offline Budget Ledger' },
      { key: 'dates', label: 'Dates', placeholder: '2024' },
      { key: 'roleOrTech', label: 'Stack / Role', placeholder: 'TypeScript · PWA', full: true },
      { key: 'url', label: 'URL', placeholder: 'https://github.com/...', full: true },
    ],
    create: () => ({
      id: nextResumeItemId('proj'),
      name: '',
      roleOrTech: '',
      dates: '',
      url: '',
      bullets: [''],
    }),
  },
  certifications: {
    card: 'Certification',
    prefix: 'Certification',
    kind: 'certification',
    space: 'space-y-3',
    fields: [
      { key: 'name', label: 'Name', placeholder: 'AWS Solutions Architect', full: true },
      { key: 'issuer', label: 'Issuer', placeholder: 'Amazon Web Services' },
      { key: 'date', label: 'Date', placeholder: '2024' },
      { key: 'url', label: 'URL', placeholder: 'https://...', full: true },
    ],
    create: () => ({ id: nextResumeItemId('cert'), name: '', issuer: '', date: '', url: '' }),
  },
};

const DIRS = [
  { d: -1 as const, icon: '↑', word: 'up' },
  { d: 1 as const, icon: '↓', word: 'down' },
] as const;

const skillDrafts = ref<Record<string, string>>({});
const parseSkills = (raw: string) =>
  raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

watch(
  () => doc.skills,
  (next) => {
    const kept: Record<string, string> = {};
    for (const g of next) {
      const cur = skillDrafts.value[g.id];
      if (cur !== undefined) {
        const parsed = parseSkills(cur);
        if (parsed.length === g.items.length && parsed.every((v, i) => v === g.items[i]))
          kept[g.id] = cur;
      }
    }
    skillDrafts.value = kept;
  },
  { immediate: true },
);

const meta = computed(() => META[mode]);
const list = computed<readonly AnyItem[]>(() => doc[mode]);

function readVal(item: AnyItem, key: string): string {
  if (mode === 'skills' && 'items' in item) {
    return key === 'items' ? (skillDrafts.value[item.id] ?? item.items.join(', ')) : item.category;
  }
  const val = Object.entries(item).find(([k]) => k === key)?.[1];
  return typeof val === 'string' ? val : '';
}

function writeField(id: string, key: string, value: string): void {
  if (mode === 'skills' && key === 'items') {
    skillDrafts.value = { ...skillDrafts.value, [id]: value };
    emit('update', {
      skills: doc.skills.map((g) => (g.id === id ? { ...g, items: parseSkills(value) } : g)),
    });
    return;
  }
  emit('update', {
    [mode]: list.value.map((item) => (item.id === id ? { ...item, [key]: value } : item)),
  });
}

const addItem = () => emit('update', { [mode]: [...list.value, meta.value.create()] });
function removeItem(id: string): void {
  if (mode === 'skills') {
    const { [id]: _removed, ...rest } = skillDrafts.value;
    skillDrafts.value = rest;
  }
  emit('update', { [mode]: list.value.filter((item) => item.id !== id) });
}
const moveItem = (idx: number, d: -1 | 1) =>
  emit('update', { [mode]: moveArrayItem(list.value, idx, idx + d) });
const setBullets = (id: string, bullets: string[]) =>
  emit('update', {
    [mode]: list.value.map((item) => (item.id === id ? { ...item, bullets } : item)),
  });
const valOf = (e: Event) => (e.target instanceof HTMLInputElement ? e.target.value : '');
</script>

<template>
  <div class="mt-3" :class="meta.space">
    <div
      v-for="(item, idx) in list"
      :key="item.id"
      class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-xs text-ink-muted tabular-nums"
          >{{ meta.card }} {{ idx + 1 }}</span
        >
        <div class="flex items-center gap-1">
          <UiButton
            v-for="dir in DIRS"
            :key="dir.word"
            variant="ghost"
            compact
            :disabled="dir.d === -1 ? idx === 0 : idx === list.length - 1"
            :aria-label="`Move ${meta.kind} ${idx + 1} ${dir.word}`"
            @click="moveItem(idx, dir.d)"
          >
            {{ dir.icon }}
          </UiButton>
          <UiButton
            variant="ghost"
            compact
            :aria-label="`Remove ${meta.kind} ${idx + 1}`"
            @click="removeItem(item.id)"
          >
            Remove
          </UiButton>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div
          v-for="field in meta.fields"
          :key="field.key"
          :class="field.full ? 'sm:col-span-2' : ''"
        >
          <UiInput
            :model-value="readVal(item, field.key)"
            :label="field.label"
            :aria-label="`${meta.prefix} ${idx + 1} ${field.label}`"
            :placeholder="field.placeholder"
            @update:model-value="writeField(item.id, field.key, $event)"
          />
        </div>
      </div>

      <div v-if="'bullets' in item" class="space-y-1.5 pt-1">
        <span v-if="meta.bulletHeading" class="block text-xs font-medium text-ink-secondary">
          {{ meta.bulletHeading }}
        </span>
        <div
          v-for="(bullet, bIdx) in item.bullets"
          :key="`${item.id}-b-${bIdx}`"
          class="flex items-center gap-1.5"
        >
          <input
            type="text"
            :value="bullet"
            :aria-label="`${meta.prefix} ${idx + 1} bullet ${bIdx + 1}`"
            :placeholder="meta.bulletPh"
            class="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-canvas px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
            @input="
              setBullets(
                item.id,
                item.bullets.map((b, i) => (i === bIdx ? valOf($event) : b)),
              )
            "
          />
          <template v-if="meta.reorderBullets">
            <UiButton
              v-for="dir in DIRS"
              :key="dir.word"
              variant="ghost"
              compact
              :disabled="dir.d === -1 ? bIdx === 0 : bIdx === item.bullets.length - 1"
              :aria-label="`Move ${meta.kind} ${idx + 1} bullet ${bIdx + 1} ${dir.word}`"
              @click="setBullets(item.id, moveArrayItem(item.bullets, bIdx, bIdx + dir.d))"
            >
              {{ dir.icon }}
            </UiButton>
          </template>
          <UiButton
            variant="ghost"
            compact
            :aria-label="`Remove ${meta.kind} ${idx + 1} bullet ${bIdx + 1}`"
            @click="
              setBullets(
                item.id,
                item.bullets.filter((_, i) => i !== bIdx),
              )
            "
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
        <UiButton variant="outline" compact @click="setBullets(item.id, [...item.bullets, ''])"
          >+ Add bullet</UiButton
        >
      </div>
    </div>

    <UiButton variant="outline" compact @click="addItem">+ Add {{ meta.kind }}</UiButton>
  </div>
</template>
