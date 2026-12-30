<script setup lang="ts">
import { computed } from 'vue';
import type { ResumeLayoutPlan } from './resume-layout.ts';

const { plan, isEmpty } = defineProps<{
  plan: ResumeLayoutPlan;
  isEmpty: boolean;
}>();

const sheetAspectClass = computed(() =>
  plan.pageSize === 'a4' ? 'aspect-[210/297]' : 'aspect-[8.5/11]',
);

const sheetTypographyClass = computed(() => {
  if (plan.template === 'classic') {
    return 'font-serif';
  }
  return 'font-sans';
});

const sheetPaddingClass = computed(() => {
  if (plan.template === 'compact') {
    return plan.density === 'relaxed' ? 'px-7 py-6' : 'px-6 py-5';
  }
  if (plan.density === 'compact') {
    return 'px-7 py-6';
  }
  if (plan.density === 'relaxed') {
    return 'px-10 py-9';
  }
  return 'px-8 py-7';
});

const bodyTextSizeClass = computed(() => {
  if (plan.template === 'compact') {
    return 'text-[10.5px] leading-[1.32]';
  }
  if (plan.density === 'compact') {
    return 'text-[11px] leading-[1.35]';
  }
  if (plan.density === 'relaxed') {
    return 'text-[11.5px] leading-[1.5]';
  }
  return 'text-[11.5px] leading-[1.42]';
});

const sectionSpacingClass = computed(() => {
  if (plan.template === 'compact' || plan.density === 'compact') {
    return 'mt-2.5';
  }
  if (plan.density === 'relaxed') {
    return 'mt-4';
  }
  return 'mt-3.5';
});
</script>

<template>
  <section
    aria-label="Live resume preview"
    class="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-surface"
  >
    <div class="flex items-center justify-between gap-2 border-b border-border px-3.5 py-2 text-xs">
      <span class="font-medium text-ink">Print preview</span>
      <span class="font-mono text-[11px] text-ink-muted tabular-nums">
        {{ plan.pages.length }} {{ plan.pages.length === 1 ? 'page' : 'pages' }} ·
        {{ plan.pageSize === 'a4' ? 'A4' : 'US Letter' }}
      </span>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto bg-surface-subtle p-3 sm:p-4">
      <div
        v-if="isEmpty"
        class="mx-auto flex w-full max-w-[540px] flex-col items-center justify-center rounded border border-dashed border-border-strong bg-paper p-8 text-center text-zinc-600"
        :class="sheetAspectClass"
      >
        <p class="text-sm font-medium text-zinc-900">Your ATS-clean resume preview</p>
        <p class="mt-1.5 max-w-xs text-xs leading-relaxed text-zinc-500">
          Start typing in the editor, click Load sample to inspect a complete layout, or drop a
          .resume.json file.
        </p>
      </div>

      <article
        v-for="page in plan.pages"
        v-else
        :key="page.pageNumber"
        :aria-label="`Resume page ${page.pageNumber} of ${plan.pages.length}`"
        class="mx-auto flex w-full max-w-[560px] flex-col rounded border border-border bg-paper text-zinc-900 shadow-xs"
        :class="[sheetAspectClass, sheetTypographyClass, sheetPaddingClass, bodyTextSizeClass]"
      >
        <div class="flex-1">
          <template v-for="(block, idx) in page.previewBlocks" :key="`${page.pageNumber}-${idx}`">
            <!-- Header block -->
            <header
              v-if="block.kind === 'header'"
              class="pb-2"
              :class="[
                plan.template === 'classic' ? 'text-center' : 'text-left',
                plan.template === 'minimal' ? 'border-b border-zinc-200 pb-2.5' : '',
              ]"
            >
              <h2
                v-if="block.fullName"
                class="font-bold tracking-tight text-zinc-950"
                :class="plan.template === 'compact' ? 'text-base' : 'text-lg'"
              >
                {{ block.fullName }}
              </h2>
              <p
                v-if="block.headline"
                class="mt-0.5 text-zinc-700"
                :class="plan.template === 'classic' ? 'italic' : ''"
              >
                {{ block.headline }}
              </p>
              <p
                v-if="block.contactTokens.length > 0"
                class="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-zinc-600"
                :class="plan.template === 'classic' ? 'justify-center' : 'justify-start'"
              >
                <template v-for="(token, tIdx) in block.contactTokens" :key="tIdx">
                  <span v-if="tIdx > 0" class="text-zinc-400" aria-hidden="true">|</span>
                  <a
                    v-if="token.href"
                    :href="token.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-950"
                  >
                    {{ token.text }}
                  </a>
                  <span v-else>{{ token.text }}</span>
                </template>
              </p>
            </header>

            <!-- Section heading -->
            <h3
              v-else-if="block.kind === 'section-heading'"
              class="border-b pb-0.5 font-bold tracking-wider text-zinc-900"
              :class="[
                idx === 0 ? '' : sectionSpacingClass,
                plan.template === 'classic'
                  ? 'border-zinc-800 text-[11px]'
                  : 'border-zinc-300 text-[10px]',
              ]"
            >
              {{ block.title }}
            </h3>

            <!-- Summary paragraph -->
            <p v-else-if="block.kind === 'paragraph'" class="mt-1.5 text-zinc-800">
              {{ block.text }}
            </p>

            <!-- Entry header (Experience / Education / Projects / Certifications) -->
            <div v-else-if="block.kind === 'entry-header'" class="mt-2">
              <div class="flex items-baseline justify-between gap-2">
                <a
                  v-if="block.href"
                  :href="block.href"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-semibold text-zinc-950 underline decoration-zinc-300 underline-offset-2"
                >
                  {{ block.primary }}
                </a>
                <span v-else class="font-semibold text-zinc-950">{{ block.primary }}</span>
                <span v-if="block.metaRight" class="shrink-0 text-[10px] text-zinc-600">
                  {{ block.metaRight }}
                </span>
              </div>
              <div
                v-if="block.subtitleLeft || block.subtitleRight"
                class="flex items-baseline justify-between gap-2 text-zinc-700"
              >
                <span v-if="block.subtitleLeft" class="italic">{{ block.subtitleLeft }}</span>
                <span v-else />
                <span v-if="block.subtitleRight" class="shrink-0 text-[10px] text-zinc-500 italic">
                  {{ block.subtitleRight }}
                </span>
              </div>
            </div>

            <!-- Bullet item -->
            <div v-else-if="block.kind === 'bullet'" class="mt-0.5 flex gap-1.5 pl-1 text-zinc-800">
              <span class="shrink-0 text-zinc-500" aria-hidden="true">•</span>
              <span>{{ block.text }}</span>
            </div>

            <!-- Skill row -->
            <p v-else-if="block.kind === 'skill-row'" class="mt-1 text-zinc-800">
              <strong v-if="block.category" class="font-semibold text-zinc-950">
                {{ block.category }}:
              </strong>
              {{ block.itemsText }}
            </p>
          </template>
        </div>

        <footer
          v-if="plan.pages.length > 1"
          class="mt-3 border-t border-zinc-100 pt-1.5 text-right font-mono text-[9px] text-zinc-400 tabular-nums"
        >
          Page {{ page.pageNumber }} of {{ plan.pages.length }}
        </footer>
      </article>
    </div>
  </section>
</template>
