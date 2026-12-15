// BB-018 (bug bash stage 1, T2.5): forma agents gates on the installed
// @getforma/core when admin/node_modules has it (plan §4 versions.ts, as every
// other command does), and on the declared pin only before npm ci.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { ownVersion } from '../../src/core/versions.js';
import { install, makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();

function app(declared: string, installedCore: string | null): string {
  const root = makeStack(tempDir(), installedCore === null ? {} : { core: installedCore, build: installedCore });
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', private: true, dependencies: { '@getforma/core': declared } }));
  return root;
}

function gate(root: string): CliRefusal | null {
  try {
    syncAgents(root, { cliVersion: CLI, check: true, skill: false });
    return null;
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
}

describe('BB-018: agents gates on the installed core', () => {
  it('a ^3.1.0 range with core 3.2.0 installed passes', () => {
    expect(gate(app('^3.1.0', '3.2.0'))).toBeNull();
  });

  it('an installed core of another minor refuses with CLI-001 whatever the range says', () => {
    const refusal = gate(app('^3.2.0', '3.1.0'));
    expect(refusal?.code).toBe('CLI-001');
    expect(refusal?.message).toContain('3.1');
  });

  it('before npm ci (nothing installed) the declared pin decides', () => {
    expect(gate(app('3.1.0', null))?.code).toBe('CLI-001');
    expect(gate(app('=3.2.0', null))).toBeNull();
  });

  it('install() writes the fixture core the gate reads', () => {
    const root = app('^3.1.0', null);
    install(path.join(root, 'admin'), { core: '3.2.0' });
    expect(gate(root)).toBeNull();
  });
});
