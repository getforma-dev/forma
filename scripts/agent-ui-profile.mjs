/**
 * What Forma does with every upstream conformance case (FORMA-455, FORMA-457).
 *
 * `docs/design/agent-ui/profile.json` is the source, edited by hand. This script
 * reads it beside the vendored suites and writes `conformance.json`, where every
 * case of every side has its answer spelled out. A harness, in JavaScript or in
 * Rust, reads only that file, so the two languages cannot disagree and a change
 * of the profile shows as a change of cases.
 *
 * Usage:
 *   node scripts/agent-ui-profile.mjs                   # check, offline
 *   node scripts/agent-ui-profile.mjs --write           # rewrite conformance.json and the tables in the two documents
 *   node scripts/agent-ui-profile.mjs --fit             # after a new upstream commit: fit the counts, then --write
 *   node scripts/agent-ui-profile.mjs --pending <side>  # a first pending list for a new harness
 *
 * Verified by: scripts/agent-ui-profile.test.mjs
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FOLDER = join(ROOT, 'docs/design/agent-ui');
const STATUSES = ['adopt', 'adapt', 'later', 'decline', 'addition'];
const RULES = ['strict', 'streaming', 'permissive'];
const SKIPS = { later: 'later', decline: 'declined' };
const TICKET = /^FORMA-\d+$/;
const STREAMS = 'spec/1.0/conformance/streams';
const FIXTURES = 'spec/1.0/fixtures';

const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const normalVersion = label => String(label).replace(/^v/, '');
const list = values => values.map(value => `'${value}'`).join(', ');

export const readProfile = () => readJson(join(FOLDER, 'profile.json'));

// ------------------------------------------------------------------ what a harness asks

let written;
const conformance = () => (written ??= readJson(join(FOLDER, 'conformance.json')));

function sideOf(side) {
  const answers = conformance().sides[side];
  if (!answers) throw new Error(`no side '${side}'; there are ${list(Object.keys(conformance().sides))}`);
  return answers;
}

/** The suites a side loads, with the ticket that owns each and the gate that counts it. */
export function suitesFor(side) {
  return Object.entries(sideOf(side)).map(([path, { owner, gate, groups }]) => ({
    path, owner, gate, cases: groups.flatMap(group => group.cases),
  }));
}

/** What should happen with this case on this side: run, later, or declined with the reason. */
export function answerFor(side, suite, name) {
  const entry = sideOf(side)[suite];
  if (!entry) throw new Error(`'${suite}' does not run on the ${side} side`);
  const group = entry.groups.find(({ cases }) => cases.includes(name));
  if (!group) throw new Error(`'${suite}' has no case '${name}'`);
  const { cases: _, ...answer } = group;
  return answer;
}

/**
 * Compares what a harness did with what the profile and its pending list say.
 * `outcomes` maps suite to case to 'passed', 'failed' or 'skipped'. `pending` maps ticket to suite to case names.
 * An empty result means that nothing failed and that every skip is explained.
 */
export function judgeRun(side, outcomes, pending = {}, { suites = suitesFor(side).map(({ path }) => path) } = {}) {
  const problems = [];
  const waiting = new Map();
  for (const [ticket, bySuite] of Object.entries(pending)) {
    if (!TICKET.test(ticket)) problems.push(`the pending list names '${ticket}', which is not a ticket`);
    for (const [suite, names] of Object.entries(bySuite)) for (const name of names) {
      const key = `${suite} > ${name}`;
      if (waiting.has(key)) problems.push(`${key}: pending twice, for ${waiting.get(key)} and ${ticket}`);
      waiting.set(key, ticket);
    }
  }
  const unused = new Set(waiting.keys());
  for (const { path, cases } of suitesFor(side)) {
    if (!suites.includes(path)) { for (const name of cases) unused.delete(`${path} > ${name}`); continue; }
    const did = new Map(Object.entries(outcomes[path] ?? {}));
    for (const name of cases) {
      const key = `${path} > ${name}`;
      const ticket = waiting.get(key);
      const { answer } = answerFor(side, path, name);
      const outcome = did.get(name) ?? 'skipped';
      did.delete(name);
      if (answer !== 'run') {
        if (outcome !== 'skipped') problems.push(`${key}: ran, but the profile says ${answer}`);
        continue;
      }
      unused.delete(key);
      if (ticket && outcome === 'passed') problems.push(`${key}: passes, so take it off the pending list of ${ticket}`);
      else if (!ticket && outcome === 'failed') problems.push(`${key}: failed`);
      else if (!ticket && outcome === 'skipped') problems.push(`${key}: skipped, and neither the profile nor the pending list says why`);
    }
    for (const name of did.keys()) problems.push(`${path} > ${name}: no such case upstream`);
  }
  for (const key of unused) problems.push(`${key}: pending, but the profile does not run it on the ${side} side`);
  return problems;
}

