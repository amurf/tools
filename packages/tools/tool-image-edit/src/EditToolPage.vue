<script setup lang="ts">
import { getToolById } from '@suite/core';
import { ToolStubStage } from '@suite/ui';

const tool = getToolById('edit');
</script>

<template>
  <ToolStubStage :tool />
</template>
