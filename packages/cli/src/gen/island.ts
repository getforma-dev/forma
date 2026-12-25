// `forma add island <Name> --page <page>` (plan §5, step 6.2): the edits that
// add one island to a page Rust renders, as recipes/add-island does by hand:
// the component, its name in the page's one activateIslands literal, what it
// needs from @getforma/core, and `<Name />` as the last child of the page's
// root element. All of them are in the page's entry file (page-file.ts reads
// it). A file of another shape is CLI-004 with the snippet to place by hand.

import path from 'node:path';
import { CliRefusal, UsageError } from '../core/codes.js';
import { pagesUnread, repeatedPages, type BuildConfig } from '../core/entries.js';
import { containedPath, readContained, type Project } from '../core/project.js';
import { projectText, quoteArg } from '../core/render.js';
import { scanRust } from '../core/rust-scan.js';
import { appShape, readManifest } from '../commands/info.js';
import type { Door } from './door.js';
import { editedFile, type Edit, type FileChange } from './diff.js';
import { activateLine, isIslandName, islandLines, islandUse, isTakenByJavaScript } from './island-source.js';
import { ADD_LAYOUT, BROWSER_PAGE } from './page.js';
import { NotThisShape, readPageFile, registeredIslands, type PageFile } from './page-file.js';
import { isCrlf, readSource, refuseUnparsed, SOURCE_CAP } from './source.js';

export interface IslandRequest {
  name: string;
  page: string;
}

/** Most pages a refusal names. */
const NAMED_PAGES = 8;

/** The page as build.ts gives it, or the refusal. */
function pageOf(config: BuildConfig, page: string, door: Door): BuildConfig['entryPoints'][number] {
  const found = config.entryPoints.find((e) => e.page === page);
  if (found === undefined) {
    const pages = [...new Set(config.entryPoints.map((e) => e.page))];
    const list = pages.slice(0, NAMED_PAGES).map((p) => projectText(p, 40)).join(', ') + (pages.length > NAMED_PAGES ? ' ...' : '');
    const unread = pagesUnread(config).length > 0 ? ' that forma can read without running it' : '';
    throw new UsageError(`admin/build.ts has no page named ${quoteArg(page)}${unread}${list ? `; its pages: ${list}` : ''}`, [door.info]);
  }
  if (repeatedPages(config).has(page)) {
    throw new CliRefusal('CLI-004', `two entries of admin/build.ts give the page ${projectText(page, 80)}; forma wrote nothing`, ['Give each entry an outfile of its own in admin/build.ts, then run the command again']);
  }
  return found;
}

/** Whether the page is the layout of a navigation group, as forma info tells one. */
function isLayout(project: Project, config: BuildConfig, page: string): boolean {
  if (!config.navigationGroups.some((g) => g.owners.includes(page))) return false;
  const ctx = { root: project.root };
  const { pages } = appShape(config, readManifest(project, ctx, config), scanRust(project.root), ctx);
  return pages[config.entryPoints.findIndex((e) => e.page === page)]?.layout_owner === true;
}

/** The file of another page of the page's navigation groups that registers the island: the pages of a group share one build of their islands, and the build refuses a name that two of them register. */
function registeredBeside(project: Project, config: BuildConfig, page: string, name: string): string | null {
  const beside = new Set(config.navigationGroups.filter((g) => g.owners.includes(page)).flatMap((g) => g.owners));
  for (const e of config.entryPoints) {
    if (e.page === page || !beside.has(e.page)) continue;
    const read = readContained(project.root, path.resolve(project.npmDir, e.entry), SOURCE_CAP);
    if (read.ok && registeredIslands(read.text, e.entry).has(name)) return `admin/${e.entry}`;
  }
  return null;
}

/** The names the island takes from @getforma/core that the file does not import yet. */
function missingImports(core: ReadonlyMap<string, string>, registers: boolean): string[] {
  return ['activateIslands', 'createSignal'].filter((n) => !core.has(n) && (n !== 'activateIslands' || !registers));
}

/** Everything to place by hand, for a page file of another shape. */
function snippet(rel: string, name: string, awaited: boolean): string {
  const at = projectText(rel);
  return [
    `// ${at}, with the other imports:\nimport { h, activateIslands, createSignal } from '@getforma/core';`,
    `// ${at}, beside the page component:\n${islandLines(name).join('\n')}`,
    `// ${at}, before the mount call (or ${name} inside the activateIslands literal that is there):\n${activateLine(name, { awaited })}`,
    // BUILD-407 rejects children passed to a component. Make the wrapper the new root.
    `// If the root is a component or a self-closing element, wrap it in a <div> and put ${name} beside it inside that div.`,
    `// ${at}, as the last child of the page's root element:\n${islandUse(name)}`,
  ].join('\n\n');
}

/** The whitespace before `at` on its line; null when anything else is there. */
function indentBefore(text: string, at: number): string | null {
  const lead = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  return /^[ \t]*$/.test(lead) ? lead : null;
}

/** The text that puts `names` after the last one of a list: on its line, or on lines of their own where that one has its own. */
function joined(text: string, last: { start: number; end: number }, names: readonly string[], eol: string): Edit {
  const indent = indentBefore(text, last.start);
  return { start: last.end, end: last.end, text: names.map((n) => (indent === null ? `, ${n}` : `,${eol}${indent}${n}`)).join('') };
}

