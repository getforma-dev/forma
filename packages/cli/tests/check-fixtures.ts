// Fake app packages for the compiler layer's fast tests: an ESM
// @getforma/compiler that exports only `import` (as 3.2.0 does) with a
// formaSsrPlugin that reports what comment markers in the entry say, and a CJS
// esbuild whose build() drives plugins the way esbuild does (setup, onStart,
// onEnd, a rejection carrying `errors`). It bundles nothing: the bundle of the
// pages (FORMA-586) gets an answer without a metafile from it, and the tests of
// what the build refuses install the real esbuild (installRealEsbuild). The
// real packages run in the slow suite (tests/slow/).
//
// Markers in an entry file:
//   // report: CODE LINE COL message   a diagnostic
//   // note: CODE LINE COL message     a non-strict diagnostic
//   // throw: CODE LINE COL message    a thrown refusal: reported, then the walk stops
//   // pageerror: text                  a page-level onEnd error with no location
//   // esbuild: LINE COL message       an uncoded esbuild error at that place

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { makeStack, write } from './fixtures.js';

const OWN_ESBUILD = path.dirname(createRequire(import.meta.url).resolve('esbuild/package.json'));

/**
 * Puts the REAL esbuild under `npmDir/node_modules`, in place of a stand-in:
 * this package's own install, its scripts copied and the platform package
 * beside it, which holds its program (10 MB), linked, so that an app costs no
 * disk. Never a hard link to the program: macOS now and then kills a program
 * that is started through a new one while another process links the same file.
 * `copy` is for a test that looks for the running program by its path in the
 * app, or that changes it.
 *
 * The real esbuild bundles what a page imports (FORMA-586), and the fixtures
 * install a Forma package as its package.json alone. Each of them gets an
 * entry file here, a CommonJS module, from which every name can be imported:
 * the app then builds as one with the real packages does.
 */
export function installRealEsbuild(npmDir: string, { copy = false }: { copy?: boolean } = {}): void {
  const nm = path.join(npmDir, 'node_modules');
  rmSync(path.join(nm, 'esbuild'), { recursive: true, force: true });
  cpSync(OWN_ESBUILD, path.join(nm, 'esbuild'), { recursive: true });
  const platforms = path.join(path.dirname(OWN_ESBUILD), '@esbuild');
  rmSync(path.join(nm, '@esbuild'), { recursive: true, force: true });
  for (const name of existsSync(platforms) ? readdirSync(platforms) : []) {
    const to = path.join(nm, '@esbuild', name);
    mkdirSync(path.dirname(to), { recursive: true });
    if (copy) cpSync(path.join(platforms, name), to, { recursive: true });
    else symlinkSync(path.join(platforms, name), to, 'junction');
  }
  const forma = path.join(nm, '@getforma');
  for (const name of existsSync(forma) ? readdirSync(forma) : []) {
    const entry = path.join(forma, name, 'index.js');
    if (name !== 'compiler' && !existsSync(entry) && existsSync(path.join(forma, name, 'package.json'))) write(entry, 'module.exports = {};\n');
  }
}

export const FAKE_COMPILER = `
import { readFileSync } from 'node:fs';
export const DIAGNOSTIC_CATALOGUE = Object.freeze([
  { code: 'BUILD-205', title: 'Fake note', why: 'why-205', fix: 'fix-205', strict: false },
  { code: 'BUILD-501', title: 'Fake signal init', why: 'why-501', fix: 'fix-501', strict: true },
  { code: 'BUILD-610', title: 'Invalid declared page props', why: 'why-610', fix: 'fix-610', strict: true },
]);
export function formaSsrPlugin(options) {
  (globalThis.__formaFakeCalls ??= []).push({ page: options.page, navigationOwner: options.navigationOwner === true, entryPoint: options.entryPoint, clientEntryPoint: options.clientEntryPoint });
  let diagnostics = [];
  return {
    name: 'fake-forma-ssr',
    setup(build) {
      if (build.initialOptions.write !== false) throw new Error('formaSsrPlugin requires esbuild write:false');
      if (build.initialOptions.packages !== 'external' || build.initialOptions.bundle !== true) throw new Error('fake: expected bundle:true, packages:external');
      build.onStart(() => {
        diagnostics = [];
        console.log('   IR emitted (real): fake');
        console.warn('   IR: fake noise');
        const src = readFileSync(options.entryPoint, 'utf8');
        for (const m of src.matchAll(/\\/\\/ (report|note|throw): (\\S+) (\\d+) (\\d+) (.*)/g)) {
          const [, kind, code, line, column, message] = m;
          const text = kind === 'throw' ? code + ' ' + options.entryPoint + ':' + line + ':' + column + ': ' + message : message;
          diagnostics.push({ code, file: options.entryPoint, line: Number(line), column: Number(column), message: text, why: 'not from here', fix: 'not from here', strict: kind !== 'note' });
          if (kind === 'throw') break;
        }
        options.onDiagnostics?.(diagnostics, options.page);
      });
      build.onEnd((result) => {
        if (result.errors.length) return;
        const errors = diagnostics.filter((d) => d.strict).map((d) => ({ id: d.code, text: d.code + ' ' + d.message, location: { file: d.file, line: d.line, column: d.column - 1 } }));
        for (const m of readFileSync(options.entryPoint, 'utf8').matchAll(/\\/\\/ pageerror: (.*)/g)) errors.push({ text: m[1] });
        return errors.length ? { errors } : undefined;
      });
    },
  };
}
`;