// ------------------------------------------------------------------ the upstream cases

function yamlCases(document) {
  const entries = Array.isArray(document) ? document : document.tests;
  return entries.map(entry => ({
    name: entry.name ?? entry.id ?? entry.description,
    action: entry.action,
    version: entry.protocolVersion ?? entry.catalog?.protocolVersion ?? (typeof entry.args?.version === 'string' ? entry.args.version : undefined),
    rules: entry.strictMode === undefined ? undefined : entry.strictMode ? 'strict' : 'permissive',
  }));
}

/** Every suite upstream ships, with its cases. Needs the `yaml` package; a harness does not. */
export async function readUpstream(profile = readProfile()) {
  const { parse } = await import('yaml');
  const suites = new Map();
  const a2ui = join(ROOT, profile.standards.a2ui.root);
  const agui = join(ROOT, profile.standards['ag-ui'].root);
  for (const file of readdirSync(join(a2ui, 'conformance'), { recursive: true }).map(path => path.replaceAll('\\', '/')).sort()) {
    if (!/^(core|agent|e2e|adapter|extensions)\/.*\.yaml$/.test(file)) continue;
    suites.set(`conformance/${file}`, yamlCases(parse(readFileSync(join(a2ui, 'conformance', file), 'utf8'), { maxAliasCount: -1 })));
  }
  for (const file of readdirSync(join(a2ui, 'specification/v1_0/test/cases')).sort()) {
    if (file.endsWith('.json')) suites.set(`specification/v1_0/test/cases/${file}`, yamlCases(readJson(join(a2ui, 'specification/v1_0/test/cases', file))));
  }
  const documents = (folder, skip) => readdirSync(join(agui, folder), { recursive: true }).map(path => path.replaceAll('\\', '/'))
    .filter(path => path.endsWith('.json') && !path.endsWith(skip)).sort().map(path => ({ name: path.slice(0, -'.json'.length) }));
  suites.set(STREAMS, documents(STREAMS, '.expect.json'));
  suites.set(FIXTURES, documents(FIXTURES, '.expect.json'));
  const features = parse(readFileSync(join(a2ui, 'conformance/features.yaml'), 'utf8')).map(({ id }) => id);
  return { suites, features };
}

// ------------------------------------------------------------------ from the profile to the answers

/**
 * The statements that answer for a case on a side, taken at the most specific level:
 * the case by name, then its protocol version, then its action, then its whole suite.
 */
function covering(profile, suite, testCase, side) {
  const named = [], byAction = [], whole = [];
  for (const feature of profile.features) for (const cover of feature.covers) {
    if (cover.suite !== suite.path || (cover.sides && side !== null && !cover.sides.includes(side))) continue;
    if (cover.cases) { if (cover.cases.includes(testCase.name)) named.push({ feature, cover }); }
    else if (cover.actions) { if (cover.actions.includes(testCase.action)) byAction.push({ feature, cover }); }
    else whole.push({ feature, cover });
  }
  if (named.length > 0) return named;
  if (isOldVersion(profile, suite, testCase)) return profile.features.filter(({ id }) => id === profile.versions.feature).map(feature => ({ feature, cover: {} }));
  return byAction.length > 0 ? byAction : whole;
}

function isOldVersion({ versions }, suite, { version = suite.unlabelled, action }) {
  return !versions.supported.includes(normalVersion(version)) && !versions.anyVersion.includes(action);
}

