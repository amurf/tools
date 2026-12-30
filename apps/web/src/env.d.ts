/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}

declare module '@tools/ui/diagnostics' {
  import type { Component } from 'vue';
  const DiagnosticsBanner: Component;
  export default DiagnosticsBanner;
}
