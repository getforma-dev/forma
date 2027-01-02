// What forma new changes in the two npm files of the app that create-app 3.2.0
// has just made, admin/package.json and admin/package-lock.json.
// - minimal and native-router (FORMA-684): in the starter's lockfile packages
//   stand nested below the Forma package that asks for them, and at the top as
//   well. npm install takes both away, and the build stops. The app gets the
//   lockfile that npm wrote itself (lockfiles/, scripts/make-lockfiles.mjs), and
//   the ranges that it was written for: compiler 3.2.1, which reads every Babel
//   7 that a later install can bring, and router 3.2.1.
// - dashboard (FORMA-680): its lockfile is sound. Router 3.2.1 takes the place
//   of 3.2.0 in the text of both files, as `npm i` writes it.
// Without npm and the network, and never a failure: where a file is not as the
// starter has it, or cannot be written, both stay as they are, and the step for
// the answer gives the command. Tried with npm 10, 11 and 12: the heads of
// tests/forma-680.test.ts and tests/forma-684.test.ts.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OLD_ROUTER, PACKAGE, ROUTER, STARTER, type Release } from './router-release.js';
import { readSafeBytes, writeAllSafe, type SafeFile } from './safe-write.js';
import { addCommand, COMPILER_REPAIR, ownPackageDir } from './versions.js';

const PACKAGE_JSON = 'admin/package.json';
const LOCKFILE = 'admin/package-lock.json';

interface Repair {
  /** Both files as they are to be, the lockfile first: npm ci takes it beside the starter's package.json too, should the second not be written. Throws where a file is not as the starter has it. */
  files: () => SafeFile[];
  /** What was done, and why. */
  done: string;
  /** What is wrong where nothing was written, and the packages that an install is to ask for then. */
  wrong: string;
  asks: string;
}

/** A file of the new app, each byte as one character, so that all come back as they were. */
function bytesOf(root: string, rel: string): string {
  const bytes = readSafeBytes(root, rel);
  if (!Buffer.isBuffer(bytes)) throw new Error(`${rel} was not read`);
  return bytes.toString('latin1');
}

/** npm's own lockfile for the starter, and package.json with the ranges at its root. Only where both files of the app are the starter's, byte for byte. */
function withLockfile(root: string, name: string, starter: string): SafeFile[] {
  const [pkg] = [PACKAGE_JSON, LOCKFILE].map((rel) => {
    const own = bytesOf(root, rel);
    if (own !== readFileSync(path.join(starter, rel), 'latin1')) throw new Error(`${rel} is not the starter's`);
    return own;
  });
  const lockfile = readFileSync(path.join(ownPackageDir(), 'lockfiles', `${name}.json`), 'utf8');
  const { dependencies, devDependencies } = JSON.parse(lockfile).packages[''] as Record<string, Record<string, string>>;
  const asked = { ...dependencies, ...devDependencies };
  const text = pkg.replace(/"(@getforma\/[a-z]+)": "([^"]+)"/g, (_, forma: string, was: string) => `"${forma}": "${asked[forma] ?? was}"`);
  return [{ rel: LOCKFILE, text: lockfile }, { rel: PACKAGE_JSON, text: Buffer.from(text, 'latin1') }];
}

/** How a starter asks for the router, in package.json and at the root of the lockfile. */
const range = ({ version }: Release) => `"${PACKAGE}": "^${version}"`;
/** The router's whole entry in a starter's lockfile. */
const entry = ({ version, integrity }: Release) => `"node_modules/${PACKAGE}": {
      "version": "${version}",
      "resolved": "https://registry.npmjs.org/${PACKAGE}/-/router-${version}.tgz",
      "license": "MIT",
      "peerDependencies": {
        "@getforma/core": "^3.2.0"
      },
      "engines": {
        "node": ">=22"
      },
      "integrity": "${integrity}"
    }`;

/** A file of the new app with each of `parts` as the repaired router has it. Throws where one does not stand in it once, as the starter has it. */
function withRouter(root: string, rel: string, ...parts: Array<(release: Release) => string>): SafeFile {
  let text = bytesOf(root, rel);
  for (const part of parts) {
    const around = text.split(part(STARTER));
    if (around.length !== 2) throw new Error(`${rel} is not as the starter has it`);
    text = around.join(part(ROUTER));
  }
  return { rel, text: Buffer.from(text, 'latin1') };
}

const ROUTER_REPAIR = `${PACKAGE}@${ROUTER.version}`;
const ROUTER_FAULTS = `${STARTER.version} has faults that visitors see (forma explain ${OLD_ROUTER})`;

/** For dashboard. */
const routerRepair = (root: string): Repair => ({
  files: () => [withRouter(root, LOCKFILE, range, entry), withRouter(root, PACKAGE_JSON, range)],
  done: `${PACKAGE_JSON} and ${LOCKFILE} have ${PACKAGE} ${ROUTER.version}: the starter's ${ROUTER_FAULTS}`,
  wrong: `The starter's ${PACKAGE} ${ROUTER_FAULTS}`,
  asks: ROUTER_REPAIR,
});

/** For minimal and native-router. */
function lockfileRepair(root: string, name: 'minimal' | 'native-router', starter: string): Repair {
  const router = name === 'native-router';
  const loses = `npm install takes away packages that the build needs${router ? `, and router ${ROUTER_FAULTS}` : ''}`;
  return {
    files: () => withLockfile(root, name, starter),
    done: `forma new replaced the starter's ${PACKAGE_JSON} and ${LOCKFILE}: with those, ${loses}`,
    wrong: `With the starter's lockfile, ${loses}`,
    asks: router ? `${COMPILER_REPAIR} ${ROUTER_REPAIR}` : COMPILER_REPAIR,
  };
}

/**
 * Repairs the two files of the app at `root`, made from the starter `name`
 * whose folder is `starter`: the files that were written, and the one line for
 * the answer.
 */
export function repairStarter(root: string, name: 'minimal' | 'native-router' | 'dashboard', starter: string, env?: NodeJS.ProcessEnv): { files: string[]; step: string } {
  const { files, done, wrong, asks } = name === 'dashboard' ? routerRepair(root) : lockfileRepair(root, name, starter);
  try {
    writeAllSafe(root, files());
    return { files: [PACKAGE_JSON, LOCKFILE], step: `${done}. Commit both files.` };
  } catch {
    return { files: [], step: `${wrong}. After npm ci, run ${addCommand(path.join(root, 'admin'), '', asks, false, env)} in admin/.` };
  }
}
