// BB-129 (bug bash round 5, B.2 and D.8): a cargo failure with no message of
// rustc's kept cargo's first error line only, and told the reader to fix it
// "at its file:line", which it did not have. VERIFY-002 now carries the cause
// cargo prints under the line, and the place, when that is inside the app; and
// where a failed build, cargo or server has a finding with no place, the answer
// ends with the last lines that tool printed. The messages are cargo 1.93.1's.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';
import { toJson, verifyText } from '../../src/core/render.js';
import { verifyServer } from './r4-verify-app.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST, type Ran } from './r3-verify-app.js';

const ROOT = path.resolve('/work/app');
const POSIX = process.platform !== 'win32';

const TOML = 'error: unexpected key or value, expected newline, `#`\n  --> Cargo.toml:12:11\n   |\n12 | uuid = 1.0, features = ["v4"]\n   |           ^';
const FEATURE = `    Updating crates.io index
error: failed to select a version for \`axum\`.
    ... required by package \`app v0.1.0 (${ROOT})\`
versions that meet the requirements \`^0.8\` (locked to 0.8.9) are: 0.8.9

package \`app\` depends on \`axum\` with feature \`cookies\` but \`axum\` does not have that feature.


failed to select a version for \`axum\` which could resolve this conflict`;
const PATH_DEP = `error: failed to get \`foo\` as a dependency of package \`app v0.1.0 (${ROOT})\`

Caused by:
  failed to load source for dependency \`foo\`

Caused by:
  failed to read \`${ROOT}/nope/Cargo.toml\`

Caused by:
  No such file or directory (os error 2)`;
const PANIC = `   Compiling app v0.1.0 (${ROOT})
error: failed to run custom build command for \`app v0.1.0 (${ROOT})\`

Caused by:
  process didn't exit successfully: \`${ROOT}/target/debug/build/app-1/build-script-build\` (exit status: 101)
  --- stderr

  thread 'main' (30929460) panicked at build.rs:1:37:
  API_URL must be set: NotPresent
  note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace
warning: build failed, waiting for other jobs to finish...`;

/** The one finding of a cargo that failed and said this. */
function finding(stderr: string) {
  const r = parseCargo('', stderr, 101, ROOT);
  expect(r.environment).toBeNull();
  expect(r.findings).toHaveLength(1);
  return r.findings[0];
}

/** forma verify full where cargo fails and prints these lines on stderr. */
const cargoSays = (stderr: string, root = stackApp(WRITES_MANIFEST())): Promise<Ran> => verify(root, 'full', stubCargo(`cat >&2 <<'X'\n${stderr}\nX\nexit 101`));

/** Every line the answer gives to act on. */
const acts = (r: Ran) => [...r.data.next, ...r.data.diagnostics.map((d) => d.fix)].join('\n');

describe('BB-129: VERIFY-002 of a cargo that failed without a message of rustc\'s', () => {
  it('the place cargo gives, from the app root', () => {
    expect(finding(TOML)).toMatchObject({ code: 'VERIFY-002', message: 'error: unexpected key or value, expected newline, `#`', file: path.join(ROOT, 'Cargo.toml'), line: 12, column: 11 });
  });

  it('no place when the one cargo gives is outside the app', () => {
    expect(finding(TOML.replace('Cargo.toml:12:11', '../Cargo.toml:12:11'))).toMatchObject({ file: '', line: 0, column: 0 });
  });

  it("the resolver's reason", () => {
    expect(finding(FEATURE).message).toContain('package `app` depends on `axum` with feature `cookies` but `axum` does not have that feature.');
    expect(finding(FEATURE).message).toMatch(/^error: failed to select a version for `axum`\./);
  });

  it('the Caused by text, in order', () => {
    expect(finding(PATH_DEP).message).toBe(
      `error: failed to get \`foo\` as a dependency of package \`app v0.1.0 (${ROOT})\`: failed to load source for dependency \`foo\`: failed to read \`${ROOT}/nope/Cargo.toml\`: No such file or directory (os error 2)`,
    );
  });

  it('the first and the last of the Caused by texts where all of them pass the message cap', () => {
    const long = PATH_DEP.replace('failed to load source for', `${'a long reason '.repeat(30)}for`);
    expect(finding(long).message).toBe(`error: failed to get \`foo\` as a dependency of package \`app v0.1.0 (${ROOT})\`: No such file or directory (os error 2)`);
  });
});