function answerCase(profile, suite, testCase, side) {
  const [{ feature, cover }] = covering(profile, suite, testCase, side);
  const answer = SKIPS[feature.status];
  if (answer) return { answer, feature: feature.id, ...(feature.ticket[0] ? { ticket: feature.ticket[0] } : {}), reason: feature.reason, reopens: feature.reopens };
  let rules = testCase.rules ?? suite.rules;
  // The server's validator has no permissive mode. Where a case is permissive, the run stays open.
  if (side === 'validator' && rules === 'permissive') rules = 'streaming';
  // The ticket that makes the case pass: named on the cover, else the feature's for a list of one side's cases, else the suite's owner.
  const ticket = cover.ticket ?? (cover.cases && ['engine', 'renderer'].includes(side) && cover.sides ? feature.ticket[0] : suite.sides[side].owner);
  return { answer: 'run', ...(suite.rules ? { rules } : {}), feature: feature.id, ticket };
}

/** The content of conformance.json. */
export function resolveProfile(profile, upstream) {
  const sides = {};
  for (const side of Object.keys(profile.sides)) {
    sides[side] = {};
    for (const suite of profile.suites) {
      if (!suite.sides[side]) continue;
      const groups = new Map();
      for (const testCase of upstream.suites.get(suite.path)) {
        const answer = answerCase(profile, suite, testCase, side);
        const key = JSON.stringify(answer);
        if (!groups.has(key)) groups.set(key, { ...answer, cases: [] });
        groups.get(key).cases.push(testCase.name);
      }
      sides[side][suite.path] = { ...suite.sides[side], groups: [...groups.values()] };
    }
  }
  return { $comment: 'Generated from profile.json by scripts/agent-ui-profile.mjs --write. Do not edit.', sides };
}

