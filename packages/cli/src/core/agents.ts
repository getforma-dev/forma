// The agent files of an app (plan §6, §7, Appendix A; steps 3.2, 3.3): the
// managed block in AGENTS.md, the @AGENTS.md import in CLAUDE.md, and the
// project configs of a named client. Shared by `forma agents` and
// `forma new --agents`.
//
// Rules (plan §7, §10 A2, D39, D53):
// - Only the region between the BEGIN and END markers of AGENTS.md is ever
//   replaced; every byte outside it stays. CLAUDE.md gains one @AGENTS.md line
//   when it has none, and nothing else.
// - Only named clients get files. claude: .mcp.json at the root and in admin/
//   (D39), merging only the forma-stack key; a differing forma-stack entry is
//   CLI-009 and nothing is written. codex and claude-desktop keep their configs
//   at user level, so forma prints their entry (with the absolute bin path that
//   fixes the root, D53) and writes nothing for them.
// - No approval, trust or autostart setting is ever written.
// - While the MCP door is off (MCP_DOOR in core/release.ts, D56), no client
//   gets an MCP file or entry: claude gets the block, the import and the skill;
//   every client is told that MCP arrives in 3.2.2.
// - Every target is checked before the first write (CLI-017, CLI-009, CLI-004),
//   and every changing file is staged as a temp file beside its target before
//   the first rename (CLI-019: safe-write.ts writeAllSafe, BB-035), so a
//   refusal leaves every file as it was.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal } from './codes.js';
import { mcpDoor } from './release.js';
import { cap, quote, stripUnsafe } from './render.js';
import { readSafe, SAFE_READ_CAP, TOO_LARGE, writeAllSafe } from './safe-write.js';
import { majorMinor, nextLinesFor, ownPackageDir, STRICT_SEMVER } from './versions.js';
import { parseJson } from './json.js';
import { readJsonFile } from './project.js';

export const CLIENTS = ['claude', 'codex', 'claude-desktop'] as const;
export type Client = (typeof CLIENTS)[number];

export const SERVER_KEY = 'forma-stack';
export const BLOCK_END = '<!-- END:forma-agent-rules -->';
const BEGIN_PREFIX = '<!-- BEGIN:forma-agent-rules ';
const IMPORT_LINE = '@AGENTS.md';
/** The CLI's bin below the app root (D37). */
const BIN_SEGMENTS = ['admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'] as const;
/** The bundled skill and where `--skill` copies it, per client (plan §7). */
const SKILL_NAME = 'forma-stack';
const SKILL_DIRS: Readonly<Record<Client, string | null>> = Object.freeze({
  claude: `.claude/skills/${SKILL_NAME}`,
  codex: null,
  'claude-desktop': null,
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
  /** The entry to paste. */
  text: string;
}

export interface AgentsOutcome {
  /** The stamp of the block this CLI writes: `3.2.0 cli=3.2.1`. */
  block: string;
  files: AgentsFile[];
  steps: string[];
  entry: ClientEntry | null;
  next: string[];
}

export interface AgentsOptions {
  client?: Client;
  skill?: boolean;
  /** Report only; write nothing. */
  check?: boolean;
  cliVersion: string;
}

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

/** The 3.2.1 block from templates/agents-block.md, stamped with `cliVersion`, LF, no final newline. */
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
  return quote(cap(stripUnsafe(stamp), 60));
}

/** `3.2.0 cli=3.2.1` from a BEGIN line. */
function stampOf(beginLine: string): string {
  return beginLine.trim().slice(BEGIN_PREFIX.length).replace(/\s*-->$/, '');
}

interface Line {
  start: number;
  /** End of the content, before any \r\n or \n. */
  end: number;
  text: string;
}

function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf('\n', start);
    const stop = nl === -1 ? text.length : nl;
    const end = stop > start && text[stop - 1] === '\r' ? stop - 1 : stop;
    out.push({ start, end, text: text.slice(start, end) });
    if (nl === -1) break;
    start = nl + 1;
  }
  return out;
}

