import type { Component } from 'vue';
import type { ToolId } from '@tools/core';

export type ToolModule = { readonly default: Component };
type ToolLoader = () => Promise<ToolModule>;

const TOOL_LOADERS: Readonly<Record<ToolId, ToolLoader>> = {
  pdf: () => import('@tools/pdf'),
  'pdf-compress': () => import('@tools/pdf-compress'),
  'pdf-to-image': () => import('@tools/pdf-to-image'),
  'pdf-to-md': () => import('@tools/pdf-to-md'),
  sign: () => import('@tools/sign'),
  fill: () => import('@tools/fill'),
  invoice: () => import('@tools/invoice'),
  resume: () => import('@tools/resume'),
  ocr: () => import('@tools/ocr'),
  compress: () => import('@tools/image-compress'),
  edit: () => import('@tools/image-edit'),
  passport: () => import('@tools/passport'),
  stitch: () => import('@tools/stitch'),
  scan: () => import('@tools/scan'),
  bg: () => import('@tools/bg'),
  gif: () => import('@tools/gif'),
  video: () => import('@tools/video'),
  lock: () => import('@tools/secret-locker'),
};

const loadedToolModules = new Map<ToolId, ToolModule>();
const inflightToolLoads = new Map<ToolId, Promise<ToolModule>>();

export function getCachedToolComponent(toolId: ToolId): Component | null {
  if (import.meta.env.SSR) return null;
  return loadedToolModules.get(toolId)?.default ?? null;
}

export function loadToolModule(toolId: ToolId): Promise<ToolModule> {
  if (!import.meta.env.SSR) {
    const cached = loadedToolModules.get(toolId);
    if (cached) return Promise.resolve(cached);
    const inflight = inflightToolLoads.get(toolId);
    if (inflight) return inflight;
  }

  const promise = TOOL_LOADERS[toolId]().then(
    (mod) => {
      if (!import.meta.env.SSR) {
        loadedToolModules.set(toolId, mod);
        inflightToolLoads.delete(toolId);
      }
      return mod;
    },
    (error: unknown) => {
      if (!import.meta.env.SSR) {
        inflightToolLoads.delete(toolId);
      }
      throw error;
    },
  );

  if (!import.meta.env.SSR) {
    inflightToolLoads.set(toolId, promise);
  }
  return promise;
}
