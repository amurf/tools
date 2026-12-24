import type { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, type BrowserContext, type Download, type Page } from '@playwright/test';

export async function setOfflineMode(
  context: BrowserContext,
  page: Page,
  offline: boolean,
): Promise<void> {
  await context.setOffline(offline);
  await page.evaluate((isOffline) => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => !isOffline,
    });
    window.dispatchEvent(new Event(isOffline ? 'offline' : 'online'));
  }, offline);
}

export async function readDownloadBuffer(download: Download): Promise<Buffer> {
  const filePath = await download.path();
  if (!filePath) {
    throw new Error(`Download ${download.suggestedFilename()} failed to produce a file path`);
  }
  return readFile(filePath);
}

declare global {
  interface Window {
    suiteStorageWrites?: string[];
    suiteCspViolations?: string[];
  }
}

export interface TelemetryRecord {
  externalRequests: string[];
  consoleErrors: string[];
  pageErrors: string[];
  cspViolations: string[];
}

export function requireBaseOrigin(baseURL: string | undefined): string {
  if (!baseURL) {
    throw new Error('Playwright baseURL is required');
  }
  return new URL(baseURL).origin;
}

export async function attachPrivacyMonitors(
  page: Page,
  baseOrigin: string,
): Promise<TelemetryRecord> {
  const record: TelemetryRecord = {
    externalRequests: [],
    consoleErrors: [],
    pageErrors: [],
    cspViolations: [],
  };

  await page.addInitScript(() => {
    const storageWrites: string[] = [];
    const cspViolations: string[] = [];
    window.suiteStorageWrites = storageWrites;
    window.suiteCspViolations = cspViolations;

    const origSetItem: unknown = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      'setItem',
    )?.value;
    if (typeof origSetItem === 'function') {
      Storage.prototype.setItem = function (key: string, value: string) {
        storageWrites.push(`Storage.setItem(${key})`);
        Reflect.apply(origSetItem, this, [key, value]);
      };
    }

    const origRemoveItem: unknown = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      'removeItem',
    )?.value;
    if (typeof origRemoveItem === 'function') {
      Storage.prototype.removeItem = function (key: string) {
        storageWrites.push(`Storage.removeItem(${key})`);
        Reflect.apply(origRemoveItem, this, [key]);
      };
    }

    if ('indexedDB' in window) {
      const origOpen = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name: string, version?: number) => {
        storageWrites.push(`indexedDB.open(${name})`);
        return origOpen(name, version);
      };
    }

    document.addEventListener('securitypolicyviolation', (event) => {
      cspViolations.push(`${event.violatedDirective}: ${event.blockedURI}`);
    });
  });

  page.on('request', (request) => {
    const url = request.url();
    if (url.startsWith('data:') || url.startsWith('blob:')) {
      return;
    }
    const origin = new URL(url).origin;
    if (origin !== baseOrigin) {
      record.externalRequests.push(url);
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      record.consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (error) => {
    record.pageErrors.push(error.message);
  });

  return record;
}

export async function assertZeroStorageAndNoInlineScripts(
  page: Page,
  record: TelemetryRecord,
  options: { readonly allowExpectedOfflineFetchErrors?: boolean } = {},
): Promise<void> {
  const snapshot = await page.evaluate(async () => {
    let idbCount = 0;
    if ('indexedDB' in window && typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      idbCount = dbs.length;
    }
    const inlineScripts = document.querySelectorAll('script:not([src])').length;
    const inlineStyles = document.querySelectorAll('style').length;
    return {
      localStorageLength: localStorage.length,
      sessionStorageLength: sessionStorage.length,
      idbCount,
      storageWrites: window.suiteStorageWrites ?? [],
      cspViolations: window.suiteCspViolations ?? [],
      inlineScripts,
      inlineStyles,
    };
  });

  const unexpectedConsoleErrors = options.allowExpectedOfflineFetchErrors
    ? record.consoleErrors.filter(
        (msg) =>
          !/FetchEvent\.respondWith|Failed to load resource|Fetch API cannot load.*\.wasm|net::ERR_/i.test(
            msg,
          ),
      )
    : record.consoleErrors;

  expect(record.externalRequests, 'Zero requests outside self origin').toEqual([]);
  expect(unexpectedConsoleErrors, 'Zero console errors').toEqual([]);
  expect(record.pageErrors, 'Zero uncaught page errors').toEqual([]);
  expect(snapshot.cspViolations, 'Zero CSP violations').toEqual([]);
  expect(snapshot.inlineScripts, 'Zero inline <script> tags').toBe(0);
  expect(snapshot.inlineStyles, 'Zero inline <style> tags').toBe(0);
  expect(snapshot.localStorageLength, 'Zero localStorage entries').toBe(0);
  expect(snapshot.sessionStorageLength, 'Zero sessionStorage entries').toBe(0);
  expect(snapshot.idbCount, 'Zero IndexedDB databases').toBe(0);
  expect(snapshot.storageWrites, 'Zero browser storage write calls').toEqual([]);
}