function eolOf(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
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
 * other marker count refuses with CLI-004. Bytes outside the region never change.
 */
export function mergeBlock(existing: string | null, block: string): Merge {
  if (existing === null) return { text: `${block}\n`, state: 'missing' };
  const eol = eolOf(existing);
  const withEol = block.replace(/\n/g, eol);
  const lines = linesOf(existing);
  const begins = lines.filter((l) => l.text.trim().startsWith(BEGIN_PREFIX.trim()));
  const ends = lines.filter((l) => l.text.trim() === BLOCK_END);
  if (begins.length === 0 && ends.length === 0) {
    const sep = existing === '' ? '' : existing.endsWith('\n') ? eol : `${eol}${eol}`;
    return { text: `${existing}${sep}${withEol}${eol}`, state: 'missing' };
  }
  if (begins.length !== 1 || ends.length !== 1 || ends[0].start < begins[0].start) {
    throw new CliRefusal(
      'CLI-004',
      `AGENTS.md holds ${begins.length} BEGIN and ${ends.length} END forma-agent-rules markers; forma replaces only one BEGIN...END pair`,
      ['Keep one BEGIN:forma-agent-rules ... END:forma-agent-rules pair in AGENTS.md (or remove both), then re-run'],
    );
  }
  const from = begins[0].start;
  const to = ends[0].end;
  const region = existing.slice(from, to).replace(/\r\n/g, '\n');
  if (region === block) return { text: existing, state: 'current' };
  const oldStamp = stampOf(begins[0].text);
  const newStamp = stampOf(block.split('\n')[0]);
  const detail = oldStamp !== newStamp ? `stamped ${shownStamp(oldStamp)}, this CLI writes ${newStamp}` : 'text differs';
  return { text: `${existing.slice(0, from)}${withEol}${existing.slice(to)}`, state: 'stale', detail };
}

/** CLAUDE.md with one `@AGENTS.md` line: added at the end when no line is exactly that. */
export function mergeImport(existing: string | null): Merge {
  if (existing === null) return { text: `${IMPORT_LINE}\n`, state: 'missing' };
  if (linesOf(existing).some((l) => l.text.trim() === IMPORT_LINE)) return { text: existing, state: 'current' };
  const eol = eolOf(existing);
  const sep = existing === '' || existing.endsWith('\n') ? '' : eol;
  return { text: `${existing}${sep}${IMPORT_LINE}${eol}`, state: 'missing' };
}

// ---------------------------------------------------------------------------
// Client configs
// ---------------------------------------------------------------------------

export interface McpEntry {
  command: string;
  args: string[];
}

/** The claude entries (D39): the root launches through admin/, admin/ launches directly. */
export function claudeEntries(): Array<{ rel: string; entry: McpEntry }> {
  return [
    { rel: '.mcp.json', entry: { command: 'node', args: [BIN_SEGMENTS.join('/'), 'mcp'] } },
    { rel: 'admin/.mcp.json', entry: { command: 'node', args: [BIN_SEGMENTS.slice(1).join('/'), 'mcp'] } },
  ];
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Whether an existing forma-stack entry is ours: the same command and args;
 * other keys only `type: "stdio"` or an empty `env` (what `claude mcp add`
 * writes for the same launch).
 */
function sameEntry(existing: unknown, ours: McpEntry): boolean {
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
    args.length === ours.args.length &&
    args.every((a, i) => a === ours.args[i])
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
 * A project MCP config with our forma-stack entry: added under mcpServers,
 * keeping every other key and server; CLI-009 when the file is not a JSON
 * object or already holds a different forma-stack entry.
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
    if (sameEntry(servers[SERVER_KEY], entry)) return { text: existing, state: 'current' };
    throw mergeConflict(rel, `already has a different ${SERVER_KEY} entry`, entry);
  }
  parsed.mcpServers = { ...(servers ?? {}), [SERVER_KEY]: entry };
  const eol = eolOf(existing);
  const text = JSON.stringify(parsed, null, indentOf(existing)).replace(/\n/g, eol);
  return { text: `${text}${eol}`, state: 'missing' };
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
      text: [`[mcp_servers.${SERVER_KEY}]`, 'command = "node"', `args = [${JSON.stringify(bin)}, "mcp"]`].join('\n'),
    };
  }
  if (client === 'claude-desktop') {
    const file =
      process.platform === 'win32'
        ? '%APPDATA%\\Claude\\claude_desktop_config.json'
        : process.platform === 'darwin'
          ? '~/Library/Application Support/Claude/claude_desktop_config.json'
          : '~/.config/Claude/claude_desktop_config.json';
    return { client, file, text: `"${SERVER_KEY}": ${JSON.stringify({ command: 'node', args: [bin, 'mcp'] })}` };
  }
  return null;
}

