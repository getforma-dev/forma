// BB-209 (bug bash round 10, E.2): with admin/node_modules a link to a shared
// folder that is in no app, forma mcp launched as
// <root>/admin/node_modules/@getforma/cli/bin/forma.js refused with CLI-015,
// and its next line was that same launch command. The refusal now names the
// link, and its next line replaces it with a real install.

import { rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { BIN_UNDER_ROOT, mcpLaunch } from '../../src/mcp.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** An app whose admin/node_modules is a link to a shared folder that holds the CLI. */
function linkedApp(): string {
  const shared = path.join(tempDir(), 'shared', 'node_modules');
  write(path.join(shared, ...BIN_UNDER_ROOT.slice(2)), '');
  const app = makeStack(path.join(tempDir(), 'app'));
  rmSync(path.join(app, 'admin', 'node_modules'), { recursive: true, force: true });
  symlinkSync(shared, path.join(app, 'admin', 'node_modules'), 'junction');
  return app;
}

function refusal(bin: string): CliRefusal {
  try {
    mcpLaunch(bin);
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('no refusal');
}

describe.skipIf(process.platform === 'win32')('BB-209: CLI-015 next line changes something', () => {
  it('names the link, and the next line is a real install, not the launch command', () => {
    const app = linkedApp();
    const r = refusal(path.join(app, ...BIN_UNDER_ROOT));
    expect(r.code).toBe('CLI-015');
    expect(r.message).toContain('admin/node_modules');
    expect(r.message).toContain('link');
    expect(r.next).toHaveLength(1);
    expect(r.next[0]).not.toContain('forma.js mcp');
    expect(r.next[0]).toContain('npm install');
  });

  it('a link elsewhere (admin itself, or the CLI alone) is not mended by an install: no npm line', () => {
    const outside = path.join(tempDir(), 'frontend');
    write(path.join(outside, 'node_modules', ...BIN_UNDER_ROOT.slice(2)), '');
    const app = makeStack(path.join(tempDir(), 'app'));
    rmSync(path.join(app, 'admin'), { recursive: true, force: true });
    symlinkSync(outside, path.join(app, 'admin'), 'junction');
    const cli = path.join(tempDir(), 'cli');
    write(path.join(cli, 'bin', 'forma.js'), '');
    const other = makeStack(path.join(tempDir(), 'app'));
    symlinkSync(cli, path.join(other, ...BIN_UNDER_ROOT.slice(0, 4)), 'junction');
    for (const root of [app, other]) {
      const r = refusal(path.join(root, ...BIN_UNDER_ROOT));
      expect(r.code).toBe('CLI-015');
      expect(r.next.join('\n')).not.toContain('npm');
    }
  });

  it('with a package-lock.json in admin/: npm ci', () => {
    const app = linkedApp();
    write(path.join(app, 'admin', 'package-lock.json'), '{}');
    expect(refusal(path.join(app, ...BIN_UNDER_ROOT)).next[0]).toContain('npm ci');
  });
});
