#!/usr/bin/env node
// The forma launcher. Client configs and install lines name this path
// (bin/forma.js); the CLI itself is dist/cli.js. Line endings stay LF on every
// checkout (.gitattributes): a CRLF shebang line breaks `env` on Unix (FORMA-164).
//
// A CLI that cannot be loaded (an npm ci that was killed) is CLI-003 (BB-158),
// in the form of src/core/refusal.ts, which cannot be imported here; on a Node
// older than the package's engines it says that instead (BB-180).
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installRecovery } from './core/install-recovery.js';

export { installRecovery };

// Under --preserve-symlinks-main, import.meta.url names npm's .bin link.
// Resolve the actual launcher before looking up dist. A bundled chunk or an
// import of the recovery helper must never start a command.
function mainLauncher(): URL | null {
  if (import.meta.main === false) return null;
  try {
    const file = realpathSync.native(fileURLToPath(import.meta.url));
    if (path.basename(file) !== 'forma.js' || path.basename(path.dirname(file)) !== 'bin') return null;
    // Node versions before import.meta.main compare the invoked file instead.
    if (import.meta.main !== true && realpathSync.native(process.argv[1]) !== file) return null;
    return pathToFileURL(file);
  } catch {
    return null;
  }
}

const launcher = mainLauncher();
if (launcher) {
  const args = process.argv.slice(2);
  let run: ((args: string[]) => Promise<number>) | undefined;
  try {
    ({ run } = await import(new URL('../dist/cli.js', launcher).href));
  } catch {
    // Whatever the reason, it names this machine's folders: it is not shown.
  }

  if (typeof run === 'function') {
    process.exitCode = await run(args);
  } else {
    const code = 'CLI-003';
    const meaning = 'No app, or no install';
    // The package's engines (BB-180): on an older Node the install is whole and npm ci changes nothing.
    const node = process.versions.node;
    const old = Number(node.split('.')[0]) < 22;
    const { message, next } = old
      ? { message: `@getforma/cli needs Node.js 22 or later; this is Node.js ${node}`, next: ['Install Node.js 22 or later, then run the command again'] }
      : installRecovery(launcher);
    const json = args.some((arg) => arg === '--json' || arg.startsWith('--json='));
    const out = json ? process.stdout : process.stderr;
    // A reader that has gone changes nothing.
    out.on('error', () => {});
    out.write(json ? `${JSON.stringify({ schema: 'forma-refusal/1', ok: false, code, meaning, message, next })}\n` : `forma: ${code} ${meaning}: ${message}\n${next.map(line => `next: ${line}\n`).join('')}`);
    process.exitCode = 3;
  }
}
