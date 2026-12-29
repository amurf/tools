import { ref, type Ref } from 'vue';

export type ToastTone = 'default' | 'success' | 'warning' | 'danger';

export interface ToastController {
  readonly message: Ref<string>;
  readonly tone: Ref<ToastTone>;
  /** Monotonic trigger counter so identical repeated toasts restart `<SuiteToast>` auto-dismiss timers. */
  readonly trigger: Ref<number>;
  readonly show: (text: string, nextTone?: ToastTone) => void;
  readonly dismiss: () => void;
}

/**
 * Shared reactive toast state for Tool workbenches paired with `<SuiteToast>`.
 */
export function useToast(defaultTone: ToastTone = 'default'): ToastController {
  const message = ref('');
  const tone = ref<ToastTone>(defaultTone);
  const trigger = ref(0);

  function show(text: string, nextTone: ToastTone = defaultTone): void {
    tone.value = nextTone;
    message.value = text;
    trigger.value += 1;
  }

  function dismiss(): void {
    message.value = '';
  }

  return {
    message,
    tone,
    trigger,
    show,
    dismiss,
  };
}
