// The agent files of an app (plan §6, §7, Appendix A; steps 3.2, 3.3): the
// managed block in AGENTS.md, the @AGENTS.md import in CLAUDE.md, and the
// project configs of a named client. Shared by `forma agents` and
// `forma new --agents`.
//
// Rules (plan §7, §10 A2, D39, D53):
// - Only the region between the BEGIN and END markers of AGENTS.md is ever
//   replaced; every byte outside it stays. CLAUDE.md gains one @AGENTS.md line
//   when it has none, and nothing else. Both are spliced as bytes, never
//   decoded and re-encoded (BB-050); a UTF-16 or UTF-32 file is CLI-021 (D65b).
// - Only named clients get files. claude: .mcp.json at the root and in admin/
//   (D39). vscode: the same root .mcp.json, its entry with a type (D77; VS Code
//   drops .vscode/mcp.json). cursor: .cursor/mcp.json, its path through
//   ${workspaceFolder}, since the folder its servers start in is not documented.
//   Each is merged by the forma-stack key alone; a differing forma-stack entry
//   is CLI-009 and nothing is written. codex and claude-desktop keep their
//   configs at user level, so forma prints their entry (with the absolute bin
//   path that fixes the root, D53) and writes nothing for them.
// - No approval, trust or autostart setting is ever written.
// - The MCP files and entries are written while the MCP door is on (MCP_DOOR in
//   core/release.ts, D56), as it is since 3.2.2.
// - Every target is checked before the first write (CLI-017, CLI-009, CLI-004,
//   CLI-021, which is also a file over the read cap: BB-032), and every
//   changing file is staged as a temp file beside its target before the first
//   rename (CLI-019: safe-write.ts writeAllSafe, BB-035), so a refusal leaves
//   every file as it was. --check refuses the same targets the same way (D67).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseExpression } from '@babel/parser';
import { CliRefusal } from './codes.js';
import { mcpDoor } from './release.js';
import { escapeInvisible, projectText, quoteArg, stripUnsafe } from './render.js';
import { readSafeBytes, SAFE_READ_CAP, TOO_LARGE, writeAllSafe } from './safe-write.js';
import { addCli, assertVersionsMatch, hoistedNext, installedAbove, lockedVersions, majorMinor, nextLinesFor, olderVersion, ownPackageDir, packageManager, projectMinor, readVersions, STRICT_SEMVER, versionInText } from './versions.js';
import { parseJson } from './json.js';
import { againLine, declaresPackage, installerLine, installHow, installLines, linkNote, notReadInfo, readContained, readJsonFile, reinstallLine, whereRun, type Project } from './project.js';
import { npmAdmits, rangeAdmitsMinor } from './semver-range.js';

export const CLIENTS = ['claude', 'codex', 'claude-desktop', 'cursor', 'vscode'] as const;
export type Client = (typeof CLIENTS)[number];
/** The clients as a sentence names them. */
export const CLIENT_NAMES: Readonly<Record<Client, string>> = Object.freeze({
  claude: 'Claude Code',
  codex: 'Codex',
  'claude-desktop': 'Claude Desktop',
  cursor: 'Cursor',
  vscode: 'VS Code',
});

export const SERVER_KEY = 'forma-stack';
export const BLOCK_END = '<!-- END:forma-agent-rules -->';
const BEGIN_PREFIX = '<!-- BEGIN:forma-agent-rules ';
const IMPORT_LINE = '@AGENTS.md';
/** The CLI's bin below the app root (D37). */
const BIN_SEGMENTS = ['admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'] as const;
/** The bundled skill and where `--skill` copies it, per client: where each reads project skills (D77). */
const SKILL_NAME = 'forma-stack';
const SKILL_DIRS: Readonly<Record<Client, string | null>> = Object.freeze({
  claude: `.claude/skills/${SKILL_NAME}`,
  codex: `.agents/skills/${SKILL_NAME}`,
  'claude-desktop': null,
  cursor: `.agents/skills/${SKILL_NAME}`,
  vscode: `.github/skills/${SKILL_NAME}`,
});

export type FileState = 'missing' | 'stale' | 'current';

export interface AgentsFile {
  /** Root-relative, with `/`. */
  path: string;
  /** What the file held before this run. */
  state: FileState;
  /** Why a stale file is stale. */
  detail?: string;
  /** This run wrote it. */
  written: boolean;
}

export interface ClientEntry {
  client: Client;
  /** Where the user puts it (a user-level config forma never writes). */
  file: string;
  /** The entry to paste: the app's own path, with nothing invisible in it but as the format's escape. */
  text: string;
}

export interface AgentsOutcome {
  /** The stamp of the block this CLI writes: `3.2.0 cli=3.2.8`. */
  block: string;
  files: AgentsFile[];
  steps: string[];
  entry: ClientEntry | null;
  next: string[];
  /** D85c: a block stamped by a newer @getforma/cli, named in one line; BB-244: a skill copy that is not the shipped one. */
  info: string[];
}

export interface AgentsOptions {
  client?: Client;
  skill?: boolean;
  /** Report only; write nothing. */
  check?: boolean;
  cliVersion: string;
  /** The folder the command ran in, for the npm next line (BB-082); the app root when absent. */
  cwd?: string;
}

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

