// The one planner behind `forma add` and the MCP tool `scaffold` (plan §5,
// steps 6.1 to 6.3): the app, the gates every command has (an app, an install,
// a version that matches), the files' changes and their diff as it is shown.
// It reads only.

import { CliRefusal, UsageError } from '../core/codes.js';
import { readBuildConfig, type BuildConfig } from '../core/entries.js';
import { findProject, STACK_APP_LINE, stackAround, type Project } from '../core/project.js';
import { showInvisible } from '../core/render.js';
import { assertVersionsMatch, readVersions } from '../core/versions.js';
import type { Door } from './door.js';
import { unifiedDiff, type FileChange } from './diff.js';
import { planIsland } from './island.js';
import { planPage, type MainShape } from './page.js';
import { propsArgument } from './props-map.js';

/** What the caller asks for, on either door. */
export interface AddRequest {
  kind: 'page' | 'island';
  name: string;
  route?: string;
  props?: string;
  island?: string;
  layout?: boolean;
  page?: string;
}

/** The answer's own fields about what is added. */
export type Added = { kind: 'page'; name: string; route: string; shape: MainShape } | { kind: 'island'; name: string; page: string };

export interface AddPlan {
  project: Project;
  added: Added;
  changes: FileChange[];
  /** The diff as it is shown (shownDiff), and what to say of it. */
  diff: string;
  info: string[];
  /** The shell line that applies it. */
  command: string;
}

/**
 * The diff with every character that a terminal acts on or a reader cannot see
 * as its name, `<U+XXXX>` (plan §10): project lines stand in it. Tabs and the
 * line ends of a CRLF file stay. And how many there were.
 */
export function shownDiff(diff: string): { text: string; replaced: number } {
  let replaced = 0;
  const text = diff.replace(/[^\n\t -~]/gu, (ch, at: number) => {
    if (ch === '\r' && diff[at + 1] === '\n') return ch;
    const shown = showInvisible(ch);
    if (shown !== ch) replaced++;
    return shown;
  });
  return { text, replaced };
}

/** Plans what `req` adds to the app around `cwd`, or refuses, in the door's words. */
export function planAdd(req: AddRequest, cwd: string, cliVersion: string, door: Door): AddPlan {
  const project = findProject(cwd);
  if (project.mode !== 'stack') {
    const why = stackAround(project) === null ? 'no Cargo.toml beside admin/package.json above this folder' : 'this folder is in a TypeScript-only app inside one';
    throw new CliRefusal('CLI-003', `forma add needs a Forma Stack app: ${why}`, [STACK_APP_LINE]);
  }
  assertVersionsMatch(readVersions(project, cliVersion, cwd));
  const config = readBuildConfig(project);
  return req.kind === 'page' ? addPage(project, config, req, door) : addIsland(project, config, req, door);
}

function addPage(project: Project, config: BuildConfig | null, req: AddRequest, door: Door): AddPlan {
  const { name, route, props, island, layout } = req;
  if (route === undefined) throw new UsageError(`${door.subject('page')} needs ${door.arg('route')}, the path of the page, such as ${door.example('route', '/settings')}`, door.help);
  if (req.page !== undefined) throw new UsageError(`${door.arg('page')} is for ${door.subject('island')}; a page names its island with ${door.arg('island')}`, door.help);
  // Read once the props are known to be good.
  const line = () => ['forma add page', name, '--route', route, ...(props ? ['--props', propsArgument(props)] : []), ...(island ? ['--island', island] : [])].join(' ');
  const { shape, changes, info } = planPage(project.root, config, { name, route, props, island, layout }, door, line);
  return finish(project, { kind: 'page', name, route, shape }, changes, `${line()} --write`, door, info);
}

/** A page's name that a shell line may hold as it is. */
const PLAIN_PAGE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

function addIsland(project: Project, config: BuildConfig | null, req: AddRequest, door: Door): AddPlan {
  const { name, page } = req;
  if (page === undefined) throw new UsageError(`${door.subject('island')} needs ${door.arg('page')}, the page it goes in, such as ${door.example('page', 'home')} (${door.info} lists them)`, door.help);
  const other = (['route', 'props', 'island', 'layout'] as const).find((key) => req[key] !== undefined && req[key] !== false);
  if (other !== undefined) throw new UsageError(`${door.arg(other)} is for ${door.subject('page')}; an island takes ${door.arg('page')} only`, door.help);
  const change = planIsland(project, config, { name, page }, door);
  const command = PLAIN_PAGE.test(page) ? `forma add island ${name} --page ${page} --write` : 'Run the same forma add island command again with --write';
  return finish(project, { kind: 'island', name, page }, [change], command, door);
}

function finish(project: Project, added: Added, changes: FileChange[], command: string, door: Door, said: readonly string[] = []): AddPlan {
  const { text, replaced } = shownDiff(changes.map(unifiedDiff).join(''));
  const shown = replaced ? [`the diff shows ${replaced} character${replaced === 1 ? '' : 's'} of the project's lines by name, as <U+XXXX>; ${door.trueBytes}`] : [];
  return { project, added, changes, diff: text, info: [...said, ...shown], command };
}
