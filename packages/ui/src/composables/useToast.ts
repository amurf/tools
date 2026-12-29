import { ref, type Ref } from 'vue';

export type ToastTone = 'default' | 'success' | 'warning' | 'danger';

export interface ToastController {
  readonly message: Ref<string>;
  readonly tone: Ref<ToastTone>;
  readonly show: (text: string, nextTone?: ToastTone) => void;
  readonly dismiss: () => void;
}

/**
 * Shared reactive toast state for Tool workbenches paired with `<SuiteToast>`.
 */
export function useToast(defaultTone: ToastTone = 'default'): ToastController {
  const message = ref('');
  const tone = ref<ToastTone>(defaultTone);

  function show(text: string, nextTone: ToastTone = defaultTone): void {
    tone.value = nextTone;
    message.value = text;
  }

  function dismiss(): void {
    message.value = '';
  }

  return {
    message,
    tone,
    show,
    dismiss,
  };
}
