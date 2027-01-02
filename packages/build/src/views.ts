/**
 * @getforma/build: the compiled modules a server draws the components of an A2UI catalog with (FORMA-570). One module for
 * each view, so that a change in one view changes one file, and beside them the catalog's `server.json`.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { CompilerDiagnostic } from './diagnostics.js';
import type { CatalogManifest } from './types.js';

/**
 * What is used of `@getforma/compiler`, which is an optional peer: the caller has loaded it.
 * @internal
 */
export interface ViewCompiler {
  collectDiagnostics<T>(run: () => T): { result: T; diagnostics: CompilerDiagnostic[] };
  generateRealIr(entry: string): { readonly binary: Uint8Array } | null;
}

/**
 * The modules by the component's name, without those that the compiler refused, and all that it said.
 * @internal
 */
export interface CompiledViews {
  readonly modules: ReadonlyMap<string, Uint8Array>;
  readonly diagnostics: readonly CompilerDiagnostic[];
}

/**
 * Compiles each file as the component it is named after. `near` is a folder that can be written to, on the drive of the
 * files: the compiler starts at an entry on disk and follows relative imports only. Nothing stays there, and nothing of
 * its path is in a module.
 *
 * Exported for the build and the tests of this repository's own `@getforma/a2ui`, and no promise to anyone else: an
 * application names `catalogs` in its build.
 * @internal
 */
export function compileViews(compiler: ViewCompiler, files: readonly string[], near: string): CompiledViews {
  const modules = new Map<string, Uint8Array>();
  const diagnostics: CompilerDiagnostic[] = [];
  const scratch = realpathSync(mkdtempSync(join(near, '.forma-views-')));
  try {
    for (const file of files) {
      const name = basename(file).replace(/\.tsx?$/, '');
      const entry = join(scratch, `${name}.ts`);
      const view = relative(scratch, realpathSync(file)).replaceAll('\\', '/');
      writeFileSync(entry, `import { mount } from '@getforma/core';\nimport { ${name} } from ${JSON.stringify(view)};\nmount(() => ${name}({}), '#app');\n`);
      let thrown: unknown;
      const { result, diagnostics: found } = compiler.collectDiagnostics(() => {
        try {
          return compiler.generateRealIr(entry);
        } catch (error) {
          thrown = error; // Some refusals are reported and thrown. What was reported has the place.
          return null;
        }
      });
      diagnostics.push(...found);
      if (found.some(({ strict }) => strict)) continue;
      if (!result) throw thrown ?? new Error(`BUILD-606 ${file} gave no module, and the compiler does not say why`);
      modules.set(name, result.binary);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { modules, diagnostics };
}

/** How a compiled module begins (`signature` in fmir-constants.json). */
const SIGNATURE = Buffer.from('\x89FMI\r\n\x1a\n', 'latin1');
export const isModule = (bytes: Buffer): boolean => bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE);

/** One catalog as a server needs it. `server` is its `server.json`. */
export interface ServerCatalog {
  readonly id: string;
  readonly server: CatalogManifest['server'];
  readonly modules: ReadonlyMap<string, Uint8Array>;
}

/** The manifest's `catalogs`, and the files that it names. */
export interface ServerViews {
  readonly catalogs: Record<string, CatalogManifest>;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/** A name holds the hash of its content, as a page's module has it: two views of one name are two files unless they are the same. */
export function serverViews(served: readonly ServerCatalog[]): ServerViews {
  const files = new Map<string, Uint8Array>();
  const catalogs = Object.fromEntries(served.map(({ id, server, modules }) => [id, {
    views: Object.fromEntries([...modules].map(([name, bytes]) => {
      const file = `${name}.${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.ir`;
      files.set(file, bytes);
      return [name, file];
    })),
    server,
  }]));
  return { catalogs, files };
}