/** The block from templates/agents-block.md, stamped with `cliVersion`, LF, no final newline. */
export function renderBlock(cliVersion: string, templateText?: string): string {
  const raw = templateText ?? readFileSync(path.join(ownPackageDir(), 'templates', 'agents-block.md'), 'utf8');
  const lines = raw.replace(/\r\n/g, '\n').trimEnd().split('\n');
  lines[0] = lines[0].replace(/ cli=\S+ -->$/, ` cli=${cliVersion} -->`);
  return lines.join('\n');
}

/** A stamp as this CLI writes it: `<forma version> cli=<cli version>`, or `<forma version> v0`. */
const STAMP = /^(\S+) (?:cli=(\S+)|v0)$/;

/**
 * A stamp read from AGENTS.md as the doors show it: a well-formed stamp of
 * strict semver versions as is, anything else stripped, capped and quoted,
 * so no `$(` or backtick in it reaches the text form bare.
 */
function shownStamp(stamp: string): string {
  const m = STAMP.exec(stamp);
  if (m && STRICT_SEMVER.test(m[1]) && (m[2] === undefined || STRICT_SEMVER.test(m[2]))) return stamp;
  return projectText(stripUnsafe(stamp), 60);
}

/** `3.2.0 cli=3.2.8` from a BEGIN line. */
function stampOf(beginLine: string): string {
  return beginLine.trim().slice(BEGIN_PREFIX.length).replace(/\s*-->$/, '');
}

// BB-050: a file forma writes back is handled as bytes. A "view" is the file
// with one character per byte (latin1), so every offset is a byte offset, a
// slice is the bytes it covers, and nothing is decoded lossily. Markers and
// the import line are ASCII, so they read the same in a view; a line's text is
// decoded as UTF-8 only to compare it.

const viewOfBytes = (bytes: Buffer): string => bytes.toString('latin1');
const bytesOfView = (view: string): Buffer => Buffer.from(view, 'latin1');
/** `text` as the view of its UTF-8 bytes. */
const viewOfText = (text: string): string => Buffer.from(text, 'utf8').toString('latin1');

interface Line {
  start: number;
  /** End of the content, before any \r\n or \n. */
  end: number;
  /** The line decoded as UTF-8, for comparing only. */
  text: string;
}

function linesOf(view: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  while (start <= view.length) {
    const nl = view.indexOf('\n', start);
    const stop = nl === -1 ? view.length : nl;
    const end = stop > start && view[stop - 1] === '\r' ? stop - 1 : stop;
    const raw = view.slice(start, end);
    out.push({ start, end, text: /[\x80-\xff]/.test(raw) ? bytesOfView(raw).toString('utf8') : raw });
    if (nl === -1) break;
    start = nl + 1;
  }
  return out;
}

/** `bytes` with each CRLF as LF; every other byte as it is (latin1 maps each byte to one character and back). */
function foldEol(bytes: Buffer): Buffer {
  return Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
}