describe.skipIf(!POSIX)('BB-129: the answer shows the last lines of the tool that failed', () => {
  it('a build script that panics: what cargo printed, without its progress, and no file:line to fix', async () => {
    const r = await cargoSays(PANIC);
    expect(r.data.diagnostics.map((d) => [d.code, d.file])).toEqual([['VERIFY-002', '']]);
    const { step, lines } = r.data.output!;
    expect(step).toBe('cargo');
    expect(lines.length).toBeLessThanOrEqual(8);
    expect(lines).toContain("thread 'main' (30929460) panicked at build.rs:1:37:");
    expect(lines).toContain('API_URL must be set: NotPresent');
    expect(lines.join('\n')).not.toContain('Compiling');
    expect(r.data.untrusted_fields).toContain('output.lines[]');
    const text = verifyText(r.data);
    expect(text).toContain(['cargo printed last:', ...lines.map((l) => `  ${toJson(l)}`), 'steps: '].join('\n'));
    expect(acts(r)).not.toContain('file:line');
  }, 60_000);

  it('at most 8 lines of at most 200 characters, and no path outside the app', async () => {
    const r = await cargoSays(`error: no\n${'x'.repeat(500)}\n\n${Array.from({ length: 20 }, (_, i) => `line ${i} of /home/someone/secret.rs`).join('\n')}\n${'y'.repeat(500)}`);
    const lines = r.data.output!.lines;
    expect(lines).toHaveLength(8);
    expect(lines[6]).toBe('line 19 of <outside-root>/secret.rs');
    expect([...lines[7]]).toHaveLength(200);
  }, 60_000);

  it('nothing when the finding has a place', async () => {
    const r = await cargoSays(TOML);
    expect(r.data.diagnostics.map((d) => [d.code, d.file, d.line, d.column])).toEqual([['VERIFY-002', 'Cargo.toml', 12, 11]]);
    expect(r.data).not.toHaveProperty('output');
    expect(verifyText(r.data)).not.toContain('printed last');
    expect(r.data.next).toEqual(['Fix each finding at its file:line, then run forma verify full again']);
  }, 60_000);

  it("a link that failed: rustc's own text, which cargo gives in its JSON only", async () => {
    const message = JSON.stringify({ reason: 'compiler-message', message: { level: 'error', message: 'linking with `cc` failed: exit status: 1', code: null, spans: [], rendered: "error: linking with `cc` failed: exit status: 1\n  |\n  = note: ld: library 'foo' not found\n" } });
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`printf '%s\\n' '${message.replace(/'/g, `'\\''`)}'\necho 'error: could not compile \`app\`' >&2\nexit 101`));
    expect(r.data.output).toEqual({ step: 'cargo', lines: ['error: linking with `cc` failed: exit status: 1', '|', "= note: ld: library 'foo' not found", 'error: could not compile `app`'] });
  }, 60_000);

  it('a server that exits before it listens', async () => {
    const r = await verifyServer("console.error('first');\nconsole.error('no database');\nprocess.exit(4);\n");
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-003']);
    expect(r.data.output).toEqual({ step: 'bind', lines: ['first', 'no database'] });
    expect(verifyText(r.data)).toContain('the server printed last:\n  "first"\n  "no database"\n');
    expect(acts(r)).not.toContain('file:line');
  }, 60_000);

  it('a server that dies while its pages are requested', async () => {
    const r = await verifyServer("const s = require('node:http').createServer(() => { console.error('gone'); process.exit(5); });\ns.listen(0, '127.0.0.1', () => console.log('FORMA_LISTENING http://127.0.0.1:' + s.address().port));\n");
    expect(r.data.diagnostics.map((d) => d.code)).toContain('VERIFY-003');
    expect(r.data.output!.step).toBe('pages');
    expect(r.data.output!.lines).toContain('gone');
  }, 60_000);
});

describe('BB-129: the last lines of a frontend build', () => {
  it("what the script printed, without npm's own lines", async () => {
    const r = await verify(stackApp("console.error('TypeError: x is not a function');\nconsole.error('    at f (a.js:1:1)');\nconsole.log('one');\nprocess.exit(1);\n"), 'build');
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-001']);
    expect(r.data.output).toEqual({ step: 'build', lines: ['one', 'TypeError: x is not a function', 'at f (a.js:1:1)'] });
    expect(verifyText(r.data)).toContain('the build printed last:\n');
    expect(acts(r)).not.toContain('file:line');
  }, 60_000);

  it("the cause, not the stack, the brackets and the version that Node.js prints after it", async () => {
    const deep = `const deep = (n) => { if (n) return deep(n - 1); throw Object.assign(new Error('the theme was not found'), { errors: [{ a: [{ b: { c: 1 } }] }], warnings: [] }); };\ndeep(12);\n`;
    const r = await verify(stackApp(deep), 'build');
    expect(r.data.output!.lines).toContain('Error: the theme was not found');
    expect(r.data.output!.lines.filter((l) => /^(?:at |Node\.js v|[[\](){},; ]*$)/.test(l))).toEqual([]);
  }, 60_000);

  it('a sentence that starts with "at" is no line of the stack', async () => {
    const lines = Array.from({ length: 9 }, (_, i) => `step ${i}`);
    const r = await verify(stackApp(`console.error(${JSON.stringify([...lines, 'Invalid config:', '  at least one page must have a title'].join('\n'))}); process.exit(1);`), 'build');
    expect(r.data.output!.lines.slice(-2)).toEqual(['Invalid config:', 'at least one page must have a title']);
  }, 60_000);

  it('nothing when it named the place, and nothing when it passed', async () => {
    const placed = await verify(stackApp("console.error('src/home/app.tsx:3:11: ERROR: Could not resolve \"./gone\"');\nprocess.exit(1);\n"), 'build');
    expect(placed.data).not.toHaveProperty('output');
    expect(placed.data.next).toEqual(['Fix each finding at its file:line, then run forma verify build again']);
    const passed = await verify(stackApp(`${WRITES_MANIFEST()}console.error('a note');\n`), 'build');
    expect(passed.data.ok).toBe(true);
    expect(passed.data).not.toHaveProperty('output');
  }, 60_000);
});
