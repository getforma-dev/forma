/**
 * What a newer upstream commit would do to us (FORMA-481).
 *
 * The fetched files take the place of the vendored ones in a copy of this
 * repository in a temporary folder. There our own generators, the profile and
 * the conformance gates run, once before the change and once after it. What they
 * say is the result: a schema that a generator refuses, a type that changes, a
 * case that fails. Nothing here touches the repository.
 *
 * Upstream stays data. Only our own scripts and tests run, and they read the
 * fetched files as JSON, YAML and text. What the generators make of a schema
 * is compiled and run, so a name from it that would be code stops them. The
 * children get no variable of the job's environment beyond PATH and the homes
 * of the tools, no network from Cargo, and a time limit.
 *
 * Verified by: scripts/agent-ui-sync.test.mjs > "the report names the cases that are new, those that now fail and the types that changed"
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countLines } from './agent-ui-sync-diff.mjs';
import { movePin, writeFiles } from './agent-ui-vendor.mjs';

export const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** What the generators and the gates read. */
const COPIED = ['Cargo.toml', 'Cargo.lock', 'package.json', 'crates', 'packages', 'scripts', 'spec', 'docs/design/agent-ui'];
/** Where generated files stand. */
const GENERATED = /^(packages\/[^/]+\/src\/generated|crates\/[^/]+\/(src|tests)\/generated|spec\/derived)\//;

const node = (folder, ...args) => ({ folder, command: process.execPath, args });
const gate = folder => node(folder, '../../node_modules/vitest/vitest.mjs', 'run', 'tests/conformance/gate.test.ts', '--testNamePattern', 'G[12]: 0 failed');
const cargo = (...args) => ({ folder: '.', command: 'cargo', args: ['test', '--offline', '--locked', '--quiet', ...args] });
const types = folder => node(folder, '../../node_modules/typescript/bin/tsc', '--noEmit', '--pretty', 'false', '-p', '.');

/** For each standard: the generators in their order, its gate as conformance.json names it, the halves of that gate by side, and the package whose types are checked. */
export const STANDARDS = {
  a2ui: {
    generators: ['agent-ui-codegen/index.mjs', 'agent-ui-codegen/basic.mjs', 'agent-ui-codegen/a2ui-corpus.mjs'],
    gate: 'G2',
    gates: { engine: gate('packages/a2ui'), validator: cargo('-p', 'forma-a2ui', '--test', 'conformance', 'g2_leaves_nothing') },
    types: types('packages/a2ui'),
  },
  'ag-ui': {
    generators: ['agent-ui-codegen/index.mjs'],
    gate: 'G1',
    gates: { reader: gate('packages/ag-ui'), producer: cargo('-p', 'forma-ag-ui', '--test', 'gate', 'g1_0_failed') },
    types: types('packages/ag-ui'),
  },
};

const LIMIT_MS = 300_000;
const LONGEST_OUTPUT = 8 * 1024 * 1024;

/** What a child may know of the job it runs in: where the tools are, and no token, no file of the runner and no path it could write a result to. */
export const environmentOf = env => Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'CARGO_HOME', 'RUSTUP_HOME', 'RUSTUP_TOOLCHAIN'].flatMap(name => (env[name] === undefined ? [] : [[name, env[name]]])));

/** Runs one of our commands. A child that hangs or floods is ended with everything it started. */
function run({ folder, command, args }, root) {
  return new Promise(done => {
    const child = spawn(command, args, { cwd: join(root, folder), env: { ...environmentOf(process.env), CARGO_TARGET_DIR: join(root, 'target'), CARGO_TERM_COLOR: 'never', NO_COLOR: '1' }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let ended;
    const end = why => { ended ??= why; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it has ended */ } };
    const timer = setTimeout(end, LIMIT_MS, `no end after ${LIMIT_MS / 1000} seconds`);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', text => { output += text; if (output.length > LONGEST_OUTPUT) end('more output than anyone can read'); });
    }
    child.on('error', error => { ended ??= error.message; });
    child.on('close', status => {
      clearTimeout(timer);
      // Where the copy stands says nothing to a reader.
      done({ passed: status === 0 && ended === undefined, output: output.replaceAll(`${realpathSync(root)}/`, '').replaceAll(`${root}/`, ''), ended });
    });
  });
}

