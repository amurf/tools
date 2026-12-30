<script setup lang="ts">
import type { InlineRunKind, MarkdownPreviewBlock } from './layout-reconstructor.ts';

const { blocks } = defineProps<{
  blocks: readonly MarkdownPreviewBlock[];
}>();

const HEADING_META: Record<1 | 2 | 3, { readonly tag: string; readonly cls: string }> = {
  1: {
    tag: 'h2',
    cls: 'border-b border-border pb-1.5 text-lg font-semibold tracking-tight text-ink',
  },
  2: { tag: 'h3', cls: 'pt-1 text-base font-semibold tracking-tight text-ink' },
  3: { tag: 'h4', cls: 'pt-0.5 text-sm font-semibold text-ink' },
};

const RUN_META: Record<
  Exclude<InlineRunKind, 'text'>,
  { readonly tag: string; readonly cls: string }
> = {
  bold: { tag: 'strong', cls: 'font-semibold text-ink' },
  italic: { tag: 'em', cls: 'italic' },
  boldItalic: { tag: 'strong', cls: 'font-semibold italic text-ink' },
  code: {
    tag: 'code',
    cls: 'rounded border border-border bg-surface-subtle px-1 py-0.5 font-mono text-xs text-ink',
  },
};

const listIndentClass = (indent: number): string =>
  indent >= 2 ? 'ml-8' : indent === 1 ? 'ml-4' : '';
</script>

<template>
  <article
    aria-label="Formatted Markdown preview"
    class="space-y-4 overflow-y-auto rounded-lg border border-border bg-surface p-5 text-sm leading-relaxed text-ink"
  >
    <p v-if="blocks.length === 0" class="text-xs text-ink-muted">No formatted preview available.</p>

    <template v-for="(block, index) in blocks" :key="index">
      <component
        :is="HEADING_META[block.level].tag"
        v-if="block.kind === 'heading'"
        :class="HEADING_META[block.level].cls"
      >
        {{ block.text }}
      </component>

      <p v-else-if="block.kind === 'paragraph'" class="text-sm leading-relaxed text-ink-secondary">
        <template v-for="(run, rIdx) in block.runs" :key="rIdx">
          <template v-if="run.kind === 'text'">{{ run.text }}</template>
          <component :is="RUN_META[run.kind].tag" v-else :class="RUN_META[run.kind].cls">{{
            run.text
          }}</component>
        </template>
      </p>

      <component
        :is="block.ordered ? 'ol' : 'ul'"
        v-else-if="block.kind === 'list'"
        :class="[
          block.ordered ? 'list-decimal' : 'list-disc',
          'space-y-1 pl-5 text-sm text-ink-secondary',
        ]"
      >
        <li v-for="(item, iIdx) in block.items" :key="iIdx" :class="listIndentClass(item.indent)">
          <template v-for="(run, rIdx) in item.runs" :key="rIdx">
            <template v-if="run.kind === 'text'">{{ run.text }}</template>
            <component :is="RUN_META[run.kind].tag" v-else :class="RUN_META[run.kind].cls">{{
              run.text
            }}</component>
          </template>
        </li>
      </component>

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
              <td v-for="(cell, cIdx) in row" :key="cIdx" class="px-3 py-1.5">{{ cell }}</td>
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