/** The release whose MCP door turns on (D56). */
export const MCP_RELEASE = '3.2.2';

function clientSteps(client: Client, entry: ClientEntry | null): string[] {
  if (!mcpDoor()) {
    const name = client === 'claude' ? 'Claude Code' : client === 'codex' ? 'Codex' : 'Claude Desktop';
    const how =
      client === 'claude'
        ? 'CLAUDE.md imports AGENTS.md, so a new session started in the app root loads the Forma rules'
        : client === 'codex'
          ? 'Codex reads AGENTS.md, so a new session started in the app root loads the Forma rules'
          : 'Claude Desktop reads no project file, so point it at AGENTS.md yourself';
    return [`${name}: ${how}. The forma-stack MCP server arrives in ${MCP_RELEASE}; until then use the forma CLI.`];
  }
  if (client === 'claude') {
    return [
      `Claude Code: start a new session in the app root (restart an open one); when it asks to approve the project MCP server ${SERVER_KEY} from .mcp.json, approve it. forma writes no approval, trust or autostart setting.`,
    ];
  }
  const name = client === 'codex' ? 'Codex' : 'Claude Desktop';
  const where = client === 'codex' ? 'to' : 'under "mcpServers" in';
  const after = client === 'codex' ? 'then start a new Codex session in the app root' : 'then quit and reopen Claude Desktop and approve the server';
  return [
    `${name} (opt-in): its MCP config is user-level, so forma writes none. To serve this app's tools, add the entry below ${where} ${entry?.file ?? 'its config'}, ${after}.`,
  ];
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

// ---------------------------------------------------------------------------
// Version gate
// ---------------------------------------------------------------------------

/**
 * The Forma minor of the @getforma/core installed in admin/node_modules, or
 * null when none is installed (BB-018: the installed version decides, as
 * plan §4 versions.ts does for every command).
 */
function installedMinor(root: string): string | null {
  const read = readJsonFile(path.join(root, 'admin', 'node_modules', '@getforma', 'core', 'package.json'));
  const pkg = read.ok ? read.value : null;
  return isPlainObject(pkg) && typeof pkg.version === 'string' ? (majorMinor(pkg.version) ?? pkg.version) : null;
}

/** The Forma minor that admin/package.json declares for @getforma/core, or null (the gate before npm ci). */
function declaredMinor(root: string): string | null {
  const read = readJsonFile(path.join(root, 'admin', 'package.json'));
  const pkg = read.ok ? read.value : null;
  if (!isPlainObject(pkg)) return null;
  for (const field of ['dependencies', 'devDependencies']) {
    const deps = pkg[field];
    const spec = isPlainObject(deps) ? deps['@getforma/core'] : undefined;
    if (typeof spec === 'string') return majorMinor(spec.trim().replace(/^[=^~v]+/, ''));
  }
  return null;
}

// ---------------------------------------------------------------------------
// Plan and apply
// ---------------------------------------------------------------------------

interface Change {
  rel: string;
  merge: Merge;
}

/** Why --check calls a file over the read cap stale. */
export const TOO_LARGE_DETAIL = 'larger than forma reads';

/**
 * Plans every file for `root` (a real Forma Stack root) and, unless `check`,
 * writes the ones that change. Every refusal happens before the first file
 * changes: the checks first, then every new text staged beside its target,
 * and only then the renames.
 */
export function syncAgents(root: string, opts: AgentsOptions): AgentsOutcome {
  const cliMinor = majorMinor(opts.cliVersion);
  const installed = installedMinor(root);
  const appMinor = installed ?? declaredMinor(root);
  if (appMinor !== null && appMinor !== cliMinor) {
    const where = installed !== null ? `admin/node_modules has @getforma/core ${appMinor}` : `admin/package.json pins @getforma/core ${appMinor}.x`;
    throw new CliRefusal(
      'CLI-001',
      `${where}; this CLI writes the Forma ${cliMinor}.x rules; run the next line in admin/`,
      nextLinesFor(majorMinor(`${appMinor}.0`) ?? null),
    );
  }
  const block = renderBlock(opts.cliVersion);
  // A file over the read cap is never read (BB-032). --check answers it as
  // stale; the write door refuses before the first write, since nothing can
  // be merged into a file that was not read.
  const merged = (rel: string, merge: (existing: string | null) => Merge): Change => {
    const existing = readSafe(root, rel);
    if (existing !== TOO_LARGE) return { rel, merge: merge(existing) };
    if (opts.check) return { rel, merge: { text: '', state: 'stale', detail: TOO_LARGE_DETAIL } };
    throw new CliRefusal('CLI-004', `${rel} is ${TOO_LARGE_DETAIL} (${SAFE_READ_CAP / 1_048_576} MiB), so forma merges nothing into it and wrote nothing`, [
      `Shorten ${rel} (or move it aside), then re-run`,
    ]);
  };
  const changes: Change[] = [merged('AGENTS.md', (existing) => mergeBlock(existing, block)), merged('CLAUDE.md', mergeImport)];
  const client = opts.client;
  if (client === 'claude' && mcpDoor()) {
    for (const { rel, entry } of claudeEntries()) changes.push(merged(rel, (existing) => mergeMcpJson(existing, rel, entry)));
  }
  const steps: string[] = [];
  const next: string[] = [];
  if (opts.skill && client !== undefined) {
    const dest = SKILL_DIRS[client];
    if (dest === null) {
      steps.push(`--skill: ${client} has no project skill folder, so no skill was copied.`);
    } else {
      for (const file of skillFiles(dest)) {
        // A copy over the read cap is not the shipped one: it differs (CLI-009 below).
        const existing = readSafe(root, file.rel);
        if (existing === null) changes.push({ rel: file.rel, merge: { text: file.text, state: 'missing' } });
        else if (existing === file.text) changes.push({ rel: file.rel, merge: { text: existing, state: 'current' } });
        else {
          throw new CliRefusal(
            'CLI-009',
            `${file.rel} differs from the ${SKILL_NAME} skill this CLI ships; forma overwrites no skill copy`,
            [`Merge ${file.rel} by hand from admin/node_modules/@getforma/cli/skills/${SKILL_NAME}/, or delete ${dest}/ and re-run with --skill`],
          );
        }
      }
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
      const flags = [client ? `--client ${client}` : '', opts.skill ? '--skill' : ''].filter(Boolean).join(' ');
      next.push(`npx --offline --no-install @getforma/cli agents${flags ? ` ${flags}` : ''}`);
    }
  } else {
    // Staged, then renamed (BB-035): a target that cannot be written (a
    // read-only folder a later file needs) refuses before any file changed.
    const written = new Set(writeAllSafe(root, changes.filter(({ merge }) => merge.state !== 'current').map(({ rel, merge }) => ({ rel, text: merge.text }))));
    for (const file of files) file.written = written.has(file.path);
  }
  if (client !== undefined) {
    let installed = false;
    try {
      installed = statSync(absoluteBin(root)).isFile();
    } catch {
      installed = false;
    }
    if (!installed) next.push(`cd admin && npm i -D -E @getforma/cli@${opts.cliVersion}`);
  }
  return { block: stampOf(block.split('\n')[0]), files, steps, entry, next };
}
