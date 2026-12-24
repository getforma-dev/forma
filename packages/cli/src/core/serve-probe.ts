// The server level of `forma verify full` (plan §5 steps 4-5, step 2.2): start
// the app binary on a free loopback port, wait for FORMA_LISTENING, check the
// address is loopback (else CLI-008), GET each parameterless manifest route,
// then stop the tree.
//
// Environment: FORMA_PORT=0 and FORMA_HOST=127.0.0.1 (only dashboard reads
// FORMA_HOST; minimal and native-router bind 127.0.0.1 always), and
// FORMA_CLI_CHECK=1, which nothing reads at 3.2.0. Layout owners (a manifest
// route whose navigation.outlet is set, native-router's /_layout; or, in a group
// with no outlet, an owner main.rs does not route) are not HTTP routes and get
// no GET. The navigation Accept goes only to routes with a
// navigation entry.
//
// Loopback only: the listen line is parsed as a URL and accepted only when it
// is http:, has no username or password, and its hostname is 127.0.0.1,
// localhost or [::1]; the GETs go to that URL's origin, never to text taken
// from the line ('http://[::1]@example.com/' has the host example.com, and is
// CLI-008 with no request). A listen line on localhost is never resolved
// through the system resolver (the hosts file can point it anywhere): the probe
// connects to 127.0.0.1, then [::1], and GETs the first that accepts. A route is requested only when it is a local path (exactly one
// leading '/', no backslash, no control character), and only when
// the URL it resolves to has the server's own origin. A manifest route such as
// '//example.com/x' or 'http://example.com' gets a VERIFY-004 finding and no
// request.

import { isUtf8 } from 'node:buffer';
import { connect } from 'node:net';
import { logLevel } from './bind-parse.js';
import type { Manifest } from './build-report.js';
import type { ProcessSession, Spawned } from './exec.js';
import { ExecTimeout } from './exec.js';
import { fileInside, rustFile } from './project.js';
import { projectText, quoteExact, stripUnsafe, type RawVerifyDiagnostic, type VerifyLayer } from './render.js';
import { VERIFY_NEVER_LISTENED, VERIFY_PAGE_STATUS, VERIFY_SERVER_EXITED } from './verify-codes.js';

export const NAVIGATION_ACCEPT = 'application/vnd.forma.navigation+json';
export { VERIFY_NEVER_LISTENED, VERIFY_PAGE_STATUS, VERIFY_SERVER_EXITED };
/** How long the binary may take to print FORMA_LISTENING (spike 0.2: 330-620 ms). */
export const LISTEN_TIMEOUT_MS = 30_000;
export const GET_TIMEOUT_MS = 10_000;
/** How long a request that got no answer waits for the server's exit to be seen: a dying process closes its connections first. */
const EXIT_GRACE_MS = 1_000;

const LISTENING = /^FORMA_LISTENING (https?:\/\/(\S+))\s*$/;

/** The serve environment: the caller's, with the port, host and check switch set. */
export function serveEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, FORMA_PORT: '0', FORMA_HOST: '127.0.0.1', FORMA_CLI_CHECK: '1', NO_COLOR: '1' };
}

/** Whether `host:port` (or `[v6]:port`) is a loopback address. */
export function isLoopback(addr: string): boolean {
  const host = addr.startsWith('[') ? addr.slice(1, addr.indexOf(']')) : addr.replace(/:\d+$/, '');
  if (host === 'localhost' || host === '::1') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || /^::ffff:127\./i.test(host);
}

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The origin to probe for the URL a FORMA_LISTENING line printed, or null when
 * it is not plain http on a loopback host (CLI-008): it must parse as a URL,
 * use http:, carry no username or password, and have the hostname 127.0.0.1,
 * localhost or [::1] (as the URL parser normalizes it).
 */
export function listenOrigin(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' || url.username !== '' || url.password !== '') return null;
  return LOOPBACK_HOSTNAMES.has(url.hostname) ? url.origin : null;
}