/** Every fault of a profile, as sentences. An empty list means each upstream case has one explained answer. */
export function checkProfile(profile, upstream) {
  const problems = [];
  const suites = new Map(profile.suites.map(suite => [suite.path, suite]));
  if (suites.size !== profile.suites.length) problems.push('a suite is listed twice');

  for (const path of upstream.suites.keys()) if (!suites.has(path)) problems.push(`${path}: an upstream suite with no entry in the profile`);
  for (const suite of profile.suites) {
    const cases = upstream.suites.get(suite.path);
    if (!cases) { problems.push(`${suite.path}: no such suite upstream`); continue; }
    if (cases.length !== suite.cases) problems.push(`${suite.path}: ${cases.length} cases upstream, ${suite.cases} in the profile`);
    if (new Set(cases.map(({ name }) => name)).size !== cases.length || cases.some(({ name }) => !name)) problems.push(`${suite.path}: a case without a name, or two with one name`);
    if (suite.rules !== null && !RULES.includes(suite.rules)) problems.push(`${suite.path}: unknown rules '${suite.rules}'`);
    for (const [side, { owner, gate }] of Object.entries(suite.sides)) {
      if (!profile.sides[side]) problems.push(`${suite.path}: unknown side '${side}'`);
      if (!TICKET.test(owner ?? '')) problems.push(`${suite.path}: no owner on the ${side} side`);
      if (!profile.gates[gate]) problems.push(`${suite.path}: no gate on the ${side} side`);
    }
  }

  const ids = new Set();
  const claimed = new Map();
  for (const feature of profile.features) {
    const { id, status, ticket = [] } = feature;
    if (ids.has(id)) problems.push(`${id}: listed twice`);
    ids.add(id);
    if (!STATUSES.includes(status)) problems.push(`${id}: unknown status '${status}'`);
    if (!profile.standards[feature.protocol]) problems.push(`${id}: unknown protocol '${feature.protocol}'`);
    if (!ticket.every(value => TICKET.test(value))) problems.push(`${id}: a ticket that is not a ticket id`);
    if (SKIPS[status]) {
      if (!feature.reason) problems.push(`${id}: ${status}, but no reason`);
      if (!feature.reopens) problems.push(`${id}: ${status}, but no event that reopens it`);
    } else if (!feature.use) problems.push(`${id}: ${status}, but no Forma use`);
    if (status !== 'decline' && ticket.length === 0) problems.push(`${id}: no owning ticket`);
    if (status === 'addition' && !(feature.where && feature.versionField && feature.peer)) problems.push(`${id}: an addition says where it travels, its version field and what a standard peer does`);
    for (const upstreamId of feature.upstream ?? []) {
      if (!upstream.features.includes(upstreamId)) problems.push(`${id}: upstream has no feature ${upstreamId}`);
      if (claimed.has(upstreamId)) problems.push(`${upstreamId}: claimed by ${claimed.get(upstreamId)} and ${id}`);
      claimed.set(upstreamId, id);
    }
    for (const cover of feature.covers) {
      const suite = suites.get(cover.suite);
      const cases = upstream.suites.get(cover.suite);
      if (!suite || !cases) { problems.push(`${id}: covers '${cover.suite}', which is not a suite`); continue; }
      if (cover.ticket && !TICKET.test(cover.ticket)) problems.push(`${id}: '${cover.ticket}' is not a ticket id`);
      for (const side of cover.sides ?? []) if (!suite.sides[side]) problems.push(`${id}: ${cover.suite} does not run on the ${side} side`);
      for (const name of cover.cases ?? []) {
        const testCase = cases.find(other => other.name === name);
        if (!testCase) problems.push(`${id}: ${cover.suite} has no case '${name}'`);
        else if (isOldVersion(profile, suite, testCase)) problems.push(`${id}: '${name}' is already answered by its protocol version`);
      }
      if (cover.cases?.length === 0) problems.push(`${id}: an empty list of cases for ${cover.suite}`);
      for (const action of cover.actions ?? []) if (!cases.some(testCase => testCase.action === action)) problems.push(`${id}: ${cover.suite} has no action '${action}'`);
    }
  }
  if (!ids.has(profile.versions.feature)) problems.push(`the version rule names '${profile.versions.feature}', which is not a feature`);
  for (const id of upstream.features) if (!claimed.has(id)) problems.push(`${id}: an upstream feature no entry answers for`);

  for (const suite of profile.suites) {
    const sides = Object.keys(suite.sides);
    for (const testCase of upstream.suites.get(suite.path) ?? []) for (const side of sides.length > 0 ? sides : [null]) {
      const at = `${suite.path} > ${testCase.name}${side ? ` (${side})` : ''}`;
      const features = covering(profile, suite, testCase, side).map(({ feature }) => feature);
      if (features.length === 0) problems.push(`${at}: nothing in the profile says what happens with it`);
      else if (features.length > 1) problems.push(`${at}: answered by ${features.map(({ id }) => id).join(' and ')}`);
      else if (features[0].status === 'addition') problems.push(`${at}: an addition cannot cover an upstream case`);
      else if (!side && !SKIPS[features[0].status]) problems.push(`${at}: ${features[0].id} adopts it, but the suite has no side and no owner`);
    }
  }
  return problems;
}

/**
 * The profile for another commit of upstream: each suite has the number of cases its file holds now, and what
 * upstream took away is gone. `changes` says so, as sentences. What only a person can decide stays a fault that
 * `checkProfile` names, such as a new suite.
 */
export function fitProfile(profile, upstream) {
  const changes = [];
  const suites = profile.suites.flatMap(suite => {
    const cases = upstream.suites.get(suite.path);
    if (cases === undefined) { changes.push(`${suite.path}: upstream has no such suite any more`); return []; }
    if (cases.length !== suite.cases) changes.push(`${suite.path}: ${suite.cases} cases before, ${cases.length} now`);
    return [{ ...suite, cases: cases.length }];
  });
  const fit = (feature, cover) => {
    const there = upstream.suites.get(cover.suite);
    if (there === undefined) return [];
    if (cover.cases === undefined) return [cover];
    const cases = cover.cases.filter(name => there.some(other => other.name === name));
    for (const name of cover.cases) if (!cases.includes(name)) changes.push(`${feature.id}: ${cover.suite} has no case '${name}' any more`);
    return cases.length === 0 ? [] : [{ ...cover, cases }];
  };
  return { changes, profile: { ...profile, suites, features: profile.features.map(feature => ({ ...feature, covers: feature.covers.flatMap(cover => fit(feature, cover)) })) } };
}

