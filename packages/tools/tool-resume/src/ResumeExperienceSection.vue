<script setup lang="ts">
import { SuiteButton, SuiteInput } from '@suite/ui';
import { nextResumeItemId, type ResumeExperienceItem } from './resume-schema.ts';

const { items } = defineProps<{
  items: readonly ResumeExperienceItem[];
}>();

const emit = defineEmits<{
  update: [next: ResumeExperienceItem[]];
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

function addExperience(): void {
  const next: ResumeExperienceItem = {
    id: nextResumeItemId('exp'),
    role: '',
    company: '',
    location: '',
    dateRange: '',
    bullets: [''],
  };
  emit('update', [...items, next]);
}

function updateExperience(id: string, patch: Partial<ResumeExperienceItem>): void {
  emit(
    'update',
    items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
  );
}

function removeExperience(id: string): void {
  emit(
    'update',
    items.filter((item) => item.id !== id),
  );
}

function moveExperience(index: number, delta: -1 | 1): void {
  emit('update', moveItem(items, index, delta));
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

function onInputTargetValue(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : '';
}
</script>

<template>
  <div class="mt-3 space-y-3">
    <div
      v-for="(item, idx) in items"
      :key="item.id"
      class="space-y-2.5 rounded-md border border-border bg-surface-subtle/50 p-3"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-[11px] text-ink-muted tabular-nums">Role {{ idx + 1 }}</span>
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
            :disabled="idx === items.length - 1"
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
            class="min-h-11 min-w-0 flex-1 rounded-md border border-border bg-canvas px-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-border-strong md:min-h-8 md:text-xs"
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
</template>
