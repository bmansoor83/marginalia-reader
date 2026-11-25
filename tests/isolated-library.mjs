import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Set this before static imports open storage, even if the shell points at a real library.
if (process.env.NODE_TEST_CONTEXT) {
  const dir = mkdtempSync(path.join(tmpdir(), 'marginalia-test-worker-'));
  process.env.EBOOK_DATA_DIR = dir;
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
}
