import type { BrowserContext } from 'playwright-core';
export function trustedReaderOrigin(input: string): string;
export function readerURL(origin: string, input: string | URL | Request): URL;
export function createOwnerAccess(origin: string, options?: { dataDirectory?: string; readyTimeoutMs?: number }): Promise<{
  fetch: typeof fetch;
  pairBrowser(context: BrowserContext): Promise<void>;
}>;
