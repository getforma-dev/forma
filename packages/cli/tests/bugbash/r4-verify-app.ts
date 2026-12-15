// Fake apps for the round 4 verify tests (BB-089 to BB-096): round 3's stack
// app, whose stub cargo names a server that is a node file. POSIX only, as the
// stubs of round 3 are.

import { chmodSync } from 'node:fs';
import path from 'node:path';
import { write } from '../fixtures.js';
import { stackApp, stubCargo, verify, type Ran } from './r3-verify-app.js';

/** The build script of an app with these routes: it writes their manifest and passes. */
export const buildsRoutes = (routes: readonly string[]): string => {
  const manifest = JSON.stringify({ routes: Object.fromEntries(routes.map((r) => [r, { mode: 'ssr' }])), aliases: {} });
  return `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(manifest)});\n`;
};

/** A stub cargo whose build names `executable` as the app's binary. */
export function cargoNaming(root: string, executable: string): string {
  const artifact = JSON.stringify({ reason: 'compiler-artifact', manifest_path: path.join(root, 'Cargo.toml'), target: { kind: ['bin'], name: 'app' }, executable, fresh: true });
  return stubCargo(`printf '%s\\n' '${artifact}'\nexit 0`);
}

/** Node source of a server that listens as a Forma app does; `handler` is the body of its request handler `(req, res)`. */
export const listens = (handler: string): string =>
  `const server = require('node:http').createServer((req, res) => {\n${handler}\n});\nserver.listen(0, '127.0.0.1', () => console.log('FORMA_LISTENING http://127.0.0.1:' + server.address().port));\n`;

/** A stack app with these routes whose server is `serverJs`, a node script. */
export function serverApp(serverJs: string, routes: readonly string[] = ['/']): { root: string; bin: string } {
  const root = stackApp(buildsRoutes(routes));
  const server = path.join(root, 'target', 'debug', 'app');
  write(server, `#!${process.execPath}\n${serverJs}`);
  chmodSync(server, 0o755);
  return { root, bin: cargoNaming(root, server) };
}

/** forma verify full on serverApp(serverJs, routes). */
export async function verifyServer(serverJs: string, routes?: readonly string[]): Promise<Ran> {
  const app = serverApp(serverJs, routes);
  return verify(app.root, 'full', app.bin);
}
