import { onBeforeUnmount, onMounted } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import {
  createToolCleanupController,
  type ToolCleanupController,
  type ToolCleanupControllerOptions,
} from '@tools/core';

export function useToolSession(options?: ToolCleanupControllerOptions): ToolCleanupController {
  const controller = createToolCleanupController(options);

  onBeforeRouteLeave(() => controller.confirmLeave());

  onMounted(() => {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', controller.handleBeforeUnload);
    }
  });

  onBeforeUnmount(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', controller.handleBeforeUnload);
    }
    controller.dispose();
  });

  return controller;
}
