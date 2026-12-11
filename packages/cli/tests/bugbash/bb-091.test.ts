// BB-091 (bug bash round 4, A.3): verify started the app's binary without the
// variables [env] of .cargo/config.toml gives it under cargo run, so a healthy
// app that reads one was VERIFY-003. Verify's own variables always win, and
// what cannot be read there is one info line.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { verify } from './r3-verify-app.js';
import { listens, serverApp } from './r4-verify-app.js';

/** verify full on an app whose server writes the variables `names` it got to a file; `config` is the app's .cargo/<file>. */
async function seen(names: string[], config: string, file = 'config.toml') {
  const app = serverApp(`require('fs').writeFileSync('target/seen.txt', JSON.stringify(Object.fromEntries(${JSON.stringify(names)}.map((n) => [n, process.env[n] ?? null]))));\n${listens("res.end('ok');")}`);
  write(path.join(app.root, '.cargo', file), config);
  const r = await verify(app.root, 'full', app.bin);
  return { r, root: app.root, env: JSON.parse(readFileSync(path.join(app.root, 'target', 'seen.txt'), 'utf8')) as Record<string, string | null> };
}

describe.skipIf(process.platform === 'win32')('BB-091: the app starts with the [env] of its .cargo/config.toml', () => {
  it('a string, a table, a relative value; an existing variable wins unless force', async () => {
    process.env.BB091_SET = 'mine';
    process.env.BB091_FORCED = 'mine';
    try {
      const { r, root, env } = await seen(
        ['BB091_A', 'BB091_T', 'BB091_REL', 'BB091_SET', 'BB091_FORCED'],
        '[env]\nBB091_A = "postgres://localhost/app"\nBB091_SET = "theirs"\nBB091_FORCED = { value = "theirs", force = true }\nBB091_REL = { value = "data/db", relative = true }\n[env.BB091_T]\nvalue = "t"\n',
      );
      expect(env).toEqual({ BB091_A: 'postgres://localhost/app', BB091_T: 't', BB091_REL: path.join(root, 'data', 'db'), BB091_SET: 'mine', BB091_FORCED: 'theirs' });
      expect(r.data.done).toBe(true);
      expect(r.data.info.some((l) => l.includes('.cargo'))).toBe(false);
    } finally {
      delete process.env.BB091_SET;
      delete process.env.BB091_FORCED;
    }
  }, 60_000);

  it("verify's own variables win over force; .cargo/config is read before .cargo/config.toml", async () => {
    const { r, env } = await seen(['FORMA_HOST', 'FORMA_PORT', 'FORMA_CLI_CHECK', 'BB091_A'], '[env]\nBB091_A = "a"\nFORMA_HOST = { value = "0.0.0.0", force = true }\nFORMA_PORT = { value = "80", force = true }\nFORMA_CLI_CHECK = { value = "0", force = true }\n', 'config');
    expect(env).toEqual({ FORMA_HOST: '127.0.0.1', FORMA_PORT: '0', FORMA_CLI_CHECK: '1', BB091_A: 'a' });
    expect(r.data.done).toBe(true);
  }, 60_000);

  for (const [what, config, named] of [
    ['a value of another shape', '[env]\nBB091_A = "a"\nBB091_N = 5\nBB091_Z = "a\\u0000b"\n', ['BB091_N', 'BB091_Z']],
    ['a file that is not TOML', '[env\nBB091_A = ', ['could not be read']],
  ] as const) {
    it(`${what} is skipped, and one info line says so`, async () => {
      const { r, env } = await seen(['BB091_A'], config);
      expect(env.BB091_A).toBe(what.startsWith('a value') ? 'a' : null);
      const lines = r.data.info.filter((l) => l.includes('.cargo/config.toml'));
      expect(lines.filter((l) => l.includes('[env]'))).toHaveLength(1);
      for (const word of named) expect(lines.join(' ')).toContain(word);
      expect(r.data.steps).toMatchObject({ bind: 'ok', pages: 'ok' });
    }, 60_000);
  }
});
