#!/usr/bin/env node
// The forma launcher. Client configs and install lines name this path
// (bin/forma.js); the CLI itself is dist/cli.js. Line endings stay LF on every
// checkout (.gitattributes): a CRLF shebang line breaks `env` on Unix (FORMA-164).
//
// A CLI that cannot be loaded (an npm ci that was killed) is CLI-003 (BB-158),
// in the form of src/core/refusal.ts, which cannot be imported here; on a Node
// older than the package's engines it says that instead (BB-180).
const args = process.argv.slice(2);
let run;
try {
  ({ run } = await import('../dist/cli.js'));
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
  const message = old
    ? `@getforma/cli needs Node.js 22 or later; this is Node.js ${node}`
    : "part of @getforma/cli's install is missing or broken; run npm ci in the folder whose node_modules holds it";
  const next = [old ? 'Install Node.js 22 or later, then run the command again' : 'npm ci'];
  const json = args.some((arg) => arg === '--json' || arg.startsWith('--json='));
  const out = json ? process.stdout : process.stderr;
  // A reader that has gone changes nothing.
  out.on('error', () => {});
  out.write(json ? `${JSON.stringify({ schema: 'forma-refusal/1', ok: false, code, meaning, message, next })}\n` : `forma: ${code} ${meaning}: ${message}\nnext: ${next[0]}\n`);
  process.exitCode = 3;
}