function islandEdits(text: string, file: PageFile, name: string, awaited: boolean): Edit[] {
  const eol = isCrlf(text) ? '\r\n' : '\n';
  const put = (at: number, what: string): Edit => ({ start: at, end: at, text: what });
  const component = islandLines(name, file.core.get('createSignal'));
  const edits: Edit[] = [];

  const imports = missingImports(file.core, file.islands !== null);
  if (imports.length > 0) edits.push(joined(text, file.lastImport, imports, eol));

  if (file.component !== null) {
    // After the page's component, on lines of its own.
    const line = text.indexOf('\n', file.component);
    const own = line !== -1 && text.slice(file.component, line).trim() === '';
    const blankAfter = line + 1 === text.length || /^\r?\n/.test(text.slice(line + 1, line + 3));
    edits.push(own ? put(line + 1, ['', ...component, '', ...(blankAfter ? [] : [''])].join(eol)) : put(file.component, ['', '', ...component].join(eol)));
  } else edits.push(put(file.mount, [...component, '', ''].join(eol)));

  if (file.islands === null) edits.push(put(file.mount, `${activateLine(name, { activateIslands: file.core.get('activateIslands'), awaited })}${eol}`));
  else if ('lastMember' in file.islands) edits.push(joined(text, file.islands.lastMember, [name], eol));
  else {
    const { start, end } = file.islands.braces;
    edits.push(text.slice(start, end).trim() === '' ? { start, end, text: ` ${name} ` } : put(start, ` ${name}`));
  }

  const { close, lastChild } = file.root;
  const closeIndent = indentBefore(text, close);
  if (closeIndent === null) edits.push(put(close, islandUse(name)));
  else {
    const indent = (lastChild === null ? null : indentBefore(text, lastChild)) ?? `${closeIndent}  `;
    edits.push(put(close - closeIndent.length, `${indent}${islandUse(name)}${eol}`));
  }
  return edits;
}

/**
 * The plan for one island: the change of the page's entry file. Reads only;
 * refuses CLI-012 for a router layout or a browser page, CLI-004 for a file
 * of another shape, a usage error on a name that is not PascalCase or taken
 * and on a page build.ts does not have.
 */
export function planIsland(project: Project, config: BuildConfig | null, req: IslandRequest, door: Door): FileChange {
  const { name, page } = req;
  if (!isIslandName(name)) throw new UsageError('the island name must be a PascalCase component name such as Clock (at most 41 ASCII letters and digits, starting with an uppercase letter)', door.help);
  if (isTakenByJavaScript(name)) throw new UsageError(`the island name ${name} is JavaScript's own name, and no component to the build; pick another`, door.help);
  // Its own refusals first: a build.ts that is a link, or is no text forma can edit by.
  if (readSource(project.root, 'admin/build.ts') === null || config === null) {
    throw new CliRefusal('CLI-003', `${door.subject('island')} needs admin/build.ts, as create-app makes it`, ['forma docs recipes/add-island']);
  }
  refuseUnparsed(config);
  const entry = pageOf(config, page, door);
  const shown = projectText(page, 80);
  if (config.ssrMode === 'off' || !entry.ssr) {
    throw new CliRefusal('CLI-012', `the page ${shown} is rendered in the browser; an island is part of a page that Rust renders`, [BROWSER_PAGE]);
  }
  const layout = () => new CliRefusal('CLI-012', `the page ${shown} is the layout of a native router, which forma add does not edit`, [ADD_LAYOUT]);
  if (isLayout(project, config, page)) throw layout();

  // In the app, whatever build.ts says (CLI-002).
  const file = path.resolve(project.npmDir, entry.entry);
  containedPath(project.root, file);
  const rel = path.relative(project.root, file).split(path.sep).join('/');
  // With await on a page of a navigation group, the build is BUILD-611.
  const awaited = !config.navigationGroups.some((g) => g.owners.includes(page));
  const byHand = (why: string) =>
    new CliRefusal('CLI-004', `${projectText(rel)} ${why}; forma found no place for the island and wrote nothing`, [door.place], { snippet: snippet(rel, name, awaited) });
  // The compiler reads an island's props from their types, and the snippet has them too.
  if (/\.[cm]?jsx?$/i.test(rel)) {
    throw new CliRefusal('CLI-004', `${projectText(rel)} is not a .tsx file, and an island declares its props in TypeScript; forma wrote nothing`, ['Make it a .tsx file, there and in admin/build.ts, then run the command again']);
  }
  const native = config.ssrEntryPoints[page];
  if (native !== undefined && path.resolve(project.npmDir, native) !== file) throw byHand(`is the page's browser file, and Rust renders another, ${projectText(`admin/${native}`)}`);
  // A control character in its name would end a line of the diff.
  // eslint-disable-next-line no-control-regex
  if (rel === '' || /[\x00-\x1f]/.test(rel)) throw byHand('is no name of a file that forma can show');
  const source = readSource(project.root, rel);
  if (source === null) throw byHand('is not there');
  const { text } = source;
  let read: PageFile;
  try {
    read = readPageFile(text, rel);
  } catch (err) {
    if (err instanceof NotThisShape) throw byHand(err.message);
    throw err;
  }
  if (read.outlet) throw layout();
  for (const taken of [name, `${name}Props`]) {
    if (read.names.has(taken)) throw new UsageError(`${projectText(rel)} already uses the name ${taken}; pick another island name`, door.help);
  }
  // A quoted key is no name that stands in the file.
  if (registeredIslands(text, rel).has(name)) throw new UsageError(`${projectText(rel)} already registers an island ${name}; pick another island name`, door.help);
  const beside = registeredBeside(project, config, page, name);
  if (beside !== null) {
    throw new UsageError(`${projectText(beside)} already registers an island ${name}, and the pages of one navigation group share their islands; pick another island name`, door.help);
  }
  return editedFile(rel, source, islandEdits(text, read, name, awaited));
}
