// BB-279 (3.2.6 round 1, E.1 and C.5): for an uncaught value that Node.js does
// not print as `SomethingError: text`, VERIFY-001's message was the last line
// of the output, `Node.js v24.22.0`. It is the first line that Node.js prints
// after the caret line. The outputs are Node 24's for each value.

import { describe, expect, it } from 'vitest';
import { parseBuildOutput } from '../../src/core/build-report.js';
import { stackApp, verify } from './r3-verify-app.js';

const STACK = '    at Object.<anonymous> (/x/build.ts:3:7)\n    at process.processTimers (node:internal/timers:618:7)';
const END = '\n\nNode.js v24.22.0\n';
const RUN_MAIN = 'node:internal/modules/run_main:107\n    triggerUncaughtException(\n    ^\n';
const BUILD_TS = '/x/build.ts:3\nthrow made();\n      ^\n\n';
const HINT = '\n(Use `node --trace-uncaught ...` to show where the exception was thrown)';

const message = (stderr: string, stdout = '') => {
  const found = parseBuildOutput(`${stderr}\n${stdout}`, true, '/x', { stderr, stdout, code: 1 });
  expect(found.map((d) => d.code)).toEqual(['VERIFY-001']);
  return found[0].message;
};

describe("BB-279: Node's own lines around an uncaught error are never the message", () => {
  it.each([
    ['a thrown string', `\n${RUN_MAIN}API_URL is not set${HINT}${END}`, 'API_URL is not set'],
    [
      'a rejected string',
      `node:internal/process/promises:392\n      new UnhandledPromiseRejection(reason);\n      ^\n\nUnhandledPromiseRejection: This error originated either by throwing inside of an async function without a catch block, or by rejecting a promise which was not handled with .catch(). The promise rejected with the reason "API_URL is not set".\n${STACK} {\n  code: 'ERR_UNHANDLED_REJECTION'\n}${END}`,
      'The promise rejected with the reason "API_URL is not set".',
    ],
    ['a thrown object', `\n${RUN_MAIN}{ code: 'CONFIG', message: 'API_URL is not set' }${END}`, "{ code: 'CONFIG', message: 'API_URL is not set' }"],
    ['a thrown object over several lines', `\n${RUN_MAIN}{\n  code: 'CONFIG',\n  message: 'API_URL is not set'\n}${END}`, "code: 'CONFIG', message: 'API_URL is not set'"],
    ['an Error without a text', `${BUILD_TS}Error\n${STACK}${END}`, 'the build script exited with 1 and said only "Error"'],
    ['a class with a name of its own', `${BUILD_TS}ConfigProblem: API_URL is not set\n${STACK}${END}`, 'ConfigProblem: API_URL is not set'],
    ['a class whose name is set to another', `${BUILD_TS}E [ConfigError]: API_URL is not set\n${STACK}${END}`, 'E [ConfigError]: API_URL is not set'],
    ['one with a cause: the error, not its cause', `${BUILD_TS}ConfigProblem: API_URL is not set\n${STACK} {\n  [cause]: Error: inner\n      at x (/x/build.ts:1:1)\n}${END}`, 'ConfigProblem: API_URL is not set'],
    [
      'the DOMException of AbortSignal.timeout',
      `node:internal/per_context/domexception:76\n    const self = new Error();\n                 ^\n\nDOMException [TimeoutError]: The operation was aborted due to timeout\n${STACK}${END}`,
      'DOMException [TimeoutError]: The operation was aborted due to timeout',
    ],
    ['an empty object', `\n${RUN_MAIN}{}${END}`, 'the build script exited with 1 and printed no line that says why'],
    ['no frame: the last line that is left', `reading\nConfigProblem: API_URL is not set\n${STACK}${END}`, 'ConfigProblem: API_URL is not set'],
  ])('%s', (_what, stderr, said) => {
    expect(message(stderr)).toBe(said);
    expect(message(stderr.replace(/\n/g, '\r\n'))).toBe(said);
  });

  it('it comes before what stdout says, and after an error that the script printed first', () => {
    const thrown = `\n${RUN_MAIN}API_URL is not set${HINT}${END}`;
    expect(message(thrown, 'Lint Error: 0 found\n')).toBe('API_URL is not set');
    expect(message(`Error: the icons are out of date\n${thrown}`)).toBe('the icons are out of date');
  });

  it('build scripts that throw, at forma verify build', async () => {
    for (const [script, said] of [
      ['throw "API_URL is not set";', 'API_URL is not set'],
      ['Promise.reject("API_URL is not set");', 'The promise rejected with the reason "API_URL is not set".'],
      ['throw { code: "CONFIG", message: "API_URL is not set" };', "{ code: 'CONFIG', message: 'API_URL is not set' }"],
      ['throw new Error();', 'the build script exited with 1 and said only "Error"'],
      ['class E extends Error { name = "ConfigError" } throw new E("API_URL is not set");', 'E [ConfigError]: API_URL is not set'],
      ['setTimeout(() => {}, 1000); AbortSignal.timeout(5).addEventListener("abort", (e) => { throw e.target.reason; });', 'DOMException [TimeoutError]: The operation was aborted due to timeout'],
    ]) {
      const r = await verify(stackApp(`${script}\n`), 'build');
      expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([['VERIFY-001', said]]);
    }
  }, 60_000);
});
