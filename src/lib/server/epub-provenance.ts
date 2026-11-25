import { createHash } from 'node:crypto';

export const EPUB_OFFLINE_POLICY_VERSION = 1;
type Provenance = Readonly<{ version: number; sha256: string }>;
const imported = new WeakMap<Uint8Array, Provenance>();
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Called only after the importer has completed every archive policy pass. */
export function recordSanitizedImport(bytes: Uint8Array): void {
  imported.set(bytes, Object.freeze({ version: EPUB_OFFLINE_POLICY_VERSION, sha256: digest(bytes) }));
}

/** Serialized metadata and arbitrary saveBook bytes cannot supply this capability. */
export function trustedSanitizedImport(bytes: Uint8Array): Provenance | null {
  const provenance = imported.get(bytes);
  return provenance && provenance.sha256 === digest(bytes) ? provenance : null;
}
