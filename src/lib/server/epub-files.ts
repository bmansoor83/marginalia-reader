import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** IDs are also filenames. Keep fixture IDs, but exclude separators, ADS and device names. */
export function epubFilename(id: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(id)) throw Error('Invalid book ID');
  return `${id}.epub`;
}

/** SQLite also opens sidecars by pathname, so reject aliases before it opens them. */
export function assertLibraryDatabaseFiles(library: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = path.join(library, `library.sqlite${suffix}`);
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || realpathSync.native(file) !== file) throw Error('Unsafe library database file');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** An explicit library root may be an alias; its books directory and files may not be links. */
export function libraryEpubFiles(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const library = realpathSync.native(directory);
  const root = path.join(library, 'books');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  function checkRoot() {
    if (!lstatSync(root).isDirectory() || lstatSync(root).isSymbolicLink() || realpathSync.native(root) !== root) throw Error('Unsafe EPUB directory');
  }
  checkRoot();
  function target(id: string) { checkRoot(); return path.join(root, epubFilename(id)); }
  function regular(file: string): boolean {
    const stat = lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && realpathSync.native(file) === file;
  }
  function existingTarget(id: string): string | null {
    const file = target(id);
    try { if (!regular(file)) throw Error('Unsafe EPUB file'); return file; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  function existing(id: string, storedPath: string): string | null {
    try {
      const file = target(id), filename = epubFilename(id);
      // New portable paths, and historical absolute / cwd-relative paths, must
      // all resolve to this library's exact file. Never fall back to another library.
      const candidates = path.isAbsolute(storedPath) ? [storedPath]
        : storedPath === filename ? [path.join(root, storedPath)]
        : [path.resolve(library, storedPath), path.resolve(storedPath)];
      if (!candidates.some(candidate => {
        try { return !lstatSync(candidate).isSymbolicLink() && realpathSync.native(candidate) === file; } catch { return false; }
      })) return null;
      return regular(file) ? file : null;
    } catch { return null; }
  }
  function read(id: string, storedPath: string): Uint8Array | null {
    const file = existing(id, storedPath);
    if (!file) return null;
    let descriptor: number | undefined;
    try {
      const before = lstatSync(file, { bigint: true });
      descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      const opened = fstatSync(descriptor, { bigint: true });
      if (!opened.isFile() || opened.nlink !== 1n || opened.dev !== before.dev || opened.ino !== before.ino) return null;
      checkRoot();
      return new Uint8Array(readFileSync(descriptor));
    } catch { return null; }
    finally { if (descriptor !== undefined) closeSync(descriptor); }
  }
  return { library, root, target, existingTarget, existing, read, storedPath: (id: string) => `books/${epubFilename(id)}` };
}