function eolOf(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/**
 * Refuses a file forma cannot place ASCII lines in (BB-050): one that starts
 * with a UTF-16 or UTF-32 byte order mark, or holds a NUL byte (UTF-16 and
 * UTF-32 text without a mark, or a binary file). A UTF-8 line added to it
 * would leave a file valid in neither encoding. CLI-021 (D65b, in place of
 * CLI-004): the file is saved as UTF-8 text, then the command is re-run.
 */
function refuseUnplaceable(rel: string, bytes: Buffer): void {
  const mark = bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
  if (!mark && !bytes.includes(0)) return;
  throw new CliRefusal(
    'CLI-021',
    `${rel} is not UTF-8 text (${mark ? 'it starts with a UTF-16 or UTF-32 byte order mark' : 'it holds NUL bytes'}); forma adds its lines only to a file it can edit byte for byte, and changed nothing`,
    [`Save ${rel} as UTF-8 text under 4 MiB, then re-run`],
  );
}

/** A merge as the bytes to write. */
export interface ByteMerge {
  bytes: Buffer;
  state: FileState;
  detail?: string;
}

function asMerge(existing: string | null, merge: ByteMerge): Merge {
  const text = existing !== null && merge.state === 'current' ? existing : merge.bytes.toString('utf8');
  return { text, state: merge.state, ...(merge.detail ? { detail: merge.detail } : {}) };
}

export interface Merge {
  text: string;
  state: FileState;
  detail?: string;
}

/**
 * AGENTS.md with `block` in it: a new file holds the block; a file without
 * markers gets it appended after a blank line; a file with one BEGIN and one
 * END marker gets the region between them (markers included) replaced. Any
 * other marker count refuses with CLI-004. Bytes outside the region never
 * change, including white space on a marker's own line.
 */
export function mergeBlock(existing: string | null, block: string): Merge {
  return asMerge(existing, mergeBlockBytes(existing === null ? null : Buffer.from(existing, 'utf8'), block));
}

/** mergeBlock over the file's bytes: the bytes outside the region are the same bytes after it (BB-050). */
export function mergeBlockBytes(existing: Buffer | null, block: string): ByteMerge {
  if (existing === null) return { bytes: Buffer.from(`${block}\n`, 'utf8'), state: 'missing' };
  refuseUnplaceable('AGENTS.md', existing);
  const view = viewOfBytes(existing);
  const eol = eolOf(view);
  const withEol = viewOfText(block.replace(/\n/g, eol));
  const lines = linesOf(view);
  const begins = lines.filter((l) => l.text.trim().startsWith(BEGIN_PREFIX.trim()));
  const ends = lines.filter((l) => l.text.trim() === BLOCK_END);
  if (begins.length === 0 && ends.length === 0) {
    const sep = view === '' ? '' : view.endsWith('\n') ? eol : `${eol}${eol}`;
    return { bytes: bytesOfView(`${view}${sep}${withEol}${eol}`), state: 'missing' };
  }
  // One refusal per fault (BB-080): one BEGIN and one END in the wrong order
  // is not a count to correct, so it gets its own sentence and next line.
  if (begins.length === 1 && ends.length === 1 && ends[0].start < begins[0].start) {
    throw new CliRefusal(
      'CLI-004',
      'AGENTS.md has its END forma-agent-rules marker above its BEGIN marker; forma replaces only what lies between a BEGIN line and the END line below it',
      ['Move the END line below the BEGIN line in AGENTS.md (or remove both lines), then re-run'],
    );
  }
  if (begins.length !== 1 || ends.length !== 1) {
    throw new CliRefusal(
      'CLI-004',
      `AGENTS.md holds ${begins.length} BEGIN and ${ends.length} END forma-agent-rules markers; forma replaces only one BEGIN...END pair`,
      ['Keep one BEGIN:forma-agent-rules ... END:forma-agent-rules pair in AGENTS.md (or remove both), then re-run'],
    );
  }
  // The region is the two markers and what lies between them. White space
  // that shares a marker's line (a byte order mark or an indent before BEGIN,
  // spaces after END) is outside it and stays (BB-050, round 2). The markers
  // are ASCII, so indexOf on the view finds their byte offsets.
  const from = view.indexOf(BEGIN_PREFIX.trim(), begins[0].start);
  const to = view.indexOf(BLOCK_END, ends[0].start) + BLOCK_END.length;
  const region = view.slice(from, to).replace(/\r\n/g, '\n');
  if (region === viewOfText(block)) return { bytes: existing, state: 'current' };
  const oldStamp = stampOf(begins[0].text);
  const newStamp = stampOf(block.split('\n')[0]);
  const detail = oldStamp !== newStamp ? `stamped ${shownStamp(oldStamp)}, this CLI writes ${newStamp}` : 'text differs';
  return { bytes: bytesOfView(`${view.slice(0, from)}${withEol}${view.slice(to)}`), state: 'stale', detail };
}

/** CLAUDE.md with one `@AGENTS.md` line: added at the end when no line is exactly that. */
export function mergeImport(existing: string | null): Merge {
  return asMerge(existing, mergeImportBytes(existing === null ? null : Buffer.from(existing, 'utf8')));
}

/** mergeImport over the file's bytes: the file's own bytes stay, the line is added after them (BB-050). */
export function mergeImportBytes(existing: Buffer | null): ByteMerge {
  if (existing === null) return { bytes: Buffer.from(`${IMPORT_LINE}\n`, 'utf8'), state: 'missing' };
  refuseUnplaceable('CLAUDE.md', existing);
  const view = viewOfBytes(existing);
  if (linesOf(view).some((l) => l.text.trim() === IMPORT_LINE)) return { bytes: existing, state: 'current' };
  const eol = eolOf(view);
  const sep = view === '' || view.endsWith('\n') ? '' : eol;
  return { bytes: bytesOfView(`${view}${sep}${IMPORT_LINE}${eol}`), state: 'missing' };
}

// ---------------------------------------------------------------------------
// Client configs
// ---------------------------------------------------------------------------

export interface McpEntry {
  /** Written for a client whose entries need one; an entry that has it is the same launch. */
  type?: 'stdio';
  command: string;
  args: string[];
}

/** The project MCP configs of a client, with our entry for each; none for a client whose config is user-level. */
export function clientConfigs(client: Client): Array<{ rel: string; entry: McpEntry }> {
  const bin = BIN_SEGMENTS.join('/');
  switch (client) {
    case 'claude':
      // D39: the root launches through admin/, admin/ launches directly.
      return [
        { rel: '.mcp.json', entry: { command: 'node', args: [bin, 'mcp'] } },
        { rel: 'admin/.mcp.json', entry: { command: 'node', args: [BIN_SEGMENTS.slice(1).join('/'), 'mcp'] } },
      ];
    case 'vscode':
      return [{ rel: '.mcp.json', entry: { type: 'stdio', command: 'node', args: [bin, 'mcp'] } }];
    case 'cursor':
      return [{ rel: '.cursor/mcp.json', entry: { type: 'stdio', command: 'node', args: [`\${workspaceFolder}/${bin}`, 'mcp'] } }];
    case 'codex':
    case 'claude-desktop':
      return [];
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Whether an existing forma-stack entry is ours: the same command and args,
 * with or without the README's --docs-only after them (BB-270); other keys
 * only `type: "stdio"` or an empty `env` (what `claude mcp add` writes for the
 * same launch).
 */
function sameEntry(existing: unknown, ours: McpEntry): existing is Record<string, unknown> {
  if (!isPlainObject(existing)) return false;
  for (const [key, value] of Object.entries(existing)) {
    if (key === 'command' || key === 'args') continue;
    if (key === 'type' && value === 'stdio') continue;
    if (key === 'env' && isPlainObject(value) && Object.keys(value).length === 0) continue;
    return false;
  }
  const args = existing.args;
  return (
    existing.command === ours.command &&
    Array.isArray(args) &&
    (args.length === ours.args.length || (args.length === ours.args.length + 1 && args.at(-1) === '--docs-only')) &&
    ours.args.every((a, i) => a === args[i])
  );
}

function indentOf(text: string): string | number {
  const m = /^([ \t]+)\S/m.exec(text);
  return m ? m[1] : 2;
}

function mergeConflict(rel: string, why: string, entry: McpEntry): CliRefusal {
  return new CliRefusal('CLI-009', `${rel} ${why}; forma changes no ${SERVER_KEY} entry it did not write`, [
    `Merge by hand: set mcpServers.${SERVER_KEY} in ${rel} to ${JSON.stringify(entry)}`,
  ]);
}

/**
 * The text of a project MCP config with `type` as the first key of its
 * forma-stack entry, laid out as the key it stands before; every other
 * character stays. JSON is read as the JavaScript it also is, for the places.
 * Null when the entry is not there for certain: a key on the way to it twice.
 */
function withType(text: string, type: string): string | null {
  // Babel's own node types are loose where this only looks at shapes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let node: any;
  try {
    node = parseExpression(text);
    for (const key of ['mcpServers', SERVER_KEY]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const found = node.properties.filter((p: any) => p.key.value === key);
      if (found.length !== 1) return null;
      node = found[0].value;
    }
  } catch {
    return null;
  }
  const at = node.start + 1;
  const { key, value } = node.properties[0];
  const before = text.slice(at, key.start);
  const colon = text.slice(key.end, value.start);
  const gap = before === '' && colon.endsWith(' ') ? ' ' : '';
  return `${text.slice(0, at)}${before}"type"${/^ *: *$/.test(colon) ? colon : ': '}${JSON.stringify(type)},${gap}${text.slice(at)}`;
}

/**
 * A project MCP config with our forma-stack entry: added under mcpServers,
 * keeping every other key and server (the file is written again, as JSON);
 * CLI-009 when the file is not a JSON object or already holds a different
 * forma-stack entry. An entry of ours without the `type` this client needs
 * gains it, and no other byte changes (claude and vscode share .mcp.json, and
 * claude takes both ways for its own).
 */
export function mergeMcpJson(existing: string | null, rel: string, entry: McpEntry): Merge {
  if (existing === null) {
    return { text: `${JSON.stringify({ mcpServers: { [SERVER_KEY]: entry } }, null, 2)}\n`, state: 'missing' };
  }
  let parsed: unknown;
  try {
    parsed = parseJson(existing);
  } catch {
    throw mergeConflict(rel, 'is not valid JSON', entry);
  }
  if (!isPlainObject(parsed)) throw mergeConflict(rel, 'is not a JSON object', entry);
  const servers = parsed.mcpServers;
  if (servers !== undefined && !isPlainObject(servers)) throw mergeConflict(rel, 'has an mcpServers that is not an object', entry);
  if (servers !== undefined && Object.hasOwn(servers, SERVER_KEY)) {
    const theirs = servers[SERVER_KEY];
    if (!sameEntry(theirs, entry)) throw mergeConflict(rel, `already has a different ${SERVER_KEY} entry`, entry);
    if (entry.type === undefined || Object.hasOwn(theirs, 'type')) return { text: existing, state: 'current' };
    const text = withType(existing, entry.type);
    if (text === null) throw mergeConflict(rel, `has a ${SERVER_KEY} entry that forma cannot find for certain (a key is there twice)`, entry);
    return { text, state: 'stale', detail: `its ${SERVER_KEY} entry has no "type"` };
  }
  parsed.mcpServers = { ...(servers ?? {}), [SERVER_KEY]: entry };
  const eol = eolOf(existing);
  const text = JSON.stringify(parsed, null, indentOf(existing)).replace(/\n/g, eol);
  return { text: `${text}${eol}`, state: 'missing' };
}

/**
 * mergeMcpJson over the file's bytes (BB-050). Adding the entry re-serialises
 * the whole file, so it is only safe for a file that is valid UTF-8: anything else
 * would come back with its other bytes replaced, and is refused CLI-009 (merge
 * by hand) with the file as it was.
 */
export function mergeMcpJsonBytes(existing: Buffer | null, rel: string, entry: McpEntry): ByteMerge {
  let text: string | null = null;
  if (existing !== null) {
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(existing);
    } catch {
      throw mergeConflict(rel, 'is not valid UTF-8', entry);
    }
  }
  const merge = mergeMcpJson(text, rel, entry);
  return {
    bytes: existing !== null && merge.state === 'current' ? existing : Buffer.from(merge.text, 'utf8'),
    state: merge.state,
    ...(merge.detail ? { detail: merge.detail } : {}),
  };
}

/** The bin path that fixes this app's root (D53), for user-level entries. */
export function absoluteBin(root: string): string {
  return path.join(root, ...BIN_SEGMENTS);
}

function userEntry(client: Client, root: string): ClientEntry | null {
  const bin = absoluteBin(root);
  if (client === 'codex') {
    return {
      client,
      file: '~/.codex/config.toml',
      text: [`[mcp_servers.${SERVER_KEY}]`, 'command = "node"', `args = [${escapeInvisible(JSON.stringify(bin), 'toml')}, "mcp"]`].join('\n'),
    };
  }
  if (client === 'claude-desktop') {
    const file =
      process.platform === 'win32'
        ? '%APPDATA%\\Claude\\claude_desktop_config.json'
        : process.platform === 'darwin'
          ? '~/Library/Application Support/Claude/claude_desktop_config.json'
          : '~/.config/Claude/claude_desktop_config.json';
    return { client, file, text: `"${SERVER_KEY}": ${escapeInvisible(JSON.stringify({ command: 'node', args: [bin, 'mcp'] }), 'json')}` };
  }
  return null;
}

/** The release whose MCP door turns on (D56). */
export const MCP_RELEASE = '3.2.2';

/** How each client picks the Forma rules up, for the step line while the MCP door is off. */
const RULES_STEP: Readonly<Record<Client, string>> = Object.freeze({
  claude: 'CLAUDE.md imports AGENTS.md, so a new session started in the app root loads the Forma rules',
  codex: 'Codex reads AGENTS.md, so a new session started in the app root loads the Forma rules',
  'claude-desktop': 'Claude Desktop reads no project file, so point it at AGENTS.md yourself',
  cursor: 'Cursor reads AGENTS.md, so open the app root as the project to load the Forma rules',
  vscode: 'VS Code reads AGENTS.md, so open the app root to load the Forma rules',
});

const NO_APPROVAL = 'forma writes no approval, trust or autostart setting.';

function clientSteps(client: Client, entry: ClientEntry | null): string[] {
  const name = CLIENT_NAMES[client];
  if (!mcpDoor()) return [`${name}: ${RULES_STEP[client]}. The forma-stack MCP server arrives in ${MCP_RELEASE}; until then use the forma CLI.`];
  switch (client) {
    case 'claude':
      return [
        `${name}: start a new session in the app root (restart an open one); when it asks to approve the project MCP server ${SERVER_KEY} from .mcp.json, approve it. ${NO_APPROVAL}`,
      ];
    case 'cursor':
      return [
        `${name}: open the app root as the project; the server ${SERVER_KEY} is listed under Customize in the sidebar, where you can turn it on or off. ${NO_APPROVAL}`,
      ];
    case 'vscode':
      return [
        `${name}: open the app root, turn the setting chat.mcp.workspaceRootConfig.enabled on, and trust the server ${SERVER_KEY} when VS Code asks. ${NO_APPROVAL}`,
      ];
    case 'codex':
    case 'claude-desktop': {
      const where = client === 'codex' ? 'to' : 'under "mcpServers" in';
      const after = client === 'codex' ? 'then start a new Codex session in the app root' : 'then quit and reopen Claude Desktop and approve the server';
      return [
        `${name} (opt-in): its MCP config is user-level, so forma writes none. To serve this app's tools, add the entry below ${where} ${entry?.file ?? 'its config'}, ${after}.`,
      ];
    }
  }
}

// ---------------------------------------------------------------------------
// The skill
// ---------------------------------------------------------------------------

function listFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...listFiles(full, rel));
    else out.push(rel);
  }
  return out;
}

