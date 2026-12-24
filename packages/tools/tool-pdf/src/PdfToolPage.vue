<script setup lang="ts">
import { getToolById } from '@suite/core';
import { ToolStubStage } from '@suite/ui';

const tool = getToolById('pdf');
</script>

<template>
  <ToolStubStage :tool />
</template>
