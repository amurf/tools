import { getCurrentInstance } from 'vue';

export function useHasEventListener(): (eventPropName: string) => boolean {
  const instance = getCurrentInstance();
  return (eventPropName: string): boolean => {
    const listener: unknown = instance?.vnode.props?.[eventPropName];
    return typeof listener === 'function' || Array.isArray(listener);
  };
}