/** Whether a TCP connect to host:port succeeds within `ms`. */
export function canConnect(host: string, port: number, ms = 2_000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(ms, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * The base the GETs go to for a loopback listen origin. 127.0.0.1 and [::1]
 * are used as they are. localhost is never resolved: 127.0.0.1 is tried first,
 * then [::1], each with a TCP connect; when neither accepts, 127.0.0.1 (its
 * GETs then answer nothing, which is a finding).
 */
export async function loopbackBase(origin: string, tryConnect: (host: string, port: number) => Promise<boolean> = canConnect): Promise<string> {
  const url = new URL(origin);
  if (url.hostname !== 'localhost') return origin;
  const port = Number(url.port || 80);
  const v4 = new URL(origin);
  v4.hostname = '127.0.0.1';
  if (await tryConnect('127.0.0.1', port)) return v4.origin;
  if (await tryConnect('::1', port)) {
    const v6 = new URL(origin);
    v6.hostname = '[::1]';
    return v6.origin;
  }
  return v4.origin;
}

export interface ProbeRoute {
  route: string;
  navigation: boolean;
}

/**
 * Whether a manifest route is a path on the server itself: one leading '/', not
 * two ('//host' is a network-path reference), no backslash (URL parsers read
 * '/\\host' as '//host'), no control character (the parser drops tabs and
 * newlines, so '/\t/host' would become '//host'). A space is none of these:
 * the parser encodes it, as a browser does (BB-168), but for one at the end,
 * which it drops.
 */
export function isLocalRoute(route: string): boolean {
  return /^\/(?![/\\])/.test(route) && !/[\\\u0000-\u001f\u007f]| $/.test(route);
}

/** A route that would leave the server if it were requested, or be another: a scheme, '//', a backslash or control character after the '/', or a space at the end. */
function unsafeRoute(route: string): boolean {
  return !isLocalRoute(route) && (route.startsWith('/') || route.startsWith('\\') || /^[a-z][a-z0-9+.-]*:/i.test(route));
}

/** The URL of a route on the server at `base`, or null when it would leave that origin. */
export function probeUrl(base: string, route: string): URL | null {
  if (!isLocalRoute(route)) return null;
  let url: URL;
  try {
    url = new URL(route, base);
  } catch {
    return null;
  }
  return url.origin === new URL(base).origin ? url : null;
}

/** A route with a parameter: no one address to request. */
const PARAMETER = /[{}:*]/;

/** A layout owner, native-router's /_layout: no address of the app. */
const layoutOwner = (r: Manifest['routes'][string] | undefined): boolean => r?.navigation != null && r.navigation.outlet != null;

/** The routes verify does not request, because they have a parameter (BB-124). */
export function parameterRoutes(manifest: Manifest): string[] {
  return Object.entries(manifest.routes).flatMap(([route, r]) => (isLocalRoute(route) && PARAMETER.test(route) && !layoutOwner(r) ? [route] : []));
}

/**
 * The routes to GET: local, parameterless, not a layout owner; navigation
 * entries flagged. `registered` is whether main.rs routes a path ('unknown'
 * where the Rust sources were not read whole): a navigation owner it does not
 * route, in a group where no owner has an outlet, is the layout that lost its
 * outlet, and no page (BB-182).
 */
export function probeRoutes(manifest: Manifest, registered?: (route: string) => boolean | 'unknown'): ProbeRoute[] {
  const out: ProbeRoute[] = [];
  const withOutlet = new Set(Object.values(manifest.routes).flatMap((r) => (layoutOwner(r) ? [r?.navigation?.group] : [])));
  for (const [route, r] of Object.entries(manifest.routes)) {
    if (!isLocalRoute(route) || PARAMETER.test(route) || layoutOwner(r)) continue;
    if (r?.navigation && !withOutlet.has(r.navigation.group) && registered?.(route) === false) continue;
    out.push({ route, navigation: !!r?.navigation });
  }
  return out;
}

export interface ServeResult {
  /** The URL the server printed, when it listened. */
  url: string | null;
  loopback: boolean;
  /** The process exited before it listened. */
  exitedEarly: boolean;
  exitCode: number | null;
  /** Why the process could not be started at all (ENOEXEC); `exitedEarly` then (BB-092). */
  startError?: string;
  /** The process exited after it listened and before verify stopped it: its code or signal, and the route verify was requesting (BB-090). */
  died?: { with: string; route: string | null };
  stdout: string;
  stderr: string;
  findings: RawVerifyDiagnostic[];
  pages: number;
  /** The pages that sent the visitor elsewhere (BB-123). */
  elsewhere?: Elsewhere[];
}

/** A page that did not answer 200 because the app chose so (BB-123): the status, and where a redirect leads. */
export interface Elsewhere {
  route: string;
  status: number;
  to: string | null;
  /** The redirect leads to the page itself, with the cookie that the answer sets (BB-254). */
  withCookie: boolean;
}

/**
 * Starts the binary and probes it. Findings here are the HTTP ones (non-200,
 * CLI-008, no listen); the caller parses the output for BIND, LOAD and RENDER.
 * The server is stopped before this returns.
 */
export async function serveAndProbe(
  session: ProcessSession,
  executable: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  manifest: Manifest | null,
  registered?: (route: string) => boolean | 'unknown',
): Promise<ServeResult> {
  let listenLine: string | null = null;
  let onListen: (() => void) | null = null;
  const proc: Spawned = session.spawn(executable, [], {
    cwd,
    env: serveEnv(env),
    onStdoutLine: (line) => {
      if (listenLine === null && LISTENING.test(line)) {
        listenLine = line;
        onListen?.();
      }
    },
  });
  const result: ServeResult = { url: null, loopback: false, exitedEarly: false, exitCode: null, stdout: '', stderr: '', findings: [], pages: 0 };
  const listened = new Promise<'listening'>((resolve) => {
    onListen = () => resolve('listening');
    if (listenLine !== null) resolve('listening');
  });
  let timer: NodeJS.Timeout | undefined;
  const slow = new Promise<'slow'>((resolve) => {
    timer = setTimeout(() => resolve('slow'), Math.min(LISTEN_TIMEOUT_MS, session.remainingMs()));
  });
  const first = await Promise.race([listened, proc.exited.then(() => 'exited' as const), slow]);
  clearTimeout(timer);
  try {
    if (first === 'exited') {
      const info = await proc.exited;
      result.exitedEarly = true;
      result.exitCode = info.code;
      if (info.error) result.startError = info.error.code ?? info.error.message;
      return result;
    }
    if (first === 'slow') {
      if (session.remainingMs() <= 0) throw new ExecTimeout('the app server');
      result.findings.push({
        layer: 'serve',
        code: VERIFY_NEVER_LISTENED,
        severity: 'error',
        file: '',
        line: 0,
        column: 0,
        // The line in another form is named, and its address is not taken from it (BB-160).
        message: /FORMA_LISTENING/.test(`${proc.stdout()}\n${proc.stderr()}`)
          ? 'the server printed FORMA_LISTENING, but not alone on a line of stdout (FORMA_LISTENING http://<address>): print it with println!, not through a logger'
          : `the server printed no FORMA_LISTENING line within ${LISTEN_TIMEOUT_MS / 1000} s`,
      });
      return result;
    }
    const m = LISTENING.exec(listenLine ?? '')!;
    result.url = m[1];
    const origin = listenOrigin(m[1]);
    result.loopback = origin !== null;
    if (origin === null) {
      result.findings.push({
        layer: 'serve',
        code: 'CLI-008',
        severity: 'error',
        file: '',
        line: 0,
        column: 0,
        message: `the server listened on ${projectText(m[2])}, which is not plain http on 127.0.0.1, localhost or [::1]`,
      });
      return result;
    }
    const probed = await probePages(await loopbackBase(origin), manifest, session, () => proc.ended() !== null, { root: cwd, printed: () => [proc.stderr(), proc.stdout()], registered });
    result.pages = probed.pages;
    result.elsewhere = probed.elsewhere;
    // Let a RENDER line logged for the last request reach the pipe.
    await sleep(150);
    const end = proc.ended();
    if (end) result.died = { with: String(end.code ?? end.signal), route: probed.last };
    // What a dead server did not answer is no fault of the page.
    result.findings.push(...probed.findings.filter((d) => !end || d.route !== probed.last));
    return result;
  } finally {
    await session.stop(proc);
    result.stdout = proc.stdout();
    result.stderr = proc.stderr();
  }
}

/**
 * One GET per probe route of the manifest on the server at `base` (a loopback
 * URL the server printed). A route that would leave that origin is a finding,
 * never a request, and so is a status other than 200, but for the answers a
 * page gives a visitor who is not signed in or has no cookie yet
 * (`elsewhere`). The requests stop when the server `exited`; `last` is the
 * route they came to. A page that got no answer is given the panic that
 * `app`'s server printed while it was requested, and no other (BB-131).
 */
export async function probePages(
  base: string,
  manifest: Manifest | null,
  session: Pick<ProcessSession, 'remainingMs'>,
  exited: () => boolean = () => false,
  app: { root: string; printed: () => string[]; registered?: (route: string) => boolean | 'unknown' } = { root: '', printed: () => [] },
): Promise<{ findings: RawVerifyDiagnostic[]; pages: number; last: string | null; elsewhere: Elsewhere[] }> {
  const findings: RawVerifyDiagnostic[] = [];
  const elsewhere: Elsewhere[] = [];
  let pages = 0;
  let last: string | null = null;
  const finding = (route: string, message: string): RawVerifyDiagnostic => ({
    layer: 'serve',
    code: VERIFY_PAGE_STATUS,
    severity: 'error',
    file: '',
    line: 0,
    column: 0,
    route,
    message,
  });
  for (const route of Object.keys(manifest?.routes ?? {})) {
    if (!unsafeRoute(route)) continue;
    const why = route.endsWith(' ') ? `${quoteExact(route)} ends in a space, which a URL drops` : `${projectText(route)} is not a path on the server (one leading /, no //, scheme or backslash)`;
    findings.push(finding(route, `route ${why}; verify sent it no request`));
  }
  for (const { route, navigation } of manifest ? probeRoutes(manifest, app.registered) : []) {
    const url = probeUrl(base, route);
    if (!url) {
      findings.push(finding(route, `route ${projectText(route)} resolves outside the server's origin; verify sent it no request`));
      continue;
    }
    last = route;
    for (const accept of navigation ? [null, NAVIGATION_ACCEPT] : [null]) {
      if (exited()) return { findings, pages, last, elsewhere };
      pages++;
      const before = app.printed().map((text) => text.length);
      const { status, refused, slow, to = null, cookie = false } = await get(url, route, accept, session);
      if (refused !== undefined) {
        // A sandbox refused the connection (BB-094): that says nothing about any page.
        return { findings: [localRefusalFinding('serve', refused)], pages, last, elsewhere };
      }
      for (const until = Date.now() + EXIT_GRACE_MS; status === null && !exited() && Date.now() < until; ) await sleep(25);
      if (status === null && exited()) return { findings, pages, last, elsewhere };
      const withCookie = cookie && to !== null && toItself(to, url);
      if (status !== null && (withCookie || sentElsewhere(status, to, url))) {
        if (!elsewhere.some((e) => e.route === route)) elsewhere.push({ route, status, to, withCookie });
      } else if (status !== 200) {
        const panic = status !== null ? undefined : app.printed().map((text, i) => lastPanic(readLines(text.slice(before[i])))).find((p) => p !== undefined);
        const said = `GET ${projectText(route)}${accept ? ` (Accept: ${accept})` : ''} ${status !== null ? `answered ${status}` : slow ? `gave no answer within ${GET_TIMEOUT_MS / 1000} s` : 'answered nothing (no response)'}`;
        findings.push({ ...finding(route, panic ? `${said}: ${panic}` : said), ...(panic && panicPlace(panic, app.root)) });
      }
    }
  }
  return { findings, pages, last, elsewhere };
}

/** Whether the page at `url`, on this machine, sent the visitor elsewhere (BB-123): a redirect to another address, a 401 or a 403. */
function sentElsewhere(status: number, to: string | null, url: URL): boolean {
  if (status === 401 || status === 403) return true;
  return to !== null && URL.canParse(to, url.href) && !toItself(to, url);
}

/** Whether a redirect to `to` leads to the page at `url`, on this machine, itself. */
function toItself(to: string, url: URL): boolean {
  if (!URL.canParse(to, url.href)) return false;
  const there = new URL(to, url);
  there.hash = '';
  if (LOOPBACK_HOSTNAMES.has(there.hostname)) there.hostname = url.hostname;
  return there.href === url.href;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The CLI-010 of a sandbox that refuses the network, with the refusal Node gave (`listen EPERM`): its fix is not cargo fetch's. */
export const localRefusalFinding = (layer: VerifyLayer, refusal: string): RawVerifyDiagnostic => ({
  layer,
  code: 'CLI-010',
  severity: 'error',
  file: '',
  line: 0,
  column: 0,
  message: `this sandbox refuses local connections (${refusal})`,
  fix: 'Run forma verify outside the sandbox (with approval), or let it listen and connect on this machine (127.0.0.1); nothing in the app needs a change.',
});

/** What one GET was answered. */
interface Answer {
  /** Null when it got no answer: the connection closed, or verify gave up on it (`slow`, BB-132). */
  status: number | null;
  slow?: boolean;
  /** Where a redirect leads, as the server wrote it. */
  to?: string | null;
  /** Whether the answer sets a cookie: a client that keeps it makes another request next. */
  cookie?: boolean;
  /** The refusal (`connect EPERM`) of a sandbox that lets no connection out. */
  refused?: string;
}

/** The address of a redirect as a browser reads it (BB-247): fetch gives each byte of a header as one character, and the bytes are UTF-8 where they are valid UTF-8, else Latin-1. */
function locationOf(headers: Headers): string | null {
  const given = headers.get('location');
  const bytes = Buffer.from(given ?? '', 'latin1');
  return given !== null && isUtf8(bytes) ? bytes.toString('utf8') : given;
}

async function get(url: URL, route: string, accept: string | null, session: Pick<ProcessSession, 'remainingMs'>): Promise<Answer> {
  const ms = Math.min(GET_TIMEOUT_MS, session.remainingMs());
  if (ms <= 0) throw new ExecTimeout(`GET ${projectText(route)}`);
  const bound = AbortSignal.timeout(ms);
  const restore = loopbackDirect();
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      headers: accept ? { accept } : {},
      signal: bound,
    });
    await res.arrayBuffer();
    return { status: res.status, to: res.status >= 300 && res.status < 400 ? locationOf(res.headers) : null, cookie: res.headers.has('set-cookie') };
  } catch (err) {
    // A bound under the GET's own is what was left of the run's.
    if (session.remainingMs() <= 0 || (bound.aborted && ms < GET_TIMEOUT_MS)) throw new ExecTimeout(`GET ${projectText(route)}`);
    const errno = ((err as Error).cause as NodeJS.ErrnoException | undefined)?.code;
    return errno === 'EPERM' || errno === 'EACCES' ? { status: null, refused: `connect ${errno}` } : { status: null, slow: bound.aborted };
  } finally {
    restore();
  }
}

