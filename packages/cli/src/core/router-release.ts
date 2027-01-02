// The one update that an app of Forma 3.2.0 is to make by itself (FORMA-680).
// @getforma/router 3.2.0 and its release candidates take what a visitor does
// for a reload loop (FORMA-658), and 3.2.1 differs from 3.2.0 in that repair
// alone. create-app 3.2.0 still makes apps with 3.2.0. So forma new puts 3.2.1
// in its place (new-app.ts), and an app that has 3.2.0 hears of it: CHECK-105, a
// note, in forma check, and one line in forma verify and forma info. What the
// texts say was tried with the published packages: tests/forma-680.test.ts.

import path from 'node:path';
import { parseExpression } from '@babel/parser';
import { ADMIN_LINKED_NEXT } from './install-links.js';
import { CONFIG_FILE_CAP, installerLine, linkNote, readRegular, type Project } from './project.js';
import type { CatalogueEntry, RawDiagnostic } from './render.js';
import { npmAdmits } from './semver-range.js';
import { addCommand, type VersionReport } from './versions.js';

/** A release of the router, as npm has it. */
export interface Release {
  version: string;
  integrity: string;
}
/** The repaired release, for forma new and for CHECK-105. */
export const ROUTER: Readonly<Release> = {
  version: '3.2.1',
  integrity: 'sha512-tSuaHxdETQRa6ZeVpFBcjKrLQZ1rJSp4NWDWCkpfO8fAfPVjLnZGLdmvDdlX3XHRHIK9QZecyQuvxb2HBrh0qQ==',
};
/** The release in the starters of create-app 3.2.0. */
export const STARTER: Readonly<Release> = {
  version: '3.2.0',
  integrity: 'sha512-NNxbHjEdOyFabeGQPF0cyS7zeEEL4nWX2zKFkvzQETqwd6kAe5Y+c50ACG/573xzdCwAoRBZyXbrmbzrVjY+EA==',
};
export const PACKAGE = '@getforma/router';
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
