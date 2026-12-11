// The one planner behind `forma add` and the MCP tool `scaffold` (plan §5,
// steps 6.1 to 6.3): the app, the gates every command has (an app, an install,
// a version that matches), the files' changes and their diff as it is shown.
// It reads only.

import { CliRefusal, UsageError } from '../core/codes.js';
import { readBuildConfig } from '../core/entries.js';
import { findProject, STACK_APP_LINE, stackAround, type Project } from '../core/project.js';
import { showInvisible } from '../core/render.js';
import { assertVersionsMatch, readVersions } from '../core/versions.js';
import { unifiedDiff, type FileChange } from './diff.js';
import { planPage, type MainShape } from './page.js';
import { propsArgument } from './props-map.js';

/** What the caller asks for, on either door. */
export interface AddRequest {
  kind: 'page';
  name: string;
  route?: string;
  props?: string;
  island?: string;
  layout?: boolean;
}

/** The answer's own fields about what is added. */
export type Added = { kind: 'page'; name: string; route: string; shape: MainShape };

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

const HELP = ['forma add --help'];

/** Plans what `req` adds to the app around `cwd`, or refuses. */
export function planAdd(req: AddRequest, cwd: string, cliVersion: string): AddPlan {
  const project = findProject(cwd);
  if (project.mode !== 'stack') {
    const why = stackAround(project) === null ? 'no Cargo.toml beside admin/package.json above this folder' : 'this folder is in a TypeScript-only app inside one';
    throw new CliRefusal('CLI-003', `forma add needs a Forma Stack app: ${why}`, [STACK_APP_LINE]);
  }
  assertVersionsMatch(readVersions(project, cliVersion));
  const config = readBuildConfig(project);
  const { name } = req;
  if (req.route === undefined) throw new UsageError('forma add page needs --route, the path of the page, such as --route /settings', HELP);
  const { route } = req;
  const plan = planPage(project.root, config, { name, route, props: req.props, island: req.island, layout: req.layout });
  const command = ['forma add page', name, '--route', route, ...(req.props ? ['--props', propsArgument(req.props)] : []), ...(req.island ? ['--island', req.island] : []), '--write'];
  return finish(project, { kind: 'page', name, route, shape: plan.shape }, plan.changes, command);
}

function finish(project: Project, added: Added, changes: FileChange[], command: string[]): AddPlan {
  const { text, replaced } = shownDiff(changes.map(unifiedDiff).join(''));
  const info = replaced ? [`the diff shows ${replaced} character${replaced === 1 ? '' : 's'} of the project's lines by name, as <U+XXXX>; --write keeps the true bytes`] : [];
  return { project, added, changes, diff: text, info, command: command.join(' ') };
}