/** The line of an output that says why the command stopped: an error of Node, of the Rust compiler or of our own scripts. */
export function reasonIn({ output, ended }) {
  if (ended !== undefined) return ended;
  const lines = output.split('\n').map(line => line.trim()).filter(Boolean);
  // Cargo closes with an error of its own. What a Rust test stopped at stands on the line after the place.
  const panic = lines.findIndex(line => /^thread '.+' .*panicked at .+:\d+:\d+:$/.test(line));
  const said = (panic === -1 ? undefined : lines[panic + 1]) ?? lines.find(line => /^(::error::|\w*Error: |error(\[E\d+\])?: )/.test(line)) ?? lines.at(-1) ?? 'it stopped without a message';
  return said.replace(/^(::error::|Error: |error: )/, '');
}

/** A gate prints the name of a case on one line, whatever upstream put in it. */
const oneLine = name => name.replace(/\s+/g, ' ');

/**
 * What a gate printed: the counts, each case that fails with its reason, and whatever else stops it.
 * A gate that printed no counts did not get that far, and `stopped` says why. `suite` is put before a case that is named alone.
 */
export function readGate(result, suite) {
  const lines = result.output.split('\n');
  // The first such line is the gate's own. The name of a case can only come after it.
  const counts = lines.map(line => /^G\d \([\w-]+\) \w+: (\d+ passed, \d+ failed, .+)$/.exec(line)?.[1]).find(Boolean);
  if (counts === undefined) return { stopped: reasonIn(result), failed: new Map(), others: [] };
  const after = start => lines.filter(line => line.startsWith(start)).map(line => line.slice(start.length));
  const reasons = after('  FAILED ');
  const failed = new Map();
  const others = [];
  for (const problem of after('  STOPS THE GATE ')) {
    // Three of the gates end the line there. The producer's goes on with the reason.
    const [, name, why] = /^(.+): failed$/.exec(problem) ?? /^(.+?): failed: (.*)$/.exec(problem) ?? [];
    if (name !== undefined) failed.set(oneLine(suite === undefined || name.includes(' > ') ? name : `${suite} > ${name}`), why ?? reasons.find(reason => reason.startsWith(`${name}: `))?.slice(name.length + 2) ?? '');
    // The counts are off because a case failed. That is no second finding.
    else if (!problem.startsWith('counts: ')) others.push(problem);
  }
  if (!result.passed && failed.size + others.length === 0) others.push('the counts are not those of CONFORMANCE.md');
  return { counts, failed, others };
}

const DECLARATION = /^export (?:interface|type) ([\p{ID_Continue}$]+)/u;

/** The exported types of a TypeScript file, each with its text. */
function declarations(text) {
  const found = new Map();
  let name;
  for (const line of text.split('\n')) {
    name = DECLARATION.exec(line)?.[1] ?? name;
    // The comment above a declaration is wording.
    if (name !== undefined && !/^\s*\/\*\*/.test(line)) found.set(name, `${found.get(name) ?? ''}${line}\n`);
  }
  return found;
}

/** Which generated files differ, by lines, and which exported types. The header names the commit, so it always differs. */
export function diffGenerated(before, after) {
  const body = text => (text === undefined ? undefined : text.replace(/^(\/\/ .*\n)+/, '').replace(/^ {2}"about": .*\n/m, ''));
  const files = [];
  const types = { added: [], removed: [], changed: [] };
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const [old, now] = [body(before.get(path)), body(after.get(path))];
    if (old === now) continue;
    files.push({ path, ...countLines(old && Buffer.from(old), now && Buffer.from(now)) });
    if (!path.endsWith('types.ts')) continue;
    const [from, to] = [declarations(old ?? ''), declarations(now ?? '')];
    types.added.push(...[...to.keys()].filter(name => !from.has(name)));
    types.removed.push(...[...from.keys()].filter(name => !to.has(name)));
    types.changed.push(...[...from.keys()].filter(name => to.has(name) && from.get(name) !== to.get(name)));
  }
  return { files, types };
}

