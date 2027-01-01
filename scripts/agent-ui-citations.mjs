/**
 * Our documents cite the vendored texts by line. When the pin moves, the lines move too (FORMA-538).
 *
 * Compares the vendored files with those of the last commit, writes the new
 * line numbers into `docs/design/agent-ui/*.md`, and names each citation whose
 * line is no longer there. A person reads those again. Run it once, after the
 * files were copied and before they are committed.
 *
 * Usage:
 *   node scripts/agent-ui-citations.mjs
 *
 * Verified by: scripts/agent-ui-citations.test.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { diff } from 'node:util';

const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCUMENTS = 'docs/design/agent-ui';
const VENDORED = 'spec/vendor';
/** `basic/processing.mdx:117, 126-128`: a file by the end of its path, and lines of it. */
const CITATION = /((?:[\w.-]+\/)*[\w.-]+\.(?:mdx?|ya?ml|json|ts)):(\d+(?:[-–]\d+)?(?:, \d+(?:[-–]\d+)?)*)/g;

/** Where each line of the older text stands in the newer one, both counted from 1. */
function movedLines(before, after) {
  const lines = new Map();
  let [old, now] = [0, 0];
  for (const [operation] of diff(before.split('\n'), after.split('\n'))) {
    // node:util's diff is told "actual, expected", so +1 marks a line only the older text has.
    if (operation >= 0) old += 1;
    if (operation <= 0) now += 1;
    if (operation === 0) lines.set(old, now);
  }
  return lines;
}

/** The file a citation means: the one that shares the most of the end of its path. Undefined when two share as much. */
export function citedFile(cited, paths) {
  const shared = path => {
    const [a, b] = [cited.split('/').reverse(), path.split('/').reverse()];
    const end = a.findIndex((part, index) => part !== b[index]);
    return end === -1 ? a.length : end;
  };
  const [first, second] = paths.map(path => ({ path, shared: shared(path) })).filter(entry => entry.shared > 0).sort((a, b) => b.shared - a.shared);
  return first !== undefined && first.shared !== second?.shared ? first.path : undefined;
}

/**
 * `text` with its citations moved. `changed` maps a vendored path to its older and newer text, and `paths` are all vendored
 * paths. `open` are the citations that a person has to look at: a line is gone, or two files could be meant.
 */
export function moveCitations(text, changed, paths) {
  const lines = new Map([...changed].map(([path, { before, after }]) => [path, movedLines(before, after)]));
  const names = new Set([...changed.keys()].map(path => path.split('/').at(-1)));
  const open = [];
  const moved = text.replace(CITATION, (citation, cited, numbers) => {
    if (!names.has(cited.split('/').at(-1))) return citation;
    const path = citedFile(cited, paths);
    if (path === undefined) { open.push(`${citation}: more than one file has this name`); return citation; }
    const map = lines.get(path);
    if (map === undefined) return citation;
    const gone = numbers.match(/\d+/g).filter(number => !map.has(Number(number)));
    if (gone.length > 0) { open.push(`${citation}: line ${gone.join(' and ')} changed or went`); return citation; }
    return `${cited}:${numbers.replace(/\d+/g, number => map.get(Number(number)))}`;
  });
  return { text: moved, open };
}

function main() {
  const git = (...args) => execFileSync('git', ['-C', REPOSITORY, ...args], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8');
  const paths = git('ls-files', '-z', '--', VENDORED).split('\0').filter(Boolean);
  const modified = git('diff', '--name-only', '-z', '--no-renames', '--diff-filter=MD', 'HEAD', '--', VENDORED).split('\0').filter(Boolean);
  const now = path => (existsSync(join(REPOSITORY, path)) ? readFileSync(join(REPOSITORY, path), 'utf8') : '');
  const changed = new Map(modified.map(path => [path, { before: git('show', `HEAD:${path}`), after: now(path) }]));
  for (const file of readdirSync(join(REPOSITORY, DOCUMENTS)).filter(name => name.endsWith('.md'))) {
    const path = join(REPOSITORY, DOCUMENTS, file);
    const before = readFileSync(path, 'utf8');
    const { text, open } = moveCitations(before, changed, paths);
    if (text !== before) { writeFileSync(path, text); console.log(`${file}: line numbers moved`); }
    for (const citation of open) console.log(`${file}: read again: ${citation}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
