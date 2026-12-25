import { onBeforeUnmount, onMounted } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import {
  createToolCleanupController,
  type ToolCleanupController,
  type ToolCleanupControllerOptions,
} from '@suite/core';

/**
 * Vue composable binding a Tool session's ObjectURL registry, managed Workers,
 * reversible Wipe hooks, terminal disposal hooks, and "Discard unsaved changes?" guard
 * to route leave, unmount, and beforeunload.
 */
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