/** The bundled skill's files: root-relative destination and text. */
function skillFiles(destDir: string): Array<{ rel: string; text: string }> {
  const src = path.join(ownPackageDir(), 'skills', SKILL_NAME);
  return listFiles(src).map((rel) => ({ rel: `${destDir}/${rel}`, text: readFileSync(path.join(src, rel), 'utf8') }));
}

/** The start of a command that installs or runs a package: an option, the package, or a verb that takes one stands behind the tool. In a sentence another word does. */
const PACKAGE_COMMAND = /\b(?:npm|npx|pnpm|yarn|bunx)\s+(?:-\S|["']?@|(?:i|install|add|exec|x|dlx|global|workspace)\s)/;

/** The CLI versions that a skill's install commands pin, each command on one line and in one code span. A version that a note only mentions is not one (BB-244, BB-255). */
function cliVersionsIn(text: string): string[] {
  return text.split(/[\r\n`;|&]/).flatMap((command) => {
    const at = command.search(PACKAGE_COMMAND);
    const pin = at === -1 ? null : /@getforma\/cli@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(command.slice(at));
    return pin === null ? [] : [pin[1]];
  });
}

/** A file of a skill copy that --skill did not ask for (BB-244): it refuses nothing, and one that is there and is not read gets an info line. */
function lookAtCopy(root: string, rel: string, info: string[]): Buffer | null {
  const read = readContained(root, path.join(root, rel), SAFE_READ_CAP);
  if (read.ok) return Buffer.from(read.text, 'utf8');
  if (read.why !== 'missing') info.push(notReadInfo(rel, read.why));
  return null;
}

// ---------------------------------------------------------------------------
// Version gate
// ---------------------------------------------------------------------------

/**
 * The version of the @getforma/core installed in admin/node_modules, as its
 * package.json gives it (untrusted text), or null when none is installed
 * (BB-018: the installed version decides, as plan §4 versions.ts does for
 * every command).
 */
function installedCore(root: string): string | null {
  const read = readJsonFile(path.join(root, 'admin', 'node_modules', '@getforma', 'core', 'package.json'));
  const pkg = read.ok ? read.value : null;
  return isPlainObject(pkg) && typeof pkg.version === 'string' ? pkg.version : null;
}

/** The range admin/package.json declares for a package, @getforma/core if none is named, or null when it declares none. */
function declaredRange(root: string, name = '@getforma/core'): string | null {
  const read = readJsonFile(path.join(root, 'admin', 'package.json'));
  const pkg = read.ok ? read.value : null;
  if (!isPlainObject(pkg)) return null;
  for (const field of ['dependencies', 'devDependencies']) {
    const deps = pkg[field];
    const spec = isPlainObject(deps) ? deps[name] : undefined;
    if (typeof spec === 'string') return aliasedRange(spec);
  }
  return null;
}

/**
 * The range of an npm: alias of @getforma/core itself (`npm:@getforma/core@3.1.0`
 * is `3.1.0`; with no range, any version); any other spec as written. An
 * alias of another package says nothing about Forma's version and stays
 * unknown to the gate.
 */
function aliasedRange(spec: string): string {
  const alias = /^npm:@getforma\/core(?:@(.*))?$/.exec(spec.trim());
  return alias ? (alias[1] ?? '') : spec;
}

/**
 * The gate before npm ci (BB-056): refuses with CLI-001 when the declared
 * range cannot resolve to a version of this CLI's minor. `^3.1.0` can resolve
 * to 3.2.x, so it passes; `~3.1`, `3.1.x`, `>=3.1.0 <3.2.0` cannot. A spec
 * that is not a semver range (a tag, a git or file spec) is unknown and passes.
 * An npm: alias of @getforma/core is read by its own range. The refusal
 * echoes the declared range the way every other echo does (quoteArg): as it
 * is written, with each invisible character and space look-alike named.
 */
function refuseDeclared(project: Project, cliMinor: string | null, cwd: string = project.npmDir): void {
  const spec = declaredRange(project.root);
  if (spec === null || cliMinor === null) return;
  const verdict = rangeAdmitsMinor(spec, cliMinor);
  if (verdict === null || verdict.admits) return;
  const where =
    verdict.only !== null
      ? `admin/package.json pins @getforma/core ${verdict.only}.x`
      : // The range as declared (BB-043's class): quoteArg keeps its spaces and names what cannot be seen.
        `admin/package.json declares @getforma/core ${quoteArg(spec)}, which cannot resolve to ${cliMinor}.x`;
  throw new CliRefusal('CLI-001', `${where}; this CLI writes the Forma ${cliMinor}.x rules; ${installHow(project.npmDir, `run the next line${whereRun(project, cwd)}`)}`, nextLinesFor(verdict.nearest, project.npmDir, { project, cwd }));
}

/** The cli= version of the one block in AGENTS.md, or null when there is no such block or stamp. */
function blockCli(root: string): string | null {
  const bytes = readSafeBytes(root, 'AGENTS.md');
  if (bytes === null || bytes === TOO_LARGE) return null;
  const begins = linesOf(viewOfBytes(bytes)).filter((l) => l.text.trim().startsWith(BEGIN_PREFIX.trim()));
  return begins.length === 1 ? (STAMP.exec(stampOf(begins[0].text))?.[2] ?? null) : null;
}

/**
 * BB-218: refuses with CLI-003 when this CLI is older than the @getforma/cli
 * admin/package-lock.json gives. The install is stale, as BB-200 says it for
 * Forma's packages: no newer file is called stale, and no block is written
 * back older. A block stamped by a newer CLI alone is no stale install (D85c):
 * npm ci would bring this CLI back, so the block is judged as before, and the
 * caller gives newerStampInfo's line.
 */
function refuseOlderCli(project: Project, cliVersion: string, cwd: string = project.npmDir): void {
  const locked = packageManager(project.npmDir) === 'npm' ? (lockedVersions(project)?.('@getforma/cli') ?? null) : null;
  if (locked === null || !olderVersion(cliVersion, locked)) return;
  const { says, line, next, why } = reinstallLine(project.npmDir, { project, cwd });
  // The lock's version is read from the project, so the message is marked as CLI-001's is.
  throw new CliRefusal('CLI-003', `This CLI is @getforma/cli ${cliVersion}, older than the ${locked} that admin/package-lock.json gives: the install is stale; ${says(`run ${line} in admin/${why}`)}`, [next], {
    untrusted_fields: ['message'],
  });
}

/** D85c: the info line for a block in AGENTS.md stamped by a newer CLI than this one; none otherwise. */
function newerStampInfo(root: string, cliVersion: string): string[] {
  const stamped = blockCli(root);
  if (stamped === null || !olderVersion(cliVersion, stamped)) return [];
  return [`the block in AGENTS.md was written by a newer @getforma/cli (cli=${projectText(stamped, 60)}); this CLI, ${cliVersion}, writes its own block`];
}

/**
 * Whether the app's own install brings a CLI other than `cliVersion` (BB-268),
 * so that the rules written now would not fit it: by the lockfile, where what
 * it gives is in the declared range, else by that range. The lockfiles of pnpm
 * and yarn are not read, so there only an exact version is sure. A request that
 * is no range is not known to.
 */
function bringsOtherCli(project: Project, cliVersion: string): boolean {
  const range = declaredRange(project.root, '@getforma/cli') ?? '';
  if (packageManager(project.npmDir) !== 'npm') return npmAdmits(range, cliVersion) !== null && range.trim().replace(/^[v=]+/, '') !== cliVersion;
  const locked = (lockedVersions(project, 'npm-shrinkwrap.json') ?? lockedVersions(project))?.('@getforma/cli') ?? null;
  if (locked !== null && npmAdmits(range, locked) !== false) return locked !== cliVersion;
  return npmAdmits(range, cliVersion) === false;
}

// ---------------------------------------------------------------------------
// Plan and apply
// ---------------------------------------------------------------------------

interface Change {
  rel: string;
  merge: ByteMerge;
}

/** What a file over the read cap is called in its CLI-021 refusal. */
export const TOO_LARGE_DETAIL = 'larger than forma reads';

/**
 * Plans every file for `root` (a real Forma Stack root) and, unless `check`,
 * writes the ones that change. Every refusal happens before the first file
 * changes: the checks first, then every new text staged beside its target,
 * and only then the renames.
 */
export function syncAgents(root: string, opts: AgentsOptions): AgentsOutcome {
  const cliMinor = majorMinor(opts.cliVersion);
  const npmDir = path.join(root, 'admin');
  const project = { root, mode: 'stack' as const, npmDir };
  // The installed version decides (BB-018); the declared range only before npm ci (BB-056).
  const installed = installedCore(root);
  if (installed === null) refuseDeclared(project, cliMinor, opts.cwd);
  else {
    // The comparison of info and check, crates included, and its next lines (BB-246).
    const report = readVersions(project, opts.cliVersion, opts.cwd, true);
    // Only a strict semver has a minor, as in readVersions; anything else is a
    // mismatch, shown through the one version helper (BB-043): quoted, capped.
    if (projectMinor(installed) !== cliMinor) {
      throw new CliRefusal('CLI-001', `admin/node_modules has @getforma/core ${versionInText(installed)}; this CLI writes the Forma ${cliMinor}.x rules; ${report.how}`, report.next, {
        untrusted_fields: ['message'],
      });
    }
    assertVersionsMatch(report);
  }
  // On purpose after the core gates: an installed core of another minor is CLI-001 even when this CLI is also older than the lock.
  refuseOlderCli(project, opts.cliVersion, opts.cwd);
  const info = newerStampInfo(root, opts.cliVersion);
  const block = renderBlock(opts.cliVersion);
  // A file over the read cap is never read (BB-032), and nothing can be
  // merged into a file that was not read: CLI-021 (D65b), the code of a file
  // forma cannot edit safely, before the first write. --check mirrors the
  // write door (D67): it refuses the same file with the same words, whether
  // the file is over the cap or not UTF-8 (refuseUnplaceable, in the merge),
  // so the first such file in the order below is the one named, and no
  // over-cap file is called stale. A file that was read is merged by its
  // bytes (BB-050).
  const merged = (rel: string, merge: (existing: Buffer | null) => ByteMerge): Change => {
    const existing = readSafeBytes(root, rel);
    if (existing !== TOO_LARGE) return { rel, merge: merge(existing) };
    throw new CliRefusal('CLI-021', `${rel} is ${TOO_LARGE_DETAIL} (${SAFE_READ_CAP / 1_048_576} MiB), so forma merges nothing into it and wrote nothing`, [
      `Save ${rel} as UTF-8 text under ${SAFE_READ_CAP / 1_048_576} MiB, then re-run`,
    ]);
  };
  const changes: Change[] = [merged('AGENTS.md', (existing) => mergeBlockBytes(existing, block)), merged('CLAUDE.md', mergeImportBytes)];
  const client = opts.client;
  if (client !== undefined && mcpDoor()) {
    for (const { rel, entry } of clientConfigs(client)) changes.push(merged(rel, (existing) => mergeMcpJsonBytes(existing, rel, entry)));
  }
  const steps: string[] = [];
  const next: string[] = [];
  // The client's skill copy is looked at whether or not --skill asks for one (BB-244).
  const dest = client === undefined ? null : SKILL_DIRS[client];
  const staleCopies: AgentsFile[] = [];
  const byHand: string[] = [];
  if (opts.skill && client !== undefined && dest === null) {
    steps.push(`--skill: ${CLIENT_NAMES[client]} has no project skill folder, so no skill was copied.`);
  }
  for (const file of dest === null ? [] : skillFiles(dest)) {
    // Compared as bytes (BB-050) with line ends folded, as the block is (BB-213): a copy is current only
    // when it is the shipped file byte for byte but for CRLF. A copy over the read cap is not the
    // shipped one: it differs (CLI-009 below; BB-032).
    const shipped = Buffer.from(file.text, 'utf8');
    const existing = opts.skill ? readSafeBytes(root, file.rel) : lookAtCopy(root, file.rel, info);
    if (existing === null) {
      if (opts.skill) changes.push({ rel: file.rel, merge: { bytes: shipped, state: 'missing' } });
      continue;
    }
    if (existing !== TOO_LARGE && foldEol(existing).equals(foldEol(shipped))) {
      if (opts.skill) changes.push({ rel: file.rel, merge: { bytes: existing, state: 'current' } });
      continue;
    }
    const step = `Merge ${file.rel} by hand from admin/node_modules/@getforma/cli/skills/${SKILL_NAME}/, or delete ${dest}/ and re-run with --skill`;
    const own = cliVersionsIn(file.text);
    const other = existing === TOO_LARGE ? undefined : cliVersionsIn(existing.toString('utf8')).find((version) => !own.includes(version));
    if (other !== undefined && opts.check) {
      staleCopies.push({ path: file.rel, state: 'stale', detail: `for @getforma/cli ${projectText(other, 60)}, this CLI is ${opts.cliVersion}`, written: false });
      byHand.push(step);
    } else if (opts.skill) {
      throw new CliRefusal('CLI-009', `${file.rel} differs from the ${SKILL_NAME} skill this CLI ships; forma overwrites no skill copy`, [step]);
    } else if (other !== undefined) {
      info.push(`${file.rel} is the skill of @getforma/cli ${projectText(other, 60)}, and this CLI is ${opts.cliVersion}; forma overwrites no skill copy`);
      byHand.push(step);
    } else {
      info.push(`${file.rel} differs from the ${SKILL_NAME} skill this CLI ships; forma left it as it is`);
    }
  }
  const entry = client === undefined || !mcpDoor() ? null : userEntry(client, root);
  if (client !== undefined) steps.unshift(...clientSteps(client, entry));

  const files: AgentsFile[] = changes.map(({ rel, merge }) => ({
    path: rel,
    state: merge.state,
    ...(merge.detail ? { detail: merge.detail } : {}),
    written: false,
  }));
  if (opts.check) {
    if (files.some((f) => f.state !== 'current')) {
      // With --skill it would refuse for a stale copy, and write no file (BB-318).
      const flags = [client ? `--client ${client}` : '', opts.skill && staleCopies.length === 0 ? '--skill' : ''].filter(Boolean).join(' ');
      next.push(againLine(project, opts.cwd ?? root, `agents${flags ? ` ${flags}` : ''}`, opts.cliVersion));
    }
    // After the line above: forma agents changes no skill copy, so it is for the other files only.
    files.push(...staleCopies);
  } else {
    // Staged, then renamed (BB-035): a target that cannot be written (a
    // read-only folder a later file needs) refuses before any file changed.
    // Each file's bytes are written as they are (BB-050).
    const written = new Set(writeAllSafe(root, changes.filter(({ merge }) => merge.state !== 'current').map(({ rel, merge }) => ({ rel, text: merge.bytes }))));
    for (const file of files) file.written = written.has(file.path);
  }
  let cli = false;
  try {
    cli = statSync(absoluteBin(root)).isFile();
  } catch {
    cli = false;
  }
  // BB-196: as the version gate reads it, a CLI in a node_modules above admin/ is installed too.
  cli ||= installedAbove(npmDir, 'cli');
  // The block's commands need the CLI (BB-172). Install a declared package with the app's other dependencies.
  // Of a package.json that does not parse that is not known: npm's own words on it are what helps.
  const declared = declaresPackage(path.join(root, 'admin', 'package.json'), (name) => name === '@getforma/cli');
  // Written for the folder the command ran in (BB-082): plain npm in admin/, --prefix admin at the root.
  const cwd = opts.cwd ?? root;
  const install = () => installLines(project, cwd, addCli(npmDir, opts.cliVersion));
  // Reads the lockfile, so only where it is printed.
  const restore = () => installLines(project, cwd);
  // In a workspace that hoists Forma, npm ci changes nothing: the version gate's own line stands in (BB-196).
  const hoisted = hoistedNext(npmDir);
  let installs: string[];
  if (hoisted !== null) installs = opts.check && client === undefined ? [] : hoisted.map((args) => installerLine(project, cwd, `npm ${args}`));
  else if (opts.check) installs = client === undefined || cli ? [] : declared === null ? restore() : install();
  else installs = declared === false ? install() : cli ? [] : declared && bringsOtherCli(project, opts.cliVersion) ? install() : restore();
  next.push(...installs);
  const link = installs.length > 0 ? linkNote(npmDir) : '';
  if (link !== '') info.push(link);
  // Last: the merge takes the shipped skill from the CLI that a line above may install.
  next.push(...byHand);
  return { block: stampOf(block.split('\n')[0]), files, steps, entry, next, info };
}
