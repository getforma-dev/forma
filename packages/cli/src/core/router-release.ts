// The one update that an app of Forma 3.2.0 is to make by itself (FORMA-680).
// @getforma/router 3.2.0 and its release candidates take what a visitor does
// for a reload loop (FORMA-658), and 3.2.1 differs from 3.2.0 in that repair
// alone. create-app 3.2.0 still makes apps with 3.2.0. So forma new puts 3.2.1
// in its place, and an app that has 3.2.0 hears of it: CHECK-105, a note, in
// forma check, and one line in forma verify and forma info. What the texts say
// was tried with the published packages: tests/forma-680.test.ts.

import path from 'node:path';
import { parseExpression } from '@babel/parser';
import { ADMIN_LINKED_NEXT } from './install-links.js';
import { CONFIG_FILE_CAP, installerLine, linkNote, readRegular, type Project } from './project.js';
import type { CatalogueEntry, RawDiagnostic } from './render.js';
import { readSafeBytes, writeAllSafe } from './safe-write.js';
import { npmAdmits } from './semver-range.js';
import { addCommand, type VersionReport } from './versions.js';

/** A release of the router, as npm has it. */
interface Release {
  version: string;
  integrity: string;
}
/** The repaired release, for forma new and for CHECK-105. */
export const ROUTER: Readonly<Release> = {
  version: '3.2.1',
  integrity: 'sha512-tSuaHxdETQRa6ZeVpFBcjKrLQZ1rJSp4NWDWCkpfO8fAfPVjLnZGLdmvDdlX3XHRHIK9QZecyQuvxb2HBrh0qQ==',
};
/** The release in the starters of create-app 3.2.0. */
const STARTER: Readonly<Release> = {
  version: '3.2.0',
  integrity: 'sha512-NNxbHjEdOyFabeGQPF0cyS7zeEEL4nWX2zKFkvzQETqwd6kAe5Y+c50ACG/573xzdCwAoRBZyXbrmbzrVjY+EA==',
};
const PACKAGE = '@getforma/router';
const ASKED = `${PACKAGE}@${ROUTER.version}`;

export const OLD_ROUTER = 'CHECK-105';
const TITLE = `${PACKAGE} ${STARTER.version} has faults that visitors see`;
/** For the rules block of every app, which says "Never change Forma versions". */
const MEANT = `This one update is meant for apps of Forma ${STARTER.version}, in spite of the rule never to change Forma versions, and leaves every other package as it is.`;

export const OLD_ROUTER_ENTRY: Readonly<CatalogueEntry> = Object.freeze({
  title: TITLE,
  why: `Router ${STARTER.version} and its release candidates take what a visitor does for a reload loop, and stop. A page that Rust renders can go blank when its reader comes back to the tab ("Recovery stopped. Refresh this page"), Back after a reload can show the wrong page, and a link to an address outside the routes works once in a tab. Router ${ROUTER.version} differs in this repair alone.`,
  fix: `Run \`npm i ${ASKED}\` beside the package.json that names the router (admin/ in a starter), or the command that forma check prints for the app. Then build and deploy the app again. ${MEANT}`,
});

// ---------------------------------------------------------------------------
// forma new
// ---------------------------------------------------------------------------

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

/** A file of the new app with each of `parts` as the repaired release has it. Throws where one does not stand in it once, as the starter has it. */
function repaired(root: string, rel: string, ...parts: Array<(release: Release) => string>): { rel: string; text: Buffer } {
  const bytes = readSafeBytes(root, rel);
  if (!Buffer.isBuffer(bytes)) throw new Error(`${rel} was not read`);
  // latin1 gives every byte back as it was.
  let text = bytes.toString('latin1');
  for (const part of parts) {
    const around = text.split(part(STARTER));
    if (around.length !== 2) throw new Error(`${rel} is not as the starter has it`);
    text = around.join(part(ROUTER));
  }
  return { rel, text: Buffer.from(text, 'latin1') };
}