/** Upstream without the cases that the profile has no single answer for, so that the others can still be written and run. */
function answered(profile, upstream) {
  const suites = [...upstream.suites].map(([path, cases]) => {
    const suite = profile.suites.find(other => other.path === path);
    const sides = suite && Object.keys(suite.sides).length > 0 ? Object.keys(suite.sides) : [null];
    return [path, suite ? cases.filter(testCase => testCase.name && sides.every(side => covering(profile, suite, testCase, side).length === 1)) : cases];
  });
  return { ...upstream, suites: new Map(suites) };
}

// ------------------------------------------------------------------ the documents

const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n');
const statusWord = { adopt: 'Adopt', adapt: 'Adapt', later: 'Later', decline: 'Decline' };
const count = (groups, wanted) => groups.filter(({ answer }) => answer === wanted).reduce((sum, { cases }) => sum + cases.length, 0);

function featureTable({ features }, protocol) {
  return table(['Feature', 'Status', 'Forma use', 'Rule, or reason and what reopens it', 'Ticket'], features
    .filter(feature => feature.protocol === protocol && feature.status !== 'addition')
    .map(({ title, status, use, rule, reason, reopens, ticket }) => [
      title, `**${statusWord[status]}**`, use ?? '', [reason, rule && (reason ? `${rule}.`.replace('..', '.') : rule), reopens && `Reopens: ${reopens}`].filter(Boolean).join(' '), ticket.join(', '),
    ]));
}

const additionTable = ({ features }) => table(['Addition', 'Where it travels', 'Version field', 'A standard peer', 'Upstream discussion', 'Ticket'], features
  .filter(({ status }) => status === 'addition')
  .map(({ title, where, versionField, peer, discussion, ticket }) => [title, where, versionField, peer, discussion ?? '', ticket.join(', ')]));

/** The version labels upstream wrote, such as "1.0 ×23, 0.9 ×1, none ×4 (read as 1.0)". */
function versionLabels({ unlabelled, sides }, cases) {
  const labels = new Map();
  for (const { version } of cases) {
    const label = version === undefined ? 'none' : normalVersion(version);
    labels.set(label, (labels.get(label) ?? 0) + 1);
  }
  const readAs = Object.keys(sides).length > 0 ? ` (read as ${normalVersion(unlabelled)})` : '';
  return [...labels].map(([label, times]) => `${label} ×${times}${label === 'none' ? readAs : ''}`).join(', ');
}

function inventoryTable(profile, { sides }, upstream, protocol) {
  return table(['Suite', 'Cases', 'Version labels', 'What it tests', 'Side, owner: run / later / declined', 'Rules'], profile.suites
    .filter(suite => suite.protocol === protocol)
    .map(suite => {
      const answers = Object.keys(suite.sides).map(side => {
        const { owner, groups } = sides[side][suite.path];
        return `${side}, ${owner}: ${['run', 'later', 'declined'].map(answer => count(groups, answer)).join(' / ')}`;
      });
      if (answers.length === 0) {
        const { id, status } = profile.features.find(({ covers }) => covers.some(cover => cover.suite === suite.path));
        answers.push(`none: ${statusWord[status]}, \`${id}\``);
      }
      return [`\`${suite.path.replace(/^(conformance|specification\/v1_0\/test\/cases|spec\/1\.0)\//, '')}\``, suite.cases, versionLabels(suite, upstream.suites.get(suite.path)), suite.tests, answers.join('<br>'), suite.rules ?? ''];
    }));
}

/** What each gate should print, per side. */
export function expectedCounts(profile, { sides }) {
  const rows = [];
  for (const [gate, ticket] of Object.entries(profile.gates)) for (const [side, suites] of Object.entries(sides)) {
    const groups = Object.values(suites).filter(suite => suite.gate === gate).flatMap(suite => suite.groups);
    if (groups.length > 0) rows.push({ gate, ticket, side, run: count(groups, 'run'), later: count(groups, 'later'), declined: count(groups, 'declined') });
  }
  return rows;
}

const gateTable = (profile, answers) => table(['Gate', 'Side', 'Run and pass', 'Later', 'Declined', 'All'], expectedCounts(profile, answers)
  .map(({ gate, ticket, side, run, later, declined }) => [`${gate} (${ticket})`, side, run, later, declined, run + later + declined]));

