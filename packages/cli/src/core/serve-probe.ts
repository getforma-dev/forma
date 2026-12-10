// The server level of `forma verify full` (plan §5 steps 4-5, step 2.2): start
// the app binary on a free loopback port, wait for FORMA_LISTENING, check the
// address is loopback (else CLI-008), GET each parameterless manifest route,
// then stop the tree.
//
// Environment: FORMA_PORT=0 and FORMA_HOST=127.0.0.1 (only dashboard reads
// FORMA_HOST; minimal and native-router bind 127.0.0.1 always), and
// FORMA_CLI_CHECK=1, which nothing reads at 3.2.0. Layout owners (a manifest
// route whose navigation.outlet is set, native-router's /_layout) are not HTTP
// routes and get no GET. The navigation Accept goes only to routes with a
// navigation entry.

import type { Manifest } from './build-report.js';
import type { ProcessSession, Spawned } from './exec.js';
import { ExecTimeout } from './exec.js';
import type { RawVerifyDiagnostic } from './render.js';

export const NAVIGATION_ACCEPT = 'application/vnd.forma.navigation+json';
export const VERIFY_SERVER_EXITED = 'VERIFY-003';
export const VERIFY_PAGE_STATUS = 'VERIFY-004';
export const VERIFY_NEVER_LISTENED = 'VERIFY-005';
/** How long the binary may take to print FORMA_LISTENING (spike 0.2: 330-620 ms). */
export const LISTEN_TIMEOUT_MS = 30_000;
export const GET_TIMEOUT_MS = 10_000;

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

export interface ProbeRoute {
  route: string;
  navigation: boolean;
}

/** The routes to GET: parameterless, not a layout owner; navigation entries flagged. */
export function probeRoutes(manifest: Manifest): ProbeRoute[] {
  const out: ProbeRoute[] = [];
  for (const [route, r] of Object.entries(manifest.routes)) {
    if (!route.startsWith('/') || /[{}:*]/.test(route)) continue;
    if (r?.navigation && r.navigation.outlet !== null && r.navigation.outlet !== undefined) continue;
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
  stdout: string;
  stderr: string;
  findings: RawVerifyDiagnostic[];
  pages: number;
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
      if (info.error) throw info.error;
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
        message: `the server printed no FORMA_LISTENING line within ${LISTEN_TIMEOUT_MS / 1000} s`,
      });
      return result;
    }
    const m = LISTENING.exec(listenLine ?? '')!;
    result.url = m[1];
    result.loopback = isLoopback(m[2]);
    if (!result.loopback) {
      result.findings.push({ layer: 'serve', code: 'CLI-008', severity: 'error', file: '', line: 0, column: 0, message: `the server listened on ${m[2]}, not on loopback` });
      return result;
    }
    for (const { route, navigation } of manifest ? probeRoutes(manifest) : []) {
      for (const accept of navigation ? [null, NAVIGATION_ACCEPT] : [null]) {
        result.pages++;
        const status = await get(result.url, route, accept, session);
        if (status !== 200) {
          result.findings.push({
            layer: 'serve',
            code: VERIFY_PAGE_STATUS,
            severity: 'error',
            file: '',
            line: 0,
            column: 0,
            route,
            message: `GET ${route}${accept ? ` (Accept: ${accept})` : ''} answered ${status === null ? 'nothing (no response)' : status}`,
          });
        }
      }
    }
    // Let a RENDER line logged for the last request reach the pipe.
    await new Promise((resolve) => setTimeout(resolve, 150));
    return result;
  } finally {
    await session.stop(proc);
    result.stdout = proc.stdout();
    result.stderr = proc.stderr();
  }
}

async function get(base: string, route: string, accept: string | null, session: ProcessSession): Promise<number | null> {
  const ms = Math.min(GET_TIMEOUT_MS, session.remainingMs());
  if (ms <= 0) throw new ExecTimeout(`GET ${route}`);
  try {
    const res = await fetch(new URL(route, base), {
      redirect: 'manual',
      headers: accept ? { accept } : {},
      signal: AbortSignal.timeout(ms),
    });
    await res.arrayBuffer();
    return res.status;
  } catch {
    if (session.remainingMs() <= 0) throw new ExecTimeout(`GET ${route}`);
    return null;
  }
}
