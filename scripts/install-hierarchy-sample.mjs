import { readFile } from 'node:fs/promises';
import { installHierarchySample } from '../src/lib/server/hierarchy-sample.ts';

const bytes = new Uint8Array(await readFile(new URL('../fixtures/map-of-quiet-tides.epub', import.meta.url)));
const result = await installHierarchySample(bytes);
console.log(`${result.created ? 'Installed' : 'Found'} “The Map of Quiet Tides” as ${result.bookId}; prepared analysis ${result.analysisUpdated ? 'saved' : 'already current'}.`);
