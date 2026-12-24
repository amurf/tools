<script setup lang="ts">
import { getToolById } from '@suite/core';
import { ToolStubStage } from '@suite/ui';

const tool = getToolById('compress');
</script>

<template>
  <ToolStubStage :tool />
</template>