function readGenerated(root) {
  const files = new Map();
  for (const folder of ['packages', 'crates', 'spec/derived']) {
    for (const entry of readdirSync(join(root, folder), { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\', '/');
      if (entry.isFile() && GENERATED.test(path)) files.set(path, readFileSync(join(root, path), 'utf8'));
    }
  }
  return files;
}

/** What the profile does with a case, on each side that has its suite. */
function placesOf(root, suite, name) {
  const { sides } = JSON.parse(readFileSync(join(root, 'docs/design/agent-ui/conformance.json'), 'utf8'));
  const { suites, features } = JSON.parse(readFileSync(join(root, 'docs/design/agent-ui/profile.json'), 'utf8'));
  if (!suites.some(({ path }) => path === suite)) return [];
  const places = Object.entries(sides).filter(([, entries]) => entries[suite]).map(([side, entries]) => {
    const { gate, groups } = entries[suite];
    const { answer, feature } = groups.find(({ cases }) => cases.includes(name)) ?? {};
    return { side, gate, answer, feature };
  });
  if (places.length > 0) return places;
  const { id: feature, status } = features.find(({ covers }) => covers.some(cover => cover.suite === suite)) ?? {};
  return feature === undefined ? [] : [{ answer: status === 'decline' ? 'declined' : status, feature }];
}

/**
 * The cases that upstream changed or removed, that an entry of the profile leaves out by name and that no side runs, so no gate
 * says anything about them. Read before the profile is fitted, which drops the names that are gone.
 */
function leftOutByName(root, cases) {
  const { features } = JSON.parse(readFileSync(join(root, 'docs/design/agent-ui/profile.json'), 'utf8'));
  const skipping = features.filter(({ status }) => status === 'later' || status === 'decline');
  return cases.flatMap(({ suite, removed, changed }) => [...changed, ...removed.map(name => ({ name, removed: true }))].map(each => ({
    suite, ...each,
    features: skipping.flatMap(({ id, status, covers }) => covers.filter(cover => cover.suite === suite && cover.cases?.includes(each.name)).map(({ sides }) => ({ id, status, sides }))),
  }))).filter(({ suite, name, features: found }) => found.length > 0 && !placesOf(root, suite, name).some(({ answer }) => answer === 'run'));
}

/** Whether a rehearsal runs the cases of a suite on a side. It has no browser for the renderer's, and a side may have a suite in another gate. */
const isTried = ({ gate, gates }, place) => Object.hasOwn(gates, place.side) && place.gate === gate;

/** Those of the cases that we run on a side where the rehearsal does not, each with these sides. */
export function notTried(root, plan, cases) {
  return cases.map(each => ({ ...each, sides: placesOf(root, each.suite, each.name).filter(place => place.answer === 'run' && !isTried(plan, place)).map(({ side }) => side) }))
    .filter(({ sides }) => sides.length > 0);
}

/** The working copy of the repository, without what was built or installed in it. */
function copyRepository(root) {
  for (const name of readdirSync(root)) if (name !== 'target') rmSync(join(root, name), { recursive: true, force: true });
  const listed = execFileSync('git', ['-C', REPOSITORY, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...COPIED], { maxBuffer: 64 * 1024 * 1024 });
  for (const path of new Set(listed.toString('utf8').split('\0').filter(Boolean))) {
    if (existsSync(join(REPOSITORY, path))) cpSync(join(REPOSITORY, path), join(root, path));
  }
  symlinkSync(join(REPOSITORY, 'node_modules'), join(root, 'node_modules'), 'dir');
}

/** The producer has one suite, and its gate names a case without it. */
function onlySuite(root, side) {
  const suites = Object.keys(JSON.parse(readFileSync(join(root, 'docs/design/agent-ui/conformance.json'), 'utf8')).sides[side]);
  return suites.length === 1 ? suites[0] : undefined;
}

/** The halves of the gate and the type check. The half in Node comes last and alone, because some of its cases measure time. */
async function runGates({ gates, types: check }, root) {
  const results = new Map();
  const [errors] = await Promise.all([run(check, root), ...Object.entries(gates).filter(([, { command }]) => command === 'cargo').map(async ([side, each]) => { results.set(side, await run(each, root)); })]);
  for (const [side, each] of Object.entries(gates)) if (!results.has(side)) results.set(side, await run(each, root));
  return {
    sides: Object.keys(gates).map(side => ({ side, ...readGate(results.get(side), onlySuite(root, side)) })),
    typeErrors: errors.ended !== undefined ? [errors.ended] : errors.output.split('\n').filter(line => /^[^\s(].*: error TS\d+: /.test(line)),
  };
}

/**
 * Rehearses each comparison that found something, one after another, in one folder. It gives, for each, what
 * the report says about it: see `rehearseOne`. A rehearsal that could not be made is `{ failed }`.
 */
export async function rehearse(runs, { sides } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agent-ui-rehearsal-'));
  const plans = Object.fromEntries(Object.entries(STANDARDS).map(([standard, plan]) => [standard, sides === undefined ? plan : { ...plan, gates: Object.fromEntries(Object.entries(plan.gates).filter(([side]) => sides.includes(side))) }]));
  const before = new Map();
  const results = [];
  try {
    for (const each of runs) {
      try {
        copyRepository(root);
        if (!before.has(each.standard)) before.set(each.standard, await runGates(plans[each.standard], root));
        results.push(await rehearseOne(each, plans[each.standard], before.get(each.standard), root));
      } catch (error) { results.push({ failed: String(error?.message ?? error) }); }
    }
    return results;
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function rehearseOne({ standard, commit, committed, tree, cases }, plan, before, root) {
  // Without a clean start, nothing after it could be put down to upstream.
  const broken = before.sides.find(({ stopped }) => stopped !== undefined);
  if (broken) return { failed: `the ${broken.side}'s half of the gate does not run at the pinned commit: ${broken.stopped}` };

  const generatedBefore = readGenerated(root);
  const notRun = leftOutByName(root, cases);
  // The profile knows a case that is gone only until it is fitted, and a new one only after.
  const goneUntried = notTried(root, plan, cases.flatMap(({ suite, removed }) => removed.map(name => ({ suite, name, removed: true }))));
  writeFiles(standard, tree, join(root, 'spec/vendor'));
  movePin(standard, { commit, committed }, join(root, 'spec/vendor'));
  const refused = [];
  for (const script of plan.generators) {
    const result = await run(node('.', `scripts/${script}`), root);
    if (!result.passed) refused.push({ script, reason: reasonIn(result) });
  }
  const profile = await run(node('.', 'scripts/agent-ui-profile.mjs', '--fit'), root);
  const undecided = profile.output.split('\n').filter(line => line.startsWith('::error::')).map(line => line.slice('::error::'.length));
  if (!profile.passed && undecided.length === 0) refused.push({ script: 'agent-ui-profile.mjs', reason: reasonIn(profile) });

  const after = await runGates(plan, root);
  const known = new Set(before.sides.flatMap(({ side, failed, others }) => [...failed.keys(), ...others].map(name => `${side} ${name}`)));
  const outcomeOf = (place, suite, name) => {
    const half = after.sides.find(({ side }) => side === place.side);
    if (!isTried(plan, place) || half.stopped !== undefined) return 'not run here';
    if (half.failed.has(oneLine(`${suite} > ${name}`))) return 'fails';
    // A name that cannot be found again must not read as a pass.
    return half.counts.includes(` ${half.failed.size} failed,`) ? 'passes' : 'not known, because not every failure could be read';
  };
  return {
    refused,
    generated: diffGenerated(generatedBefore, readGenerated(root)),
    undecided,
    notRun,
    notTried: [...notTried(root, plan, cases.flatMap(({ suite, added, changed }) => [...added.map(name => ({ suite, name, added: true })), ...changed.map(each => ({ suite, ...each }))])), ...goneUntried],
    typeErrors: after.typeErrors.filter(line => !before.typeErrors.includes(line)),
    sides: after.sides.map(({ side, counts, stopped, failed, others }) => ({
      side, counts, stopped,
      failed: [...failed].filter(([name]) => !known.has(`${side} ${name}`)).map(([name, why]) => ({ name, why })),
      // What the profile does not answer is in `undecided`, once and not for each side.
      others: others.filter(problem => !known.has(`${side} ${problem}`) && !(undecided.length > 0 && problem.includes('the profile does not '))),
    })),
    alreadyFailing: before.sides.flatMap(({ side, failed, others }) => [...failed.keys(), ...others].map(name => ({ side, name }))),
    newCases: cases.flatMap(({ suite, added }) => added.map(name => ({
      suite, name, places: placesOf(root, suite, name).map(place => ({ ...place, outcome: place.answer === 'run' ? outcomeOf(place, suite, name) : place.answer })),
    }))),
  };
}