/**
 * Keeps this process's requests to the loopback address out of the proxy that
 * NODE_USE_ENV_PROXY turns on (BB-097), until the function it returns is
 * called: Node reads NO_PROXY, its lower-case name first, at each request. A
 * global dispatcher that a preload of the caller's sets, and that does not
 * read NO_PROXY, still carries them: they are made with the global fetch.
 */
function loopbackDirect(): () => void {
  const { no_proxy: before, NO_PROXY: upper } = process.env;
  process.env.no_proxy = [before ?? upper, '127.0.0.1', '[::1]'].filter(Boolean).join(',');
  return () => {
    if (before === undefined) delete process.env.no_proxy;
    else process.env.no_proxy = before;
  };
}

const PANIC = /\bpanicked at (.*)$/;
/** What ends a panic's text: a blank line, Rust's own `note:`, or the backtrace; after its first line also an Error line or a log line. */
const PANIC_END = /^(?:$|note:|stack backtrace:)/;
const ERROR_START = /^[Ee]rror\b/;
/** The place in lastPanic's text. */
const PANIC_PLACE = /^panicked at (.+?):(\d+):(\d+):(?: |$)/;

/** The lines of what a server printed. */
const readLines = (text: string): string[] => text.split(/\r?\n/).map(stripUnsafe);
/** A line that says nothing: blank, or brackets and commas only (how a pretty Debug form ends, BB-145). */
const SAYS_NOTHING = /^[[\](){}, ]*$/;

