// BB-050 (bug bash stage 1 round 2, T2.4): `forma agents` decoded AGENTS.md and
// CLAUDE.md as UTF-8, merged on the string and wrote the string back, so every
// byte that is not valid UTF-8 outside its marker region became EF BF BD: a
// Latin-1 file lost its accents, and a UTF-16 file (what Windows PowerShell 5.1
// writes) lost its byte order mark and gained UTF-8 lines. The rule is "every
// byte outside the region stays" (core/agents.ts): the merge splices bytes, and
// a file the block cannot be placed in as ASCII-compatible text (a UTF-16 or
// UTF-32 byte order mark, a NUL byte) is refused before any write.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { BLOCK_END, renderBlock, syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir } from '../fixtures.js';

const door = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/core/release.js', () => ({ MCP_DOOR: false, mcpDoor: () => door.on }));

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
const CLI = ownVersion();
const BLOCK = Buffer.from(renderBlock(CLI), 'utf8');
const IMPORT = Buffer.from('@AGENTS.md\n');

const app = () => makeStack(tempDir());
const bytes = (root: string, rel: string) => readFileSync(path.join(root, rel));
const put = (root: string, rel: string, data: Buffer) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), data);
};

function refusal(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

const LATIN1 = Buffer.from('# Caf\xe9 rules\n', 'latin1');
const UTF16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('# My notes\r\n', 'utf16le')]);

describe('BB-050: forma agents keeps every byte outside its region', () => {
  it('a Latin-1 AGENTS.md keeps its bytes as an exact prefix, with the block after them', () => {
    const root = app();
    put(root, 'AGENTS.md', LATIN1);
    syncAgents(root, { cliVersion: CLI });
    const after = bytes(root, 'AGENTS.md');
    expect(after.subarray(0, LATIN1.length).equals(LATIN1)).toBe(true);
    // A blank line, then the block and its newline.
    expect(after.equals(Buffer.concat([LATIN1, Buffer.from('\n'), BLOCK, Buffer.from('\n')]))).toBe(true);
  });

  it('a Latin-1 CLAUDE.md keeps its bytes, with the import line after them', () => {
    const root = app();
    put(root, 'CLAUDE.md', LATIN1);
    syncAgents(root, { cliVersion: CLI });
    expect(bytes(root, 'CLAUDE.md').equals(Buffer.concat([LATIN1, IMPORT]))).toBe(true);
  });

  it('a stale block between Latin-1 text is replaced; the bytes before and after it stay', () => {
    const root = app();
    const before = Buffer.from('caf\xe9 \xa0before\r\n', 'latin1');
    const after = Buffer.from('\r\napr\xe8s \xff\xfe after', 'latin1');
    const old = Buffer.from(`<!-- BEGIN:forma-agent-rules 3.1.0 cli=3.1.0 -->\r\nold\r\n${BLOCK_END}`);
    put(root, 'AGENTS.md', Buffer.concat([before, old, after]));
    const out = syncAgents(root, { cliVersion: CLI });
    expect(out.files[0]).toMatchObject({ path: 'AGENTS.md', state: 'stale', written: true });
    const crlfBlock = Buffer.from(BLOCK.toString('utf8').replace(/\n/g, '\r\n'));
    expect(bytes(root, 'AGENTS.md').equals(Buffer.concat([before, crlfBlock, after]))).toBe(true);
    // A second run finds it current and writes nothing.
    expect(syncAgents(root, { cliVersion: CLI }).files.map((f) => `${f.state}:${f.written}`)).toEqual(['current:false', 'current:false']);
  });

  for (const [name, data] of [
    ['a UTF-16LE byte order mark', UTF16],
    ['a UTF-16BE byte order mark', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('\0#\0 \0n\0\n')])],
    ['a NUL byte', Buffer.from('# notes\n\0\n')],
  ] as const) {
    for (const rel of ['AGENTS.md', 'CLAUDE.md'] as const) {
      it(`${rel} with ${name} is refused with a code, and no file changes (also under --check)`, () => {
        const root = app();
        put(root, rel, data);
        const other = rel === 'AGENTS.md' ? 'CLAUDE.md' : 'AGENTS.md';
        for (const check of [true, false]) {
          const err = refusal(() => syncAgents(root, { cliVersion: CLI, check }));
          expect(err.code).toBe('CLI-021');
          expect(err.message).toContain(rel);
          expect(err.next).toHaveLength(1);
          expect(err.next[0]).toContain('UTF-8');
          expect(bytes(root, rel).equals(data)).toBe(true);
          expect(existsSync(path.join(root, other))).toBe(false);
        }
      });
    }
  }

  it('property: for random bytes without markers or NUL, the output starts with the input', () => {
    let seed = 0x2f6e2b1;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
    for (let round = 0; round < 60; round++) {
      const data = Buffer.alloc(1 + (next() % 200));
      for (let i = 0; i < data.length; i++) data[i] = next() || 0x20;
      // No UTF-16 or UTF-32 mark at the start: those are refused, not merged.
      if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff)) data[0] = 0x23;
      const root = app();
      put(root, 'AGENTS.md', data);
      put(root, 'CLAUDE.md', data);
      syncAgents(root, { cliVersion: CLI });
      for (const rel of ['AGENTS.md', 'CLAUDE.md']) {
        const after = bytes(root, rel);
        expect(after.subarray(0, data.length).equals(data), `${rel} round ${round}`).toBe(true);
        expect(after.length, `${rel} round ${round}`).toBeGreaterThan(data.length);
      }
    }
  });

  it('valid UTF-8 with non-ASCII text and a byte order mark is merged as before', () => {
    const root = app();
    const data = Buffer.from('﻿# Café 規則\n', 'utf8');
    put(root, 'AGENTS.md', data);
    syncAgents(root, { cliVersion: CLI });
    expect(bytes(root, 'AGENTS.md').equals(Buffer.concat([data, Buffer.from('\n'), BLOCK, Buffer.from('\n')]))).toBe(true);
  });
});

