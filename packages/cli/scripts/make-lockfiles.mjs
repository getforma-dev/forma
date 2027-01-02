#!/usr/bin/env node
// Writes lockfiles/<starter>.json: the admin/package-lock.json that forma new
// puts into a new app in place of the one that create-app brings (FORMA-684).
//
//   node scripts/make-lockfiles.mjs      needs the npm registry
//
// Run it again when the pinned create-app or a version in NEWER changes, then
// read the difference and run tests/forma-684.test.ts, which holds the files to
// what forma new promises. npm 10, 11 and 12 write them alike.
//
// Why: in create-app 3.2.0's own lockfiles packages stand nested below the Forma
// package that asks for them and at the top as well, and npm install takes both
// away. So npm writes these itself, from the starter's package.json with the
// ranges of NEWER, for every platform. First with each other package that stands at
// the top of the starter's lockfile pinned at its version, and then without the
// pins: npm keeps what it has locked. Where @getforma/build and the compiler had an
// older copy nested below them, they use the one at the top now: esbuild 0.28.2 for
// 0.28.1, @babel/parser 7.29.9 and @babel/traverse 7.29.10 for 7.29.8, and
// @jridgewell/sourcemap-codec 1.6.0 for 1.5.5.
// Node built-ins only.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CLI_DIR, npm } from './e2e-npm.mjs';

/** The starters that have the fault; dashboard's lockfile does not. */
const STARTERS = ['minimal', 'native-router'];
/**
 * The releases that an app gets in place of 3.2.0: the compiler that reads every
 * Babel 7, which any later install can bring, and the repaired router
 * (src/core/router-release.ts).
 */
const NEWER = { '@getforma/compiler': '3.2.1', '@getforma/router': '3.2.1' };
const INSTALL = ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/'];

const templates = path.join(path.dirname(createRequire(import.meta.url).resolve('@getforma/create-app/package.json')), 'templates');
const work = mkdtempSync(path.join(tmpdir(), 'forma-cli-lockfiles-'));
try {
  for (const starter of STARTERS) {
    const from = (name) => readFileSync(path.join(templates, starter, 'admin', name), 'utf8');
    const wanted = Object.entries(NEWER).reduce((text, [name, version]) => text.replace(new RegExp(`("${name}": ")[^"]+`), `$1^${version}`), from('package.json'));
    const pinned = JSON.parse(wanted);
    for (const [key, { version, optional }] of Object.entries(JSON.parse(from('package-lock.json')).packages)) {
      const name = key.slice('node_modules/'.length);
      // What stands at the top; the platforms' programs follow from esbuild's version.
      if (key === '' || name.includes('node_modules/') || optional || name in NEWER) continue;
      pinned[name in pinned.dependencies ? 'dependencies' : 'devDependencies'][name] = version;
    }
    // npm names the lockfile for its folder, which is admin/ in an app.
    const admin = path.join(work, starter, 'admin');
    mkdirSync(admin, { recursive: true });
    const write = (text) => {
      writeFileSync(path.join(admin, 'package.json'), text);
      npm(INSTALL, admin);
      return readFileSync(path.join(admin, 'package-lock.json'), 'utf8');
    };
    write(JSON.stringify(pinned));
    const lockfile = write(wanted);
    if (write(wanted) !== lockfile) throw new Error(`${starter}: npm changes its own lockfile when it runs again`);
    mkdirSync(path.join(CLI_DIR, 'lockfiles'), { recursive: true });
    writeFileSync(path.join(CLI_DIR, 'lockfiles', `${starter}.json`), lockfile);
    console.log(`lockfiles/${starter}.json: ${Object.keys(JSON.parse(lockfile).packages).length - 1} packages, ${lockfile.length} bytes`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
