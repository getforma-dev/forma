// In an MCP session stdout is the JSON-RPC channel, so console output must
// never reach it (wave 7 integration, C1). quietly() (src/core/compiler.ts)
// silences the console around the compiler; two calls that overlap (two check
// calls in one MCP session) must leave it silenced until the last one ends,
// and then give the console back as it was. serveStdio routes every
// stdout-bound console method (log, info, debug, dir, dirxml, table) to stderr
// for the session (routeConsoleToStderr).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { quietly } from '../src/core/compiler.js';
import { routeConsoleToStderr } from '../src/mcp.js';

const METHODS = ['log', 'info', 'warn', 'error', 'debug', 'dir', 'dirxml', 'table'] as const;
const saved = METHODS.map((m) => console[m]);

afterEach(() => {
  METHODS.forEach((m, i) => ((console as unknown as Record<string, unknown>)[m] = saved[i]));
  vi.restoreAllMocks();
});

/** A promise and its resolver. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

describe('quietly() under overlap', () => {
  it('two overlapping calls and a console.log during the overlap leave stdout empty; the console works afterwards', async () => {
    const stdout: string[] = [];
    const log = (...args: unknown[]) => void stdout.push(args.join(' '));
    console.log = log;
    const a = gate();
    const b = gate();
    const first = quietly(async () => {
      console.log('first, inside');
      await a.wait;
    });
    const second = quietly(async () => {
      await b.wait;
      // The first call has ended by now; the second still runs.
      console.log('second, after the first ended');
    });
    console.log('between the two starts');
    a.open();
    await first;
    console.log('after the first, during the second');
    b.open();
    await second;
    expect(stdout).toEqual([]);
    expect(console.log).toBe(log);
    console.log('afterwards');
    expect(stdout).toEqual(['afterwards']);
  });

  it('gives the console back when the function throws, and nests', async () => {
    const out: string[] = [];
    const log = (...args: unknown[]) => void out.push(args.join(' '));
    console.log = log;
    await expect(
      quietly(async () => {
        await quietly(async () => console.log('nested'));
        console.log('outer');
        throw new RangeError('boom');
      }),
    ).rejects.toThrow('boom');
    expect(console.log).toBe(log);
    expect(out).toEqual([]);
  });
});

describe('routeConsoleToStderr()', () => {
  it('sends console.log, info and debug to stderr, never stdout, until restored', () => {
    const outWrites: string[] = [];
    const errWrites: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      outWrites.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      errWrites.push(String(chunk));
      return true;
    }) as typeof process.stderr.write);
    const before = { log: console.log, info: console.info, debug: console.debug };
    const restore = routeConsoleToStderr();
    console.log('one');
    console.info('two');
    console.debug('three');
    restore();
    vi.restoreAllMocks();
    expect(outWrites).toEqual([]);
    expect(errWrites).toEqual(['one\n', 'two\n', 'three\n']);
    expect({ log: console.log, info: console.info, debug: console.debug }).toEqual(before);
  });

  it('sends console.dir and console.table to stderr, never stdout, and restores all six methods', () => {
    const outWrites: string[] = [];
    const errWrites: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      outWrites.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      errWrites.push(String(chunk));
      return true;
    }) as typeof process.stderr.write);
    const names = ['log', 'info', 'debug', 'dir', 'dirxml', 'table'] as const;
    const before = names.map((m) => console[m]);
    const restore = routeConsoleToStderr();
    console.dir({ dir: 'four' });
    console.dirxml('five');
    console.table([{ table: 'six' }]);
    restore();
    vi.restoreAllMocks();
    expect(outWrites).toEqual([]);
    const err = errWrites.join('');
    expect(err).toContain("dir: 'four'");
    expect(err).toContain('five');
    expect(err).toContain('six');
    expect(names.map((m) => console[m])).toEqual(before);
  });
});
