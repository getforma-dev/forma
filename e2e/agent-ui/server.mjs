// Builds and starts an example server of one of the two crates on a free port, and stops the process it started.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const START_LIMIT_MS = 10_000;

/** Every way a run can go, and a guarded conversation. */
const RUNS = { crate: 'forma-ag-ui', features: 'axum', example: 'run_server' };
/** A shopping list that the server draws in the page. */
export const SURFACES = { crate: 'forma-a2ui', features: 'agui', example: 'surface_server' };

/** The path of the built example, which Cargo names itself: the target folder may be anywhere. */
function build({ crate, features, example }) {
  const messages = execFileSync('cargo',
    ['build', '--locked', '-p', crate, '--features', features, '--example', example, '--message-format', 'json-render-diagnostics'],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
  const built = messages.split('\n').filter(Boolean).map(line => JSON.parse(line)).find(({ target, executable }) => target?.name === example && executable);
  if (!built) throw new Error(`cargo built no ${example}`);
  return built.executable;
}

/** @returns {Promise<{ origin: string, stop(): Promise<void> }>} */
export async function startServer(which = RUNS) {
  const child = spawn(build(which), { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit').catch(() => undefined);
  const stop = async () => {
    child.kill();
    await exited;
  };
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
    return { origin: await Promise.race([listening, late]), stop };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
