import { getCurrentInstance } from 'vue';

/**
 * Returns true if the current component's parent passed at least one event listener
 * for `eventPropName` (e.g. `'onCancel'`), handling both single functions and Vue's
 * merged `Function[]` listener arrays.
 */
export function useHasEventListener(): (eventPropName: string) => boolean {
  const instance = getCurrentInstance();
  return (eventPropName: string): boolean => {
    const listener: unknown = instance?.vnode.props?.[eventPropName];
    return typeof listener === 'function' || Array.isArray(listener);
  };
}
