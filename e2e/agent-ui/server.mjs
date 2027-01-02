// Builds and starts an example server of one of the two crates on a free port, and stops the process it started.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// Only against a server that hangs. A busy machine needed more than ten seconds to start a new binary.
const START_LIMIT_MS = 60_000;

/** Every way a run can go, and a guarded conversation. */
const RUNS = { crate: 'forma-ag-ui', features: 'axum', example: 'run_server' };
/** A shopping list that the server draws in the page, and a plan that its recorded model draws. */
export const SURFACES = { crate: 'forma-a2ui', features: 'agui,agent', example: 'surface_server' };

/**
 * A page whose first response shows the list: a whole application, which embeds the page that `served-page/build.mjs`
 * built. It is a member of the workspace of the e2e lanes, so `manifest` names it.
 */
export const SERVED = { manifest: 'e2e/agent-ui/served-page/server/Cargo.toml', example: 'forma-e2e-served-page' };

/** The path of the built example, which Cargo names itself: the target folder may be anywhere. */
async function build({ crate, features, example, manifest }) {
  const which = manifest ? ['--manifest-path', manifest] : ['-p', crate, '--features', features, '--example', example];
  // Not `execFileSync`. Another test file may hold Cargo's lock for a minute, and a server that a test of this file has
  // just started would not be heard in all that time.
  const cargo = spawn('cargo', ['build', '--locked', ...which, '--message-format', 'json-render-diagnostics'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = once(cargo, 'close');
  let messages = '';
  for await (const text of cargo.stdout.setEncoding('utf8')) messages += text;
  const [code] = await ended;
  const built = messages.split('\n').filter(Boolean).map(line => JSON.parse(line)).find(({ target, executable }) => target?.name === example && executable);
  if (code !== 0 || !built) throw new Error(`cargo built no ${example}`);
  return built.executable;
}
/** One build for each example and test file. */
const builds = new Map();
const built = which => {
  if (!builds.has(which.example)) builds.set(which.example, build(which));
  return builds.get(which.example);
};

/**
 * `stepped`: the recorded model of the example writes its next piece when `step()` is called, so a test is its clock.
 * `restless`, for the served page: each `step()` makes the next save find a thread that somebody else has changed.
 * `beside`, for the served page: its screen has a second surface beside the list.
 * @returns {Promise<{ origin: string, stop(): Promise<void>, step(count?: number): void }>}
 */
export async function startServer(which = RUNS, { stepped = false, restless = false, beside = false } = {}) {
  const env = { ...process.env, PORT: '0', ...(stepped && { STEP: '1' }), ...(restless && { CHANGES: '1' }), ...(beside && { BESIDE: '1' }) };
  const child = spawn(await built(which), { env, stdio: [stepped || restless ? 'pipe' : 'ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit').catch(() => undefined);
  const stop = async () => {
    child.kill();
    await exited;
  };
  const step = (count = 1) => { child.stdin.write('\n'.repeat(count)); };
  const listening = (async () => {
    let output = '';
    for await (const text of child.stdout.setEncoding('utf8')) {
      output += text;
      const [, origin] = /^listening on (http:\/\/127\.0\.0\.1:\d+)\n/m.exec(output) ?? [];
      if (origin) return origin;
    }
    throw new Error(`the server ended before it listened: ${output}`);
  })();
  let timer;
  const late = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('the server did not listen in time')), START_LIMIT_MS); });
  try {
    return { origin: await Promise.race([listening, late]), stop, step };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
