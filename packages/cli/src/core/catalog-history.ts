// Whether the released documents of a catalog are still what they were in a
// commit (FORMA-504). Everything else about a catalog is told from the files
// themselves. That a released document was edited or deleted is not: the file
// that would show it is the one that changed.
//
// git is only asked to read objects (rev-parse, ls-tree, cat-file). Those run
// no hook, no filter and no program that the repository's configuration names,
// and GIT_NO_LAZY_FETCH keeps a partial clone from asking its server.

import path from 'node:path';
import { sameContent } from './catalog-diff.js';
import { RELEASE_EDITED, RELEASE_GONE } from './catalog-codes.js';
import { PUBLISHED_FOLDER } from './catalogs.js';
import { ask } from './exec.js';
import { parseJson } from './json.js';
import { CONFIG_FILE_CAP, readRegular } from './project.js';
import type { RawDiagnostic } from './render.js';

export interface History {
  diagnostics: RawDiagnostic[];
  /** Said about what was compared, or why nothing was: each a whole line. */
  info: string[];
}

/** The commit that `since` names in the repository of `folder`, or why there is none to compare with. */
export function commitOf(folder: string, since: string, env: NodeJS.ProcessEnv): { commit: string } | { none: 'git' | 'repository' | 'commit' } {
  const found = ask('git', ['rev-parse', '--verify', '--quiet', `${since}^{commit}`], { cwd: folder, env: gitEnv(env) });
  if (found === null) return { none: 'git' };
  // With --verify, git prints one hash or nothing, also where it takes `since` for an option.
  if (found.status === 0) return { commit: found.stdout.trim() };
  return { none: found.status === 1 ? 'commit' : 'repository' };
}

/** Compares `published/` in `folder` with what it held in `commit`. `shown` names that folder in a line. */
export function releasedSince(folder: string, commit: string, shown: string, env: NodeJS.ProcessEnv): History {
  const options = { cwd: folder, env: gitEnv(env) };
  const history: History = { diagnostics: [], info: [] };
  const short = commit.slice(0, 12);
  const listed = ask('git', ['ls-tree', '-z', '--name-only', commit, '--', `${PUBLISHED_FOLDER}/`], options);
  if (listed?.status !== 0) {
    history.info.push(`${shown} was not compared with a commit: git could not list it in commit ${short}`);
    return history;
  }
  const names = listed.stdout.split('\0').filter((name) => name.endsWith('.json'));
  for (const name of names) {
    const file = path.join(folder, name);
    const finding = (code: string, message: string): void => void history.diagnostics.push({ layer: 'catalog', code, strict: true, page: '', file, line: 0, column: 0, message });
    const now = readRegular(file, CONFIG_FILE_CAP);
    if (!now.ok) {
      finding(RELEASE_GONE, now.why === 'missing' ? `${name} was there in commit ${short}` : `${name} was a document in commit ${short}, and can no longer be read`);
      continue;
    }
    const then = ask('git', ['cat-file', 'blob', `${commit}:./${name}`], options);
    if (then?.status !== 0) history.info.push(`${shown}: git could not read ${name.slice(PUBLISHED_FOLDER.length + 1)} from commit ${short}, so it was not compared`);
    else if (!sameDocument(then.stdout, now.text)) finding(RELEASE_EDITED, `${name} does not hold what it held in commit ${short}`);
  }
  history.info.push(names.length === 0 ? `${shown} has no document in commit ${short}, so none was compared` : `${shown} was compared with commit ${short}: ${names.length} document${names.length === 1 ? '' : 's'}`);
  return history;
}

/** The same content, however it is laid out. Text that is no JSON has only its bytes. */
function sameDocument(then: string, now: string): boolean {
  try {
    return then === now || sameContent(parseJson(then), parseJson(now));
  } catch {
    return false;
  }
}

/** A hook that runs forma names its own repository. The catalog's is the one its folder is in. */
function gitEnv({ GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_PREFIX: _prefix, ...env }: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
}