describe('BB-050 class: the other files forma agents reads and writes back', () => {
  // D67 (FORMA-400 item 2): --check mirrors the write door for CLI-021 and
  // names the first file it cannot edit safely, in the order agents checks
  // its targets: AGENTS.md, CLAUDE.md, then the client's configs.
  it('--check names the first unsafe target in order: a UTF-16 CLAUDE.md before an over-cap .mcp.json, then the .mcp.json alone (the MCP door on)', () => {
    door.on = true;
    try {
      const big = Buffer.alloc(4 * 1024 * 1024 + 1, 0x20);
      const root = app();
      put(root, 'CLAUDE.md', UTF16);
      put(root, '.mcp.json', big);
      for (const check of [true, false]) {
        const err = refusal(() => syncAgents(root, { cliVersion: CLI, client: 'claude', check }));
        expect(err.code).toBe('CLI-021');
        expect(err.message).toMatch(/^CLAUDE\.md is not UTF-8 text/);
      }
      const only = app();
      syncAgents(only, { cliVersion: CLI });
      put(only, '.mcp.json', big);
      const messages = [true, false].map((check) => {
        const err = refusal(() => syncAgents(only, { cliVersion: CLI, client: 'claude', check }));
        expect(err.code).toBe('CLI-021');
        expect(err.exit).toBe(2);
        return err.message;
      });
      expect(messages[0]).toBe('.mcp.json is larger than forma reads (4 MiB), so forma merges nothing into it and wrote nothing');
      expect(messages[1]).toBe(messages[0]);
      expect(bytes(only, '.mcp.json').length).toBe(big.length);
    } finally {
      door.on = false;
    }
  });

  it('.mcp.json that is not valid UTF-8 is refused CLI-009 and stays byte for byte (the MCP door on)', () => {
    door.on = true;
    try {
      const root = app();
      const data = Buffer.from('{ "mcpServers": { "caf\xe9": { "command": "x" } } }\n', 'latin1');
      put(root, '.mcp.json', data);
      const err = refusal(() => syncAgents(root, { cliVersion: CLI, client: 'claude' }));
      expect(err.code).toBe('CLI-009');
      expect(err.message).toContain('.mcp.json is not valid UTF-8');
      expect(bytes(root, '.mcp.json').equals(data)).toBe(true);
      expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
    } finally {
      door.on = false;
    }
  });

  it('a skill copy that differs only in bytes that are not UTF-8 is a differing copy (CLI-009), never "current"', () => {
    const root = app();
    syncAgents(root, { cliVersion: CLI, client: 'claude', skill: true });
    const rel = '.claude/skills/forma-stack/SKILL.md';
    const mangled = Buffer.concat([bytes(root, rel), Buffer.from([0xe9])]);
    put(root, rel, mangled);
    const err = refusal(() => syncAgents(root, { cliVersion: CLI, client: 'claude', skill: true }));
    expect(err.code).toBe('CLI-009');
    expect(bytes(root, rel).equals(mangled)).toBe(true);
  });
});

