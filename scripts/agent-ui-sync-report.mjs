/**
 * The upstream report as Markdown for a GitHub issue (FORMA-458).
 *
 * Names, paths and values in the report come from other people's repositories.
 * Each one is printed by `code()`, inside a code span on one line, where GitHub
 * notifies nobody, links nothing and reads no HTML. Nothing from upstream is
 * printed any other way.
 *
 * Verified by: scripts/agent-ui-sync.test.mjs > "upstream text cannot leave its code span"
 */
import { SCHEMA_ITSELF } from './agent-ui-sync-diff.mjs';

const LONGEST = 120;

export function code(value) {
  const text = (typeof value === 'string' ? value : JSON.stringify(value) ?? 'nothing')
    // \p{C} is control, formatting (direction marks too) and unassigned characters; \p{Z} is every separator.
    .replace(/[\p{C}\p{Z}]+/gu, ' ').replaceAll('`', "'").trim();
  const characters = [...text];
  return `\`${characters.length > LONGEST ? `${characters.slice(0, LONGEST).join('')}…` : text || '(blank)'}\``;
}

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
  const named = ({ path, status, ...rest }) => `${status} ${code(path)}, ${lines(rest)}`;
  return [
    ['Files that could not be read', unreadable.map(({ path, reason }) => `${code(path)}: ${code(reason)}`)],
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
      ...added.map(name => `added ${code(name)} in ${code(suite)}`),
      ...removed.map(name => `removed ${code(name)} from ${code(suite)}`),
      ...changed.map(({ name, parts }) => `changed ${code(name)} in ${code(suite)}${parts.length > 0 ? `: ${parts.map(code).join(', ')}` : ''}`),
    ])],
    ['Text of the specification', text.map(named)],
    ['Bridge sources', bridge.map(named)],
    ['All files', files.map(({ path, status }) => `${status} ${code(path)}`)],
  ].filter(([, items]) => items.length > 0);
}

function details(run, limit) {
  const body = sections(run).map(([title, items]) => {
    const shown = items.slice(0, limit).map(item => `- ${item}`);
    if (items.length > limit) shown.push(`- ${items.length - limit} more, not shown here`);
    return `**${title} (${items.length})**\n\n${shown.join('\n')}`;
  });
  body.push(`[Compare on GitHub](${run.repository}/compare/${run.pinned}...${run.commit}). To print the whole report:\n\n\`\`\`sh\nnode scripts/agent-ui-sync.mjs ${run.standard} ${run.commit}\n\`\`\``);
  const what = run.reference.kind === 'default branch' || run.reference.kind === 'newest tag' ? run.reference.kind : 'the given reference';
  return `<details>\n<summary>${TITLES[run.standard]}, ${what}: details</summary>\n\n${body.join('\n\n')}\n\n</details>`;
}

function packageLine({ name, version, why, latest }) {
  const state = latest === undefined ? 'npm did not answer' : latest === version ? 'current' : `npm's latest is ${code(latest)}`;
  return `- ${code(name)} pinned at ${code(version)}: ${state}. ${why}`;
}

/** Always the last line of the report, and made only of our own words: the workflow posts it as a comment when it changes. */
function decision(runs) {
  const standards = wanted => [...new Set(runs.filter(wanted).map(run => TITLES[run.standard]))];
  const needing = standards(run => run.level === 'minor');
  if (needing.length > 0) {
    return `**Decision needed: ${needing.join(' and ')}.** A 1.0 schema changed inside its version, or a newer version exists. `
      + 'We treat that like a new minor version: the pin does not move until a decision on this report is recorded.';
  }
  const unknown = standards(run => run.failed !== undefined);
  if (unknown.length > 0) return `**Decision not known: ${unknown.join(' and ')}.** A comparison failed, so the pin does not move until it works again.`;
  if (runs.some(run => run.level === 'ordinary')) return '**No decision needed.** No 1.0 schema changed. The pin can move in an ordinary reviewed change.';
  return '**No decision needed.** The pin stays where it is.';
}

const hasFailure = ({ runs }) => runs.some(run => run.failed !== undefined);

/** Whether there is anything to tell. A comparison that failed is news. */
export const hasNews = ({ runs, packages }) => runs.some(run => run.failed !== undefined || (run.level !== undefined && run.level !== 'none'))
  || packages.some(({ version, latest }) => latest !== undefined && latest !== version);

/** The report, folded, with long lists shortened until it fits in `maxLength` characters. */
export function renderReport(report, maxLength = Infinity) {
  const { runs, packages } = report;
  const behind = packages.filter(({ version, latest }) => latest !== undefined && latest !== version).length;
  const unknown = packages.filter(({ latest }) => latest === undefined).length;
  const write = limit => [
    // The workflow reads this line.
    `<!-- agent-ui-sync: ${hasFailure(report) ? 'incomplete' : hasNews(report) ? 'news' : 'no change'} -->`,
    [
      ...runs.map(run => `- ${verdict(run)}`),
      `- **Pinned development packages**: ${behind === 0 ? 'no newer version seen' : `${behind} of ${packages.length} differ from npm's latest`}${unknown > 0 ? `; ${unknown} could not be checked` : ''}.`,
    ].join('\n'),
    ...runs.filter(run => run.level !== undefined && run.level !== 'none').map(run => details(run, limit)),
    `<details>\n<summary>Pinned development packages</summary>\n\n${packages.map(packageLine).join('\n')}\n\n</details>`,
    decision(runs),
  ].join('\n\n') + '\n';
  if (maxLength === Infinity) return write(Infinity);
  for (const limit of [200, 80, 30, 10, 3, 0]) {
    const text = write(limit);
    if (text.length <= maxLength) return text;
  }
  throw new Error(`the report does not fit in ${maxLength} characters`);
}
