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
type FieldTuple = readonly [key: string, suffix: string, placeholder: string];

const { mode, doc } = defineProps<{ mode: ListMode; doc: ResumeDocument }>();
const emit = defineEmits<{ update: [patch: Partial<ResumeDocument>] }>();

interface ModeMeta {
  readonly card: string;
  readonly prefix: string;
  readonly kind: string;
  readonly grid: string;
  readonly space: string;
  readonly fields: readonly FieldTuple[];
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
    grid: 'sm:grid-cols-2',
    space: 'space-y-3',
    bulletHeading: 'Highlights',
    bulletPh: 'Quantified achievement or impact…',
    reorderBullets: true,
    fields: [
      ['role', 'role', 'Senior Frontend Engineer'],
      ['company', 'company', 'Cascadia Cloud Systems'],
      ['location', 'location', 'Portland, OR'],
      ['dateRange', 'dates', '2022 – Present'],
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
    grid: 'sm:grid-cols-2',
    space: 'space-y-3',
    fields: [
      ['institution', 'institution', 'Oregon State University'],
      ['degree', 'degree', 'B.S. in Computer Science'],
      ['dates', 'dates', '2015 – 2019'],
      ['honors', 'honors or GPA', 'GPA 3.85 · Magna Cum Laude'],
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
    grid: 'sm:grid-cols-[1fr_2fr]',
    space: 'space-y-2.5',
    fields: [
      ['category', 'category', 'Languages'],
      ['items', 'items', 'TypeScript, Python, SQL'],
    ],
    create: () => ({ id: nextResumeItemId('skill'), category: '', items: [] }),
  },
  projects: {
    card: 'Project',
    prefix: 'Project',
    kind: 'project',
    grid: 'sm:grid-cols-2',
    space: 'space-y-3',
    bulletPh: 'Project highlight…',
    fields: [
      ['name', 'name', 'Offline Budget Ledger'],
      ['roleOrTech', 'stack or role', 'TypeScript · PWA'],
      ['dates', 'dates', '2024'],
      ['url', 'URL', 'https://github.com/...'],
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
    grid: 'sm:grid-cols-2',
    space: 'space-y-2.5',
    fields: [
      ['name', 'name', 'AWS Solutions Architect'],
      ['issuer', 'issuer', 'Amazon Web Services'],
      ['date', 'date', '2024'],
      ['url', 'URL', 'https://...'],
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
        <span class="font-mono text-[11px] text-ink-muted tabular-nums"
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

      <div class="grid gap-2" :class="meta.grid">
        <UiInput
          v-for="[k, sfx, ph] in meta.fields"
          :key="k"
          :model-value="readVal(item, k)"
          :label="`${meta.prefix} ${idx + 1} ${sfx}`"
          :placeholder="ph"
          @update:model-value="writeField(item.id, k, $event)"
        />
      </div>

      <div v-if="'bullets' in item" class="space-y-1.5 pt-1">
        <span v-if="meta.bulletHeading" class="block text-[11px] font-medium text-ink-secondary">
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
            ×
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