// Round 2 review (same ID): the region began at the start of the BEGIN
// marker's line and ended at the end of the END marker's line, so bytes that
// share a line with a marker were replaced: a UTF-8 byte order mark before
// `<!-- BEGIN` on line 1 made a current block "stale (text differs)" under
// --check, and forma agents then wrote the file without the mark. The region
// is the markers and what lies between them, nothing else on their lines.
// (Only white space can share a marker's line: any other text there and the
// line is not a marker, which stays a CLI-004 refusal that writes nothing.)
describe('BB-050: bytes that share a line with a marker stay', () => {
  const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
  const NL = Buffer.from('\n');
  const STALE = Buffer.from(`<!-- BEGIN:forma-agent-rules 3.1.0 cli=3.1.0 -->\nold\n${BLOCK_END}`);
  const states = (root: string, check: boolean) => syncAgents(root, { cliVersion: CLI, check }).files.map((f) => `${f.path} ${f.state}:${f.written}`);

  for (const [name, lead, tail] of [
    ['a byte order mark before BEGIN on line 1', BOM, Buffer.alloc(0)],
    ['two spaces before BEGIN', Buffer.from('intro\n\n  '), Buffer.alloc(0)],
    ['a space and a tab after END on its line', Buffer.alloc(0), Buffer.from(' \t')],
    ['a byte order mark before BEGIN and spaces after END', BOM, Buffer.from('  ')],
  ] as const) {
    it(`${name}: a current block is current under --check, and a run writes nothing`, () => {
      const root = app();
      const data = Buffer.concat([lead, BLOCK, tail, NL]);
      put(root, 'AGENTS.md', data);
      put(root, 'CLAUDE.md', IMPORT);
      expect(states(root, true)).toEqual(['AGENTS.md current:false', 'CLAUDE.md current:false']);
      expect(states(root, false)).toEqual(['AGENTS.md current:false', 'CLAUDE.md current:false']);
      expect(bytes(root, 'AGENTS.md').equals(data)).toBe(true);
    });

    it(`${name}: a stale block is replaced, and the bytes around the markers stay`, () => {
      const root = app();
      put(root, 'AGENTS.md', Buffer.concat([lead, STALE, tail, NL]));
      put(root, 'CLAUDE.md', IMPORT);
      expect(states(root, false)).toEqual(['AGENTS.md stale:true', 'CLAUDE.md current:false']);
      expect(bytes(root, 'AGENTS.md').equals(Buffer.concat([lead, BLOCK, tail, NL]))).toBe(true);
      expect(states(root, true)).toEqual(['AGENTS.md current:false', 'CLAUDE.md current:false']);
    });
  }

  it('through the built bin: a byte order mark before a current block is current under --check, exit 0, and stays', () => {
    const root = app();
    const data = Buffer.concat([BOM, BLOCK, NL]);
    put(root, 'AGENTS.md', data);
    put(root, 'CLAUDE.md', IMPORT);
    const check = spawnSync(process.execPath, [BIN, 'agents', '--check'], { cwd: root, encoding: 'utf8' });
    expect(check.stdout).not.toContain('stale');
    expect(check.status, check.stdout + check.stderr).toBe(0);
    expect(spawnSync(process.execPath, [BIN, 'agents'], { cwd: root, encoding: 'utf8' }).status).toBe(0);
    expect(bytes(root, 'AGENTS.md').equals(data)).toBe(true);
  });
});