/** The last line that passes `test`, or undefined. */
function last(lines: readonly string[], test: (line: string) => boolean): string | undefined {
  return [...lines].reverse().find(test);
}

/** The last panic in these lines, as `panicked at <place>: <text>`, or undefined. */
function lastPanic(lines: readonly string[]): string | undefined {
  const at = lines.reduce((found, l, i) => (PANIC.test(l) ? i : found), -1);
  if (at < 0) return undefined;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l, i) => PANIC_END.test(l) || (i > 0 && (ERROR_START.test(l) || logLevel(l) !== null)));
  const text = end < 0 ? rest : rest.slice(0, end);
  return [`panicked at ${PANIC.exec(lines[at])?.[1]}`, ...text].join(' ');
}

/** Where a panic (lastPanic's text) happened, when that is a file of the app at `root` (BB-131). */
function panicPlace(panic: string, root: string): Pick<RawVerifyDiagnostic, 'file' | 'line' | 'column'> | null {
  const at = PANIC_PLACE.exec(panic);
  const file = at && fileInside(root, [root], rustFile(root, at[1]));
  return file ? { file, line: Number(at[2]), column: Number(at[3]) } : null;
}

/** What stopped the server, where one stream names it (BB-093), the surest first. */
function namedCause(lines: readonly string[]): string | undefined {
  return (
    lastPanic(lines) ??
    last(lines, (l) => ERROR_START.test(l)) ??
    last(lines, (l) => logLevel(l) === 'ERROR') ??
    last(lines, (l) => !SAYS_NOTHING.test(l) && logLevel(l) === null)
  );
}

/**
 * What VERIFY-003 gives as the cause of a server that exited (BB-093), from
 * its stderr, then its stdout: the last panic with its text, else the last
 * line that starts with Error, else the last ERROR log line, else the last
 * line that is no log line; and when both hold log lines only, the last of
 * them. Never a line that says nothing (SAYS_NOTHING). Null when the server
 * printed nothing but its listen line.
 */
export function exitCause(stderr: string, stdout: string): string | null {
  const read = (text: string) => readLines(text).filter((l) => !LISTENING.test(l));
  const err = read(stderr);
  const out = read(stdout);
  return namedCause(err) ?? namedCause(out) ?? last([...out, ...err], (l) => !SAYS_NOTHING.test(l)) ?? null;
}
