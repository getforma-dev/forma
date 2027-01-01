// Writes the files of a guide's catalog, as the Forma build does for an application: `node write.mjs <folder of catalog.ts>`.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeCatalog } from '@getforma/a2ui/build';

const folder = resolve(process.argv[2]);
const { default: declared } = await import(pathToFileURL(`${folder}/catalog.ts`).href);
console.log(writeCatalog(declared, folder, { check: process.argv.includes('--check') }));
