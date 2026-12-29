import type { Component } from 'vue';
import type { ToolId } from '@suite/core';

export type ToolModule = { readonly default: Component };
type ToolLoader = () => Promise<ToolModule>;

const TOOL_LOADERS: Readonly<Record<ToolId, ToolLoader>> = {
  pdf: () => import('@suite/tool-pdf'),
  'pdf-compress': () => import('@suite/tool-pdf-compress'),
  'pdf-to-image': () => import('@suite/tool-pdf-to-image'),
  'pdf-to-md': () => import('@suite/tool-pdf-to-md'),
  sign: () => import('@suite/tool-sign'),
  fill: () => import('@suite/tool-fill'),
  invoice: () => import('@suite/tool-invoice'),
  resume: () => import('@suite/tool-resume'),
  ocr: () => import('@suite/tool-ocr'),
  compress: () => import('@suite/tool-image-compress'),
  edit: () => import('@suite/tool-image-edit'),
  passport: () => import('@suite/tool-passport'),
  stitch: () => import('@suite/tool-stitch'),
  scan: () => import('@suite/tool-scan'),
  bg: () => import('@suite/tool-bg'),
  gif: () => import('@suite/tool-gif'),
  video: () => import('@suite/tool-video'),
  lock: () => import('@suite/tool-secret-locker'),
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
