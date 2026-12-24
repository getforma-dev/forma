/**
 * The upstream report as Markdown for a GitHub issue (FORMA-458, FORMA-481).
 *
 * What needs a person comes first: the decision, then what a change would do to
 * us. Everything else is folded. The decision is also the last line.
 *
 * Names, paths and values in the report come from other people's repositories.
 * Each one is printed by `code()`, inside a code span on one line, where GitHub
 * notifies nobody, links nothing and reads no HTML. Nothing from upstream is
 * printed any other way.
 *
 * Verified by: scripts/agent-ui-sync.test.mjs > "upstream text cannot leave its code span"
 */
import { SCHEMA_ITSELF } from './agent-ui-sync-diff.mjs';

/** One closed code span of at most `longest` characters. */
function span(value, longest) {
  const text = (typeof value === 'string' ? value : JSON.stringify(value) ?? 'nothing')
    // \p{C} is control, formatting (direction marks too) and unassigned characters; \p{Z} is every separator.
    .replace(/[\p{C}\p{Z}]+/gu, ' ').replaceAll('`', "'").trim();
  const characters = [...text];
  return `\`${characters.length > longest ? `${characters.slice(0, longest).join('')}…` : text || '(blank)'}\``;
}

// One parameter each, so that `map` cannot hand them the index of an item as a length.
/** A name, a path or a value. */
export const code = value => span(value, 120);
/** A sentence: why something failed or stopped. */
const reason = value => span(value, 240);

const TITLES = { a2ui: 'A2UI', 'ag-ui': 'AG-UI' };
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const day = date => date.slice(0, 10);
const total = (entries, key) => entries.reduce((sum, entry) => sum + entry[key].length, 0);
const lines = ({ added, removed }) => `+${added} −${removed} lines`;

function counts(entries, noun) {
  const parts = ['added', 'removed', 'changed'].map(key => [key, total(entries, key)]).filter(([, count]) => count > 0);
  return parts.length > 0 ? `${noun}: ${parts.map(([key, count]) => `${count} ${key}`).join(', ')}` : undefined;
}

const byStatus = files => ['added', 'removed', 'changed'].map(status => [status, files.filter(file => file.status === status).length])
  .filter(([, count]) => count > 0).map(([status, count]) => `${count} ${status}`).join(', ');

const onlyWording = schemas => schemas.every(({ added, removed, changed }) => added.length + removed.length === 0
  && changed.every(({ changes }) => changes.every(change => change.wording)));

function reference({ standard, reference: { kind, name }, commit, committed }) {
  const from = kind === 'given' ? code(name) : kind === 'newest tag' && name !== undefined ? `${kind} ${code(name)}` : kind;
  const at = commit === undefined ? '' : ` at \`${commit.slice(0, 12)}\` (${day(committed)})`;
  return `**${TITLES[standard]}**, ${from}${at}`;
}

function verdict(run) {
  if (run.failed !== undefined) return `${reference(run)}: could not be compared: ${code(run.failed)}.`;
  if (run.skipped === 'older') return `${reference(run)}: older than the pinned commit, not compared.`;
  if (run.skipped === 'same') return `${reference(run)}: the same commit as the default branch.`;
  if (run.level === 'none') return `${reference(run)}: no change.`;
  if (run.rehearsal?.sameAs !== undefined) return `${reference(run)}: the same files as the ${run.rehearsal.sameAs}.`;
  const { files, schemas, cases, bridge, bridgePackages, unreadable, irregular, newerVersions } = run;
  const schemaCounts = counts(schemas, 'schema definitions');
  const moved = bridgePackages.filter(({ pinned, found }) => pinned !== found);
  const findings = [
    newerVersions.length > 0 && `newer version published: ${newerVersions.map(code).join(', ')}`,
    schemaCounts && `${schemaCounts}${onlyWording(schemas) ? ' (wording only)' : ''}`,
    counts(cases, 'conformance cases'),
    bridge.length > 0 && `bridge sources: ${byStatus(bridge)}`,
    ...moved.map(({ name, pinned, found }) => `${code(name)} went from ${code(pinned)} to ${code(found ?? 'not found')}`),
    unreadable.length > 0 && `${plural(unreadable.length, 'file')} could not be read`,
    irregular.length > 0 && `${plural(irregular.length, 'entry', 'entries')} not a regular file`,
    `files: ${byStatus(files) || 'none'}`,
  ].filter(Boolean);
  return `${reference(run)}: ${findings.join('; ')}.`;
}

