import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nextEnv from '@next/env';

nextEnv.loadEnvConfig(process.cwd(), false);
const roots = ['.data', process.env.EBOOK_DATA_DIR].filter(Boolean).map(dir => path.resolve(dir));
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return !relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
};

// Next's Windows trace matching can retain runtime data despite configured exclusions.
// Deployment tooling resolves each trace entry relative to its own manifest.
for (const entry of await readdir('.next', { recursive: true })) {
  if (!entry.endsWith('.nft.json')) continue;
  const manifest = path.resolve('.next', entry);
  const trace = JSON.parse(await readFile(manifest, 'utf8'));
  const files = trace.files.filter(file => {
    const absolute = path.resolve(path.dirname(manifest), file);
    return !roots.some(root => inside(root, absolute)) && !absolute.split(path.sep).includes('.owner-access');
  });
  if (files.length !== trace.files.length) {
    await writeFile(manifest, JSON.stringify({ ...trace, files }));
  }
}
