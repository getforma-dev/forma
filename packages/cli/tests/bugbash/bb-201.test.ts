// BB-201 (bug bash round 8, H2.1 and H1.1): the block writes
// `forma docs --search <words>`, and agents typed the words unquoted. The
// second word became the <target> slug and the refusal named a slug they
// never gave. In the shell door, the bare words after --search's value, up
// to the next flag, are more words of the one query.

import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { tempDir } from '../fixtures.js';

async function docs(argv: string[]) {
  let out = '';
  let err = '';
  const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: (s: string) => ((err += s), true) } };
  const exit = await run(['docs', ...argv], { cwd: tempDir(), env: {}, reexec: false, ...io });
  return { exit, out, err };
}

describe('BB-201: the words after --search are the query', () => {
  it.each([
    [['--search', 'shared', 'signal', 'between', 'islands', '--json'], 'shared signal between islands'],
    [['--search', 'tailwind', 'css', '--json'], 'tailwind css'],
    [['--search=tailwind', 'css', '--json'], 'tailwind css'],
  ])('%j', async (argv, query) => {
    const r = await docs(argv);
    expect(r.exit).toBe(0);
    const quoted = JSON.parse((await docs(['--search', query, '--json'])).out);
    expect(JSON.parse(r.out)).toEqual(quoted);
  });

  it('a bare word before --search is still a slug, and refused with it', async () => {
    const r = await docs(['routing', '--search', 'route', 'table']);
    expect(r.exit).toBe(2);
    expect(r.err).toContain('slug');
    expect(r.err).toContain('not both');
  });

  it('the help names --search\'s value as <words>', async () => {
    const r = await docs(['--help']);
    expect(r.out).toContain('--search <words>');
  });
});
