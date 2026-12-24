<script setup lang="ts">
import { ToolLazyLoader } from '@suite/ui';

const loadWorkbench = () => import('./ResumeWorkbench.vue');
</script>

<template>
  <ToolLazyLoader
    tool-id="resume"
    summary="Build ATS-clean selectable-text PDF resumes with portable .resume.json files."
    :load="loadWorkbench"
  />
</template>
