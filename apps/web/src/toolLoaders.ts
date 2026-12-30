import type { Component } from 'vue';
import type { ToolId } from '@tools/core';

export type ToolModule = { readonly default: Component };

const TOOL_LOADERS: Readonly<Record<ToolId, () => Promise<ToolModule>>> = {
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

const loaded = new Map<ToolId, ToolModule>();
const inflight = new Map<ToolId, Promise<ToolModule>>();

export function getCachedToolComponent(toolId: ToolId): Component | null {
  return import.meta.env.SSR ? null : (loaded.get(toolId)?.default ?? null);
}

export function loadToolModule(toolId: ToolId): Promise<ToolModule> {
  if (import.meta.env.SSR) return TOOL_LOADERS[toolId]();
  const cached = loaded.get(toolId);
  if (cached) return Promise.resolve(cached);
  const pending = inflight.get(toolId);
  if (pending) return pending;

  const promise = TOOL_LOADERS[toolId]()
    .then((mod) => {
      loaded.set(toolId, mod);
      return mod;
    })
    .finally(() => {
      inflight.delete(toolId);
    });
  inflight.set(toolId, promise);
  return promise;
}
