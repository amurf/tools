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
    toolsStorageWrites?: string[];
    toolsCspViolations?: string[];
    toolsReportStorageWrite?: (entry: string) => void;
    toolsReportCspViolation?: (entry: string) => void;
  }
}

export interface TelemetryRecord {
  externalRequests: string[];
  consoleErrors: string[];
  pageErrors: string[];
  cspViolations: string[];
  storageWrites: string[];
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
    storageWrites: [],
  };

  // Expose host bindings so CSP violations and storage writes persist across mid-test navigations & reloads
  await page.exposeFunction('toolsReportStorageWrite', (entry: string) => {
    record.storageWrites.push(entry);
  });
  await page.exposeFunction('toolsReportCspViolation', (entry: string) => {
    record.cspViolations.push(entry);
  });

  await page.addInitScript(() => {
    const storageWrites: string[] = [];
    const cspViolations: string[] = [];
    window.toolsStorageWrites = storageWrites;
    window.toolsCspViolations = cspViolations;

    const recordStorage = (entry: string) => {
      storageWrites.push(entry);
      window.toolsReportStorageWrite?.(entry);
    };

    const origSetItem: unknown = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      'setItem',
    )?.value;
    if (typeof origSetItem === 'function') {
      Storage.prototype.setItem = function (key: string, value: string) {
        recordStorage(`Storage.setItem(${key})`);
        Reflect.apply(origSetItem, this, [key, value]);
      };
    }

    const origRemoveItem: unknown = Object.getOwnPropertyDescriptor(
      Storage.prototype,
      'removeItem',
    )?.value;
    if (typeof origRemoveItem === 'function') {
      Storage.prototype.removeItem = function (key: string) {
        recordStorage(`Storage.removeItem(${key})`);
        Reflect.apply(origRemoveItem, this, [key]);
      };
    }

    const origClear: unknown = Object.getOwnPropertyDescriptor(Storage.prototype, 'clear')?.value;
    if (typeof origClear === 'function') {
      Storage.prototype.clear = function () {
        recordStorage('Storage.clear()');
        Reflect.apply(origClear, this, []);
      };
    }

    if ('indexedDB' in window) {
      const origOpen = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name: string, version?: number) => {
        recordStorage(`indexedDB.open(${name})`);
        return origOpen(name, version);
      };
      const origDeleteDatabase = indexedDB.deleteDatabase.bind(indexedDB);
      indexedDB.deleteDatabase = (name: string) => {
        recordStorage(`indexedDB.deleteDatabase(${name})`);
        return origDeleteDatabase(name);
      };
    }

    document.addEventListener('securitypolicyviolation', (event) => {
      const entry = `${event.violatedDirective}: ${event.blockedURI}`;
      cspViolations.push(entry);
      window.toolsReportCspViolation?.(entry);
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
  options: {
    readonly allowExpectedOfflineFetchErrors?: boolean;
    readonly allowExpectedNotFoundError?: boolean;
  } = {},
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
      storageWrites: window.toolsStorageWrites ?? [],
      cspViolations: window.toolsCspViolations ?? [],
      inlineScripts,
      inlineStyles,
    };
  });

  const unexpectedConsoleErrors = record.consoleErrors.filter((msg) => {
    if (
      options.allowExpectedOfflineFetchErrors &&
      /FetchEvent\.respondWith|Failed to load resource|Fetch API cannot load.*\.wasm|net::ERR_/i.test(
        msg,
      )
    ) {
      return false;
    }
    if (
      options.allowExpectedNotFoundError &&
      /Failed to load resource:.*404 \(Not Found\)/i.test(msg)
    ) {
      return false;
    }
    return true;
  });

  const allCspViolations = [...new Set([...record.cspViolations, ...snapshot.cspViolations])];
  const allStorageWrites = [...new Set([...record.storageWrites, ...snapshot.storageWrites])];

  expect(record.externalRequests, 'Zero requests outside self origin').toEqual([]);
  expect(unexpectedConsoleErrors, 'Zero console errors').toEqual([]);
  expect(record.pageErrors, 'Zero uncaught page errors').toEqual([]);
  expect(allCspViolations, 'Zero CSP violations').toEqual([]);
  expect(snapshot.inlineScripts, 'Zero inline <script> tags').toBe(0);
  expect(snapshot.inlineStyles, 'Zero inline <style> tags').toBe(0);
  expect(snapshot.localStorageLength, 'Zero localStorage entries').toBe(0);
  expect(snapshot.sessionStorageLength, 'Zero sessionStorage entries').toBe(0);
  expect(snapshot.idbCount, 'Zero IndexedDB databases').toBe(0);
  expect(allStorageWrites, 'Zero browser storage write calls').toEqual([]);
}