// ------------------------------------------------------------------ what a change does to us

/** Texts that our documents take a rule or a number from: the specifications, the guides beside the suites and the module blueprints. The others describe examples and plans. */
const NORMATIVE = /^(specification|docs\/spec|catalogs|spec|conformance(?!\/test_data\/)|blueprints\/modules)\//;
const toRead = run => (run.text ?? []).filter(({ path, sections }) => NORMATIVE.test(path) && sections.length > 0);

/** A case as the gates name it: its suite, ` > ` and its name. */
function named(name) {
  const at = name.indexOf(' > ');
  return at === -1 ? code(name) : `${code(name.slice(at + 3))} in ${code(name.slice(0, at))}`;
}

/** What the halves of the gate say, each thing once, with every side that says it. */
function bySide(sides, thingsOf) {
  const said = new Map();
  for (const half of sides) for (const { name, why } of thingsOf(half)) said.set(name, [...(said.get(name) ?? []), { side: half.side, why }]);
  return [...said].map(([name, on]) => {
    const same = on.every(({ why }) => why === on[0].why);
    const reasons = same ? [`The ${on.map(({ side }) => side).join(' and the ')}: ${reason(on[0].why)}`] : on.map(({ side, why }) => `The ${side}: ${reason(why)}`);
    return `${named(name)}. ${reasons.join('. ')}`;
  });
}

const failures = ({ sides }) => bySide(sides, ({ failed }) => failed);
const otherProblems = ({ sides }) => bySide(sides, ({ others }) => others.map(problem => {
  const at = problem.lastIndexOf(': ');
  return at === -1 ? { name: problem, why: 'stops the gate' } : { name: problem.slice(0, at), why: problem.slice(at + 2) };
}));
const stoppedHalves = ({ sides }) => sides.filter(({ stopped }) => stopped !== undefined).map(({ side, stopped }) => `the ${side}'s: ${reason(stopped)}`);
const refusals = ({ refused }) => refused.map(({ script, reason: why }) => `\`${script}\`: ${reason(why)}`);
const typeNames = ({ generated: { types } }) => ['added', 'removed', 'changed'].flatMap(key => types[key].map(name => `${key} ${code(name)}`));

/** What upstream did to a case that the gates say nothing about. */
const happened = ({ added, removed, parts }) => (added ? 'New' : removed ? 'Upstream removed it' : `Changed: ${parts.map(code).join(', ') || 'the case'}`);

/** A case that we run, but not in a rehearsal. */
const untried = ({ notTried }) => notTried.map(({ suite, name, sides, ...what }) => `${code(name)} in ${code(suite)}. ${happened(what)}. For the ${sides.join(' and the ')}`);

const ANSWERS = { later: 'waits for', decline: 'is declined by' };
/** A case that the profile leaves out by name, and what upstream did to it. The gates cannot say it: they do not run the case. */
const leftOut = ({ notRun }) => notRun.map(({ suite, name, features, ...what }) => (
  `${code(name)} in ${code(suite)}. ${happened(what)}. It ${features.map(({ id, status, sides }) => `${ANSWERS[status]} ${code(id)}${sides ? ` for the ${sides.join(' and the ')}` : ''}`).join(' and ')}`));

/** Each thing a person has to do before the pin can move: what it is, and the items. */
const work = rehearsal => [
  [count => `${plural(count, 'case')} ${count === 1 ? 'fails' : 'fail'} now`, failures(rehearsal)],
  [count => `${plural(count, 'half', 'halves')} of the gate did not get as far as its cases`, stoppedHalves(rehearsal)],
  [count => `${plural(count, 'generator')} ${count === 1 ? 'refuses' : 'refuse'} the new files, so the rest was tried with what we have`, refusals(rehearsal)],
  [count => `${plural(count, 'question')} for the profile`, rehearsal.undecided.map(reason)],
  [count => `${plural(count, 'other thing')} the gate stops at`, otherProblems(rehearsal)],
  [count => `${plural(count, 'case')} that the profile leaves out by name changed or went away upstream. Read what reopens ${count === 1 ? 'its' : 'each'} entry`, leftOut(rehearsal)],
  [count => `${plural(count, 'case')} that a rehearsal cannot run ${count === 1 ? 'is' : 'are'} new, changed or gone. Run the checks in section 5 of \`docs/design/agent-ui/UPSTREAM.md\``, untried(rehearsal)],
  [count => `${plural(count, 'type error')} in our sources`, rehearsal.typeErrors.map(reason)],
].filter(([, items]) => items.length > 0).map(([title, items]) => [title(items.length), items]);

