// BB-042 (bug bash round 2, RS.3): a BIND line behind a capture prefix
// (docker compose's `app-1  | `, journald's `Dec 10 04:00:00 host app[123]: `,
// a wrapper's `Error: `) is found as the bare line is. The Display form was
// matched only at the start of a line, and the fallback for coded lines in no
// fixed form listed LOAD, RENDER, MANIFEST, HEAD and FRAME but not BIND, so
// the line gave nothing: `forma check --log` said "no findings", exit 0.

import { describe, expect, it } from 'vitest';
import { parseServerLog, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import * as C from '../verify-corpus.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

/** What wraps a line of the server's output in a captured log. */
const PREFIXES: Array<[string, string]> = [
  ['docker compose', 'app-1  | '],
  ['journald', 'Dec 10 04:00:00 host app[123]: '],
  ['an Error: wrapper', 'Error: '],
];

describe('check --log: a BIND line behind a capture prefix (BB-042)', () => {
  it.each(PREFIXES)('%s: the prefixed BIND-101 line gives the bare line\'s finding, with both locations', (_name, prefix) => {
    const ctx = context();
    const bare = parseServerLog(`${C.BIND_101_LABEL}\n`, ctx);
    expect(bare).toHaveLength(1);
    expect(bare[0]).toMatchObject({ code: 'BIND-101', severity: 'error', route: '/', prop_path: 'label', line: 4, column: 39 });
    expect(bare[0].ts).not.toBeNull();
    expect(bare[0].rust).not.toBeNull();
    expect(parseServerLog(`${prefix}${C.BIND_101_LABEL}\n`, ctx)).toEqual(bare);
  });

  it('a BIND line outside the Display form (a space in the props path) is a finding with its code', () => {
    const found = parseServerLog('BIND-101 route / props a b: x\n', context());
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ layer: 'bind', code: 'BIND-101', severity: 'error', message: 'route / props a b: x' });
  });

  it.each(PREFIXES)('%s: a prefixed tracing WARN line with BIND-201 is a warning, as the bare line is', (_name, prefix) => {
    const ctx = context();
    const bare = parseServerLog(`${C.BIND_201_STDOUT}\n`, ctx);
    expect(bare).toHaveLength(1);
    expect(bare[0]).toMatchObject({ code: 'BIND-201', severity: 'warning', prop_path: 'extra' });
    expect(parseServerLog(`${prefix}${C.BIND_201_STDOUT}\n`, ctx)).toEqual(bare);
  });
});
