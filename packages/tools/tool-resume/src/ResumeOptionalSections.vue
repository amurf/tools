<script setup lang="ts">
import { SuiteButton, SuiteInput } from '@suite/ui';
import {
  nextResumeItemId,
  type ResumeCertificationItem,
  type ResumeProjectItem,
} from './resume-schema.ts';

const { mode, projects, certifications } = defineProps<{
  mode: 'projects' | 'certifications';
  projects: readonly ResumeProjectItem[];
  certifications: readonly ResumeCertificationItem[];
}>();

const emit = defineEmits<{
  'update:projects': [next: ResumeProjectItem[]];
  'update:certifications': [next: ResumeCertificationItem[]];
}>();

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

function addProject(): void {
  const next: ResumeProjectItem = {
    id: nextResumeItemId('proj'),
    name: '',
    roleOrTech: '',
    dates: '',
    url: '',
    bullets: [''],
  };
  emit('update:projects', [...projects, next]);
}

function updateProject(id: string, patch: Partial<ResumeProjectItem>): void {
  emit(
    'update:projects',
    projects.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  );
}

function removeProject(id: string): void {
  emit(
    'update:projects',
    projects.filter((item) => item.id !== id),
  );
}

function moveProject(index: number, delta: -1 | 1): void {
  emit('update:projects', moveItem(projects, index, delta));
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

function addCertification(): void {
  const next: ResumeCertificationItem = {
    id: nextResumeItemId('cert'),
    name: '',
    issuer: '',
    date: '',
    url: '',
  };
  emit('update:certifications', [...certifications, next]);
}

function updateCertification(id: string, patch: Partial<ResumeCertificationItem>): void {
  emit(
    'update:certifications',
    certifications.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  );
}

function removeCertification(id: string): void {
  emit(
    'update:certifications',
    certifications.filter((item) => item.id !== id),
  );
}

function moveCertification(index: number, delta: -1 | 1): void {
  emit('update:certifications', moveItem(certifications, index, delta));
}

function onInputTargetValue(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : '';
}
</script>

<template>
  <!-- PROJECTS -->
  <div v-if="mode === 'projects'" class="mt-3 space-y-3">
    <div
      v-for="(item, idx) in projects"
      :key="item.id"
      class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-[11px] text-ink-muted tabular-nums">Project {{ idx + 1 }}</span>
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
            :disabled="idx === projects.length - 1"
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
            class="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-canvas px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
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

  <!-- CERTIFICATIONS -->
  <div v-else class="mt-3 space-y-2.5">
    <div
      v-for="(item, idx) in certifications"
      :key="item.id"
      class="space-y-2 rounded-md border border-border bg-surface-subtle/50 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-[11px] text-ink-muted tabular-nums"
          >Certification {{ idx + 1 }}</span
        >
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
            :disabled="idx === certifications.length - 1"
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
</template>