const isKnown = rehearsal => rehearsal !== undefined && rehearsal.failed === undefined && rehearsal.sameAs === undefined;
const needsWork = run => toRead(run).length > 0 || (isKnown(run.rehearsal) && work(run.rehearsal).length > 0);

const AT_THE_TOP = 5;

/** The items, and how many there are beyond `limit`. */
function shorten(items, limit, rest = 'not shown here') {
  return items.length > limit ? [...items.slice(0, limit), `${items.length - limit} more, ${rest}`] : items;
}

/** What is at the top of the report for one comparison that found something. */
function impact(run, limit) {
  const { rehearsal } = run;
  const nested = ([title, items]) => `- ${title}:\n${shorten(items, Math.min(limit, AT_THE_TOP), 'in the details below').map(item => `  - ${item}`).join('\n')}`;
  const lines = [];
  if (isKnown(rehearsal)) {
    const found = work(rehearsal);
    lines.push(...found.map(nested));
    if (found.length === 0) lines.push(`- The generators take it, and every case passes that the gates of the ${rehearsal.sides.map(({ side }) => side).join(' and the ')} run.`);
    const names = typeNames(rehearsal);
    if (names.length > 0) lines.push(`- Generated types: ${shorten(names, Math.min(limit, AT_THE_TOP), 'in the details below').join(', ')}.`);
    if (rehearsal.newCases.length > 0) lines.push(`- New cases: ${rehearsal.newCases.length}. The details say what each side does with them.`);
  } else if (rehearsal?.failed !== undefined) lines.push(`- What it does to us is not known: ${reason(rehearsal.failed)}.`);
  else if (rehearsal?.sameAs !== undefined) return undefined;
  const texts = toRead(run).map(({ path, sections }) => `${shorten(sections.map(code), Math.min(limit, AT_THE_TOP)).join(', ')} in ${code(path)}`);
  if (texts.length > 0) lines.push(nested(['Read what the text says now. No case may cover it', texts]));
  return lines.length === 0 ? undefined : `${reference(run)}, if we took it today:\n\n${lines.join('\n')}`;
}

/** The rehearsal in full, for the folded part. */
function rehearsalSections({ rehearsal }) {
  if (!isKnown(rehearsal)) return [];
  const { sides, generated: { files }, newCases, alreadyFailing } = rehearsal;
  const place = ({ side, answer, outcome, feature }) => `${side === undefined ? 'no side' : `the ${side}`}: ${outcome ?? answer ?? 'no answer'}${answer !== 'run' && feature ? ` (${code(feature)})` : ''}`;
  return [
    // The top has the short lists whole.
    ...work(rehearsal).filter(([, items]) => items.length > AT_THE_TOP),
    ['New cases, and what we do with them', newCases.map(({ suite, name, places }) => `${code(name)} in ${code(suite)}. ${places.length === 0 ? 'The profile has no answer' : places.map(place).join('; ')}`)],
    ['The gate', sides.filter(({ counts }) => counts !== undefined).map(({ side, counts }) => `the ${side}: ${code(counts)}`)],
    ...[['Generated types', typeNames(rehearsal)]].filter(([, names]) => names.length > AT_THE_TOP),
    ['Generated files', files.map(({ path, ...rest }) => `${code(path)}, ${lines(rest)}`)],
    ['Problems we already have at the pinned commit', alreadyFailing.map(({ side, name }) => `the ${side}: ${code(name)}`)],
  ].filter(([, items]) => items.length > 0);
}

