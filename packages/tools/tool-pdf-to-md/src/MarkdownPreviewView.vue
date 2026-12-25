<script setup lang="ts">
import type { MarkdownPreviewBlock } from './layout-reconstructor.ts';

const { blocks } = defineProps<{
  blocks: readonly MarkdownPreviewBlock[];
}>();

function listIndentClass(indent: number): string {
  if (indent >= 2) return 'ml-8';
  if (indent === 1) return 'ml-4';
  return '';
}
</script>

<template>
  <article
    aria-label="Formatted Markdown preview"
    class="space-y-4 overflow-y-auto rounded-lg border border-border bg-surface p-5 text-sm leading-relaxed text-ink"
  >
    <p v-if="blocks.length === 0" class="text-xs text-ink-muted">No formatted preview available.</p>

    <template v-for="(block, index) in blocks" :key="index">
      <h2
        v-if="block.kind === 'heading' && block.level === 1"
        class="border-b border-border pb-1.5 text-lg font-semibold tracking-tight text-ink"
      >
        {{ block.text }}
      </h2>
      <h3
        v-else-if="block.kind === 'heading' && block.level === 2"
        class="pt-1 text-base font-semibold tracking-tight text-ink"
      >
        {{ block.text }}
      </h3>
      <h4 v-else-if="block.kind === 'heading'" class="pt-0.5 text-sm font-semibold text-ink">
        {{ block.text }}
      </h4>

      <p v-else-if="block.kind === 'paragraph'" class="text-sm leading-relaxed text-ink-secondary">
        <template v-for="(run, rIdx) in block.runs" :key="rIdx">
          <strong v-if="run.kind === 'bold'" class="font-semibold text-ink">{{ run.text }}</strong>
          <em v-else-if="run.kind === 'italic'" class="italic">{{ run.text }}</em>
          <strong v-else-if="run.kind === 'boldItalic'" class="font-semibold italic text-ink">{{
            run.text
          }}</strong>
          <code
            v-else-if="run.kind === 'code'"
            class="rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono text-xs text-ink"
          >
            {{ run.text }}
          </code>
          <template v-else>{{ run.text }}</template>
        </template>
      </p>

      <ol
        v-else-if="block.kind === 'list' && block.ordered"
        class="list-decimal space-y-1 pl-5 text-sm text-ink-secondary"
      >
        <li v-for="(item, iIdx) in block.items" :key="iIdx" :class="listIndentClass(item.indent)">
          <template v-for="(run, rIdx) in item.runs" :key="rIdx">
            <strong v-if="run.kind === 'bold'" class="font-semibold text-ink">{{
              run.text
            }}</strong>
            <em v-else-if="run.kind === 'italic'" class="italic">{{ run.text }}</em>
            <strong v-else-if="run.kind === 'boldItalic'" class="font-semibold italic text-ink">{{
              run.text
            }}</strong>
            <code
              v-else-if="run.kind === 'code'"
              class="rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono text-xs text-ink"
            >
              {{ run.text }}
            </code>
            <template v-else>{{ run.text }}</template>
          </template>
        </li>
      </ol>

      <ul
        v-else-if="block.kind === 'list'"
        class="list-disc space-y-1 pl-5 text-sm text-ink-secondary"
      >
        <li v-for="(item, iIdx) in block.items" :key="iIdx" :class="listIndentClass(item.indent)">
          <template v-for="(run, rIdx) in item.runs" :key="rIdx">
            <strong v-if="run.kind === 'bold'" class="font-semibold text-ink">{{
              run.text
            }}</strong>
            <em v-else-if="run.kind === 'italic'" class="italic">{{ run.text }}</em>
            <strong v-else-if="run.kind === 'boldItalic'" class="font-semibold italic text-ink">{{
              run.text
            }}</strong>
            <code
              v-else-if="run.kind === 'code'"
              class="rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono text-xs text-ink"
            >
              {{ run.text }}
            </code>
            <template v-else>{{ run.text }}</template>
          </template>
        </li>
      </ul>

      <div v-else-if="block.kind === 'table'" class="overflow-x-auto rounded border border-border">
        <table class="w-full border-collapse text-left text-xs">
          <thead class="border-b border-border bg-surface-subtle text-ink">
            <tr>
              <th v-for="(header, hIdx) in block.headers" :key="hIdx" class="px-3 py-2 font-medium">
                {{ header }}
              </th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border text-ink-secondary">
            <tr v-for="(row, rIdx) in block.rows" :key="rIdx">
              <td v-for="(cell, cIdx) in row" :key="cIdx" class="px-3 py-1.5">
                {{ cell }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <pre
        v-else-if="block.kind === 'code'"
        class="overflow-x-auto rounded-md border border-border bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink"
      ><code>{{ block.content }}</code></pre>

      <hr v-else-if="block.kind === 'hr'" class="border-t border-border" />
    </template>
  </article>
</template>