function ticketTable({ sides }) {
  const rows = [];
  for (const [side, suites] of Object.entries(sides)) {
    const byTicket = new Map();
    for (const { groups } of Object.values(suites)) for (const { answer, ticket, cases } of groups) if (answer === 'run') byTicket.set(ticket, (byTicket.get(ticket) ?? 0) + cases.length);
    for (const [ticket, cases] of [...byTicket].sort()) rows.push([ticket, side, cases]);
  }
  return table(['Ticket', 'Side', 'Cases it makes pass'], rows);
}

const readings = profile => profile.suites.filter(({ reading }) => reading).map(({ path, reading }) => `- \`${path}\`: ${reading}`)
  .filter((line, index, lines) => lines.findIndex(other => other.split(': ').slice(1).join() === line.split(': ').slice(1).join()) === index).join('\n');

/** Each generated part of the two documents, by the name of its marker. */
function documentParts(profile, answers, upstream) {
  return {
    'PROFILE.md': { 'a2ui': featureTable(profile, 'a2ui'), 'ag-ui': featureTable(profile, 'ag-ui'), additions: additionTable(profile) },
    'CONFORMANCE.md': { 'inventory-a2ui': inventoryTable(profile, answers, upstream, 'a2ui'), 'inventory-ag-ui': inventoryTable(profile, answers, upstream, 'ag-ui'), gates: gateTable(profile, answers), tickets: ticketTable(answers), readings: readings(profile) },
  };
}

function fillParts(text, parts, file) {
  for (const [name, body] of Object.entries(parts)) {
    const [start, end] = [`<!-- generated: ${name} -->`, `<!-- end: ${name} -->`];
    if (text.split(start).length !== 2 || text.split(end).length !== 2) throw new Error(`${file}: needs '${start}' and '${end}' once each`);
    text = `${text.slice(0, text.indexOf(start) + start.length)}\n${body}\n${text.slice(text.indexOf(end))}`;
  }
  return text;
}

/** The generated files as they should be: file name to content. */
export function generatedFiles(profile, upstream) {
  const answers = resolveProfile(profile, upstream);
  const files = { 'conformance.json': `${JSON.stringify(answers, null, 1)}\n` };
  for (const [file, parts] of Object.entries(documentParts(profile, answers, upstream))) files[file] = fillParts(readFileSync(join(FOLDER, file), 'utf8'), parts, file);
  return files;
}

/** Generated files whose content on disk is not what the profile says. */
export const staleFiles = files => Object.entries(files).filter(([file, content]) => {
  try { return readFileSync(join(FOLDER, file), 'utf8') !== content; } catch { return true; }
}).map(([file]) => file);

/** Every case a side runs, by the ticket that makes it pass: where a new harness starts. */
export function firstPending(side) {
  const pending = {};
  for (const [suite, { groups }] of Object.entries(sideOf(side))) for (const { answer, ticket, cases } of groups) {
    if (answer === 'run') ((pending[ticket] ??= {})[suite] ??= []).push(...cases);
  }
  return pending;
}

async function main(argv) {
  if (argv[0] === '--pending') { console.log(JSON.stringify(firstPending(argv[1]), null, 2)); return 0; }
  let profile = readProfile();
  const upstream = await readUpstream(profile);
  if (argv[0] === '--fit') {
    const fitted = fitProfile(profile, upstream);
    ({ profile } = fitted);
    const files = { 'profile.json': `${JSON.stringify(profile, null, 2)}\n`, ...generatedFiles(profile, answered(profile, upstream)) };
    for (const [file, content] of Object.entries(files)) writeFileSync(join(FOLDER, file), content);
    for (const change of fitted.changes) console.log(change);
  }
  const problems = checkProfile(profile, upstream);
  if (problems.length === 0) {
    const files = generatedFiles(profile, upstream);
    if (argv.includes('--write')) for (const [file, content] of Object.entries(files)) writeFileSync(join(FOLDER, file), content);
    problems.push(...staleFiles(files).map(file => `${file} is not what profile.json says: run node scripts/agent-ui-profile.mjs --write`));
  }
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length > 0) return 1;
  for (const { gate, side, run, later, declined } of expectedCounts(profile, resolveProfile(profile, upstream))) console.log(`${gate} ${side}: ${run} run, ${later} later, ${declined} declined`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