function describe({ at, change, from, to }) {
  const place = at ? ` at ${code(at)}` : '';
  if (from !== undefined && to !== undefined) return `${code(change)}${place}: ${code(from)} → ${code(to)}`;
  const value = to ?? from;
  if (value === undefined) return `${code(change)}${place}`;
  // A keyword that appeared or went has no label of its own.
  const verb = / (added|removed)$/.test(change) ? '' : to === undefined ? ' removed' : ' added';
  return `${code(change)}${verb}${place}: ${code(value)}`;
}

function sections(run) {
  const { files, schemas, cases, text, bridge, unreadable, irregular } = run;
  const counted = ({ path, status, sections: under = [], ...rest }) => `${status} ${code(path)}, ${lines(rest)}${under.length > 0 ? `, under ${shorten(under.map(code), 20).join(', ')}` : ''}`;
  return [
    ['Files that could not be read', unreadable.map(({ path, reason: why }) => `${code(path)}: ${reason(why)}`)],
    ['Entries that are not regular files (not read)', irregular.map(path => code(path))],
    ['Schema definitions', schemas.flatMap(({ path, status, added, removed, changed }) => {
      const where = name => `${name === SCHEMA_ITSELF ? 'the top level' : code(name)} in ${code(path)}`;
      if (added.length + removed.length + changed.length === 0) return [`${code(path)} ${status}: formatting only`];
      return [
        ...added.map(name => `added ${where(name)}`),
        ...removed.map(name => `removed ${where(name)}`),
        ...changed.flatMap(({ name, changes }) => changes.map(change => `${where(name)}: ${describe(change)}`)),
      ];
    })],
    ['Conformance cases', cases.flatMap(({ suite, added, removed, changed }) => [
      // A rehearsal lists the new ones with what each side does with them.
      ...(isKnown(run.rehearsal) ? [] : added.map(name => `added ${code(name)} in ${code(suite)}`)),
      ...removed.map(name => `removed ${code(name)} from ${code(suite)}`),
      ...changed.map(({ name, parts }) => `changed ${code(name)} in ${code(suite)}${parts.length > 0 ? `: ${parts.map(code).join(', ')}` : ''}`),
    ])],
    ['Text of the specification', text.map(counted)],
    ['Bridge sources', bridge.map(counted)],
    ['All files', files.map(({ path, status }) => `${status} ${code(path)}`)],
  ].filter(([, items]) => items.length > 0);
}

function details(run, limit) {
  const body = [...rehearsalSections(run), ...sections(run)].map(([title, items]) => `**${title} (${items.length})**\n\n${shorten(items, limit).map(item => `- ${item}`).join('\n')}`);
  body.push(`[Compare on GitHub](${run.repository}/compare/${run.pinned}...${run.commit}). To print the whole report:\n\n\`\`\`sh\nnode scripts/agent-ui-sync.mjs ${run.standard} ${run.commit}${run.rehearsal === undefined ? '' : ' --rehearse'}\n\`\`\``);
  const what = run.reference.kind === 'default branch' || run.reference.kind === 'newest tag' ? run.reference.kind : 'the given reference';
  return `<details>\n<summary>${TITLES[run.standard]}, ${what}: details</summary>\n\n${body.join('\n\n')}\n\n</details>`;
}

function packageLine({ name, version, why, latest }) {
  const state = latest === undefined ? 'npm did not answer' : latest === version ? 'current' : `npm's latest is ${code(latest)}`;
  return `- ${code(name)} pinned at ${code(version)}: ${state}. ${why}`;
}

/** One line for each discussion. The link goes through GitHub's redirect, because a direct one would leave a mention in upstream's issue every week. */
function watchedLine({ repository, number, topic, touches, state, title, comments, updated }) {
  const now = state === undefined ? 'GitHub did not answer' : `${state}, ${plural(comments, 'comment')}, last change ${updated}: ${code(title)}`;
  return `- [${topic}](https://redirect.github.com/${repository}/issues/${number}), which touches "${touches}": ${now}`;
}

function watchedSummary(watched) {
  const count = wanted => watched.filter(({ state }) => state === wanted).length;
  return [[count('open'), 'open'], [count('closed'), 'closed'], [count(undefined), 'not known']].filter(([number]) => number > 0).map(([number, state]) => `${number} ${state}`).join(', ');
}