export const FAKE_ESBUILD = `
const fs = require('fs');
const path = require('path');
exports.build = async (options) => {
  // The bundle of the pages (src/core/bundle.ts) asks for a metafile. A stand-in
  // has none to give: check then finds the files by its own walk, and judges nothing.
  if (options.metafile) return { errors: [], warnings: [], outputFiles: [] };
  const starts = [];
  const ends = [];
  const api = { initialOptions: options, onStart: (f) => starts.push(f), onEnd: (f) => ends.push(f), onLoad() {}, onResolve() {} };
  for (const plugin of options.plugins || []) plugin.setup(api);
  for (const f of starts) await f();
  const errors = [];
  for (const entry of options.entryPoints) {
    const file = path.resolve(options.absWorkingDir, entry);
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\\/\\/ esbuild: (\\d+) (\\d+) (.*)/g)) {
      errors.push({ id: '', text: m[3], location: { file: path.relative(options.absWorkingDir, file), line: Number(m[1]), column: Number(m[2]) } });
    }
  }
  const result = { errors, warnings: [], outputFiles: [] };
  for (const f of ends) {
    const r = await f(result);
    if (r && r.errors && r.errors.length) errors.push(...r.errors);
  }
  if (errors.length) {
    const err = new Error('Build failed with ' + errors.length + ' error(s)');
    err.errors = errors;
    throw err;
  }
  return result;
};
exports.stop = () => { globalThis.__formaFakeStops = (globalThis.__formaFakeStops || 0) + 1; };
`;

export const BUILD_TS = `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  routes: { '/': { js: ['home'], css: [] }, '/about': { js: ['about'], css: [] } },
  outputDir: 'dist',
});
`;

/** Installs the fake compiler and esbuild under `npmDir/node_modules`. */
export function installFakeToolchain(npmDir: string, opts: { compiler?: boolean; esbuild?: boolean } = {}): void {
  const nm = path.join(npmDir, 'node_modules');
  if (opts.compiler ?? true) {
    write(
      path.join(nm, '@getforma', 'compiler', 'package.json'),
      JSON.stringify({
        name: '@getforma/compiler',
        version: '3.2.0',
        type: 'module',
        exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
      }),
    );
    write(path.join(nm, '@getforma', 'compiler', 'dist', 'index.js'), FAKE_COMPILER);
  }
  if (opts.esbuild ?? true) {
    write(path.join(nm, 'esbuild', 'package.json'), JSON.stringify({ name: 'esbuild', version: '0.28.2', main: 'lib/main.js' }));
    write(path.join(nm, 'esbuild', 'lib', 'main.js'), FAKE_ESBUILD);
  }
}

/** A stack app with the fake toolchain, a build.ts and the given page sources. */
export function makeCheckApp(
  root: string,
  pages: { home?: string; about?: string } = {},
  buildTs: string = BUILD_TS,
): string {
  makeStack(root, { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
  const admin = path.join(root, 'admin');
  installFakeToolchain(admin);
  write(path.join(admin, 'build.ts'), buildTs);
  write(path.join(admin, 'src', 'home', 'app.tsx'), pages.home ?? "import { mount } from '@getforma/core';\n");
  write(path.join(admin, 'src', 'about', 'app.tsx'), pages.about ?? "import { mount } from '@getforma/core';\n");
  return root;
}