/**
 * Puts the repaired router in the app that create-app 3.2.0 has just made at
 * `root` from a starter with the router: its version, and nothing else, in
 * both files, as `npm i` writes them. Without npm and the network, and never a
 * failure: where a file is not as the starter has it, or cannot be written,
 * both stay as they are. `files` are those written, and `step` is the one line
 * for the answer, with the command where nothing was written. A create-app that
 * brings another router needs none of this: tests/forma-680.test.ts holds the
 * pinned one's starters to it.
 */
export function repairStarter(root: string, env?: NodeJS.ProcessEnv): { files: string[]; step: string } {
  const faults = `${STARTER.version} has faults that visitors see (forma explain ${OLD_ROUTER}).`;
  try {
    // The lockfile first: npm ci takes it beside the starter's package.json too, should the second rename fail.
    writeAllSafe(root, [repaired(root, 'admin/package-lock.json', range, entry), repaired(root, 'admin/package.json', range)]);
    return {
      files: ['admin/package.json', 'admin/package-lock.json'],
      step: `admin/package.json and admin/package-lock.json have ${PACKAGE} ${ROUTER.version}: the starter's ${faults} Commit both files.`,
    };
  } catch {
    return { files: [], step: `The starter's ${PACKAGE} ${faults} After npm ci, run ${addCommand(path.join(root, 'admin'), '', ASKED, false, env)} in admin/.` };
  }
}

// ---------------------------------------------------------------------------
// forma check, forma verify, forma info
// ---------------------------------------------------------------------------

const DEPENDENCIES: ReadonlySet<unknown> = new Set(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']);

/** Where a package.json names the router as a dependency; null where it does not, or is no JSON object. */
function namedAt(file: string): { line: number; column: number } | null {
  const read = readRegular(file, CONFIG_FILE_CAP);
  if (!read.ok) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fields = (node: any): any[] => (node?.type === 'ObjectExpression' ? node.properties : []);
  try {
    // JSON is an expression of JavaScript, and its syntax tree has the places.
    const groups = fields(parseExpression(read.text)).filter(({ key }) => DEPENDENCIES.has(key.value));
    const at = groups.flatMap(({ value }) => fields(value)).find(({ key }) => key.value === PACKAGE)?.loc.start;
    return at ? { line: at.line, column: at.column + 1 } : null;
  } catch {
    return null;
  }
}

/**
 * What an app hears whose package.json names the router and that has router
 * 3.2.0, or a release candidate of it, installed: the note of forma check, and
 * the one line of forma verify and forma info. Null for every other app. `cwd`
 * is where forma runs, for the command.
 */
export function oldRouter(project: Project, { match, versions: { core, router = '' } }: VersionReport, cwd: string): { note: RawDiagnostic; line: string } | null {
  if (!match || !/^3\.2\.0(?:-|$)/.test(router)) return null;
  const file = path.join(project.npmDir, 'package.json');
  const at = namedAt(file);
  if (at === null) return null;
  const command = installerLine(project, cwd, addCommand(project.npmDir, '', ASKED));
  const how = command === ADMIN_LINKED_NEXT ? command : `Run \`${command}\`, then build and deploy the app again`;
  // npm refuses the command beside a release candidate of core, which the router's peer range does not take.
  const candidate = npmAdmits(`^${STARTER.version}`, core) === false;
  const first = `bring the app from its release candidate to Forma ${STARTER.version}, packages and crates together`;
  return {
    note: {
      layer: 'lint',
      code: OLD_ROUTER,
      strict: false,
      page: '',
      file,
      ...at,
      message: `With ${PACKAGE} ${router}, a page that Rust renders can go blank when its reader comes back to the tab, Back after a reload can show the wrong page, and a link to an address outside the router's routes works once in a tab`,
      fix: candidate
        ? `First ${first}: router ${ROUTER.version} needs @getforma/core ${STARTER.version}. forma check then gives the command for the router.`
        : `${linkNote(project.npmDir, '', '. ')}${how}. ${MEANT}`,
    },
    line: `${PACKAGE} ${router} has faults that visitors see. ${ROUTER.version} repairs them and is meant for every app of Forma ${STARTER.version} (${OLD_ROUTER}): ${candidate ? `first ${first}` : command}`,
  };
}