/** Stands at the top and not in the last line: GitHub may not answer in one week, and a topic that went and came back there would be two comments without news. */
function closedTopics(watched) {
  const closed = watched.filter(({ state }) => state === 'closed').map(({ topic }) => topic);
  return closed.length === 0 ? undefined : `An upstream discussion that touches one of our additions has closed: ${closed.join(', ')}.`;
}

/**
 * Always the last line of the report, and made only of our own words: the workflow posts it as a comment when it changes.
 */
function decision({ runs }) {
  const standards = wanted => [...new Set(runs.filter(wanted).map(run => TITLES[run.standard]))];
  const needing = standards(run => run.level === 'minor');
  if (needing.length > 0) {
    return `**Decision needed: ${needing.join(' and ')}.** A 1.0 schema changed inside its version, or a newer version exists. `
      + 'We treat that like a new minor version: the pin does not move until a decision on this report is recorded.';
  }
  const unknown = standards(run => run.failed !== undefined);
  if (unknown.length > 0) return `**Decision not known: ${unknown.join(' and ')}.** A comparison failed, so the pin does not move until it works again.`;
  const unrehearsed = standards(run => run.rehearsal?.failed !== undefined);
  if (unrehearsed.length > 0) return `**Decision not known: ${unrehearsed.join(' and ')}.** No 1.0 schema changed, but the rehearsal did not run, so nobody knows yet what the change does to us.`;
  const working = standards(needsWork);
  if (working.length > 0) return `**Work needed: ${working.join(' and ')}.** No 1.0 schema changed, but there is something to do or to read first. The top of this report lists it, and the pin moves in the change that does it.`;
  if (runs.some(run => run.level === 'ordinary')) return '**No decision needed.** No 1.0 schema changed. The pin can move in an ordinary reviewed change.';
  return '**No decision needed.** The pin stays where it is.';
}

const hasFailure = ({ runs }) => runs.some(run => run.failed !== undefined || run.rehearsal?.failed !== undefined);

/** Whether there is anything to tell. A comparison that failed is news. */
export const hasNews = ({ runs, packages, watched = [] }) => runs.some(run => run.failed !== undefined || (run.level !== undefined && run.level !== 'none'))
  || watched.some(({ state }) => state === 'closed')
  || packages.some(({ version, latest }) => latest !== undefined && latest !== version);

/** The report, folded, with long lists shortened until it fits in `maxLength` characters. */
export function renderReport(report, maxLength = Infinity) {
  const { runs, packages, watched = [] } = report;
  const behind = packages.filter(({ version, latest }) => latest !== undefined && latest !== version).length;
  const unknown = packages.filter(({ latest }) => latest === undefined).length;
  const write = limit => [
    // The workflow reads this line.
    `<!-- agent-ui-sync: ${hasFailure(report) ? 'incomplete' : hasNews(report) ? 'news' : 'no change'} -->`,
    ...[decision(report), closedTopics(watched), ...runs.filter(run => run.level !== undefined && run.level !== 'none').map(run => impact(run, limit))].filter(part => part !== undefined),
    '**What changed upstream**',
    [
      ...runs.map(run => `- ${verdict(run)}`),
      `- **Pinned development packages**: ${behind === 0 ? 'no newer version seen' : `${behind} of ${packages.length} differ from npm's latest`}${unknown > 0 ? `; ${unknown} could not be checked` : ''}.`,
      ...(watched.length > 0 ? [`- **Upstream discussions we watch**: ${watchedSummary(watched)}.`] : []),
    ].join('\n'),
    ...runs.filter(run => run.level !== undefined && run.level !== 'none').filter(run => run.rehearsal?.sameAs === undefined).map(run => details(run, limit)),
    `<details>\n<summary>Pinned development packages</summary>\n\n${packages.map(packageLine).join('\n')}\n\n</details>`,
    ...(watched.length > 0 ? [`<details>\n<summary>Upstream discussions we watch</summary>\n\n${watched.map(watchedLine).join('\n')}\n\n</details>`] : []),
    decision(report),
  ].join('\n\n') + '\n';
  if (maxLength === Infinity) return write(Infinity);
  for (const limit of [200, 80, 30, 10, 3, 0]) {
    const text = write(limit);
    if (text.length <= maxLength) return text;
  }
  throw new Error(`the report does not fit in ${maxLength} characters`);
}
