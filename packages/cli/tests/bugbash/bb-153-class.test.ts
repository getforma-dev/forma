// BB-153, the class: the worker thread the types layer runs in
// (src/core/types-host.ts, types-worker.ts). One worker serves a session's
// calls and keeps TypeScript's warm program (BB-111's rules are the engine's
// own); it has a deadline; one that stalled or died is replaced on the next
// call; a refusal crosses it as a refusal; and it ends with the session. The
// worker is the built one, as in bb-068-class.test.ts.

import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { loadTypeScript } from '../../src/core/types.js';
import { typesWorker, type TypesWorker, type TypesWorkerOptions } from '../../src/core/types-host.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const WORKER = pathToFileURL(path.resolve(import.meta.dirname, '..', '..', 'dist', 'types-worker.js'));
const OK = 'export const rows: number[] = [1];\n';
const BAD = "export const rows: number[] = ['x'];\n";
const BLOCK = 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);';

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb153-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES5'], types: [] }, include: ['src/**/*.ts'] }));
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

const open: TypesWorker[] = [];
afterEach(async () => {
  for (const w of open.splice(0)) await w.close();
});

function worker(options: TypesWorkerOptions = {}): TypesWorker {
  const w = typesWorker({ file: WORKER, ...options });
  open.push(w);
  return w;
}

/** An app whose typescript runs `body` as it is loaded. */
function fake(body: string): string {
  const root = makeTsOnly(tempDir());
  const dir = path.join(root, 'node_modules', 'typescript');
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'typescript', version: '9.9.9', main: 'index.js' }));
  write(path.join(dir, 'index.js'), body);
  write(path.join(root, 'tsconfig.json'), '{}');
  return root;
}

const na = (line: string) => ({ state: 'n/a', info: [`types layer n/a: ${line}`], diagnostics: [] });

describe('BB-153: the types worker', () => {
  it('a later call of the session is warm, and sees an edit, a module that comes and one that goes', async () => {
    const w = worker();
    const check = async () => {
      const layer = await w.layer(findProject(app));
      return [layer.state, layer.warm, layer.diagnostics.map((d) => `${d.code} ${d.line}`)];
    };
    const rows = path.join(app, 'src', 'rows.ts');
    write(rows, OK);
    expect(await check()).toEqual(['ran', false, []]);
    expect(await check()).toEqual(['ran', true, []]);
    write(rows, BAD);
    expect(await check()).toEqual(['ran', true, ['TS2322 1']]);
    write(rows, "import './later';\n");
    write(path.join(app, 'src', 'later.ts'), 'export {};\n');
    expect(await check()).toEqual(['ran', true, []]);
    rmSync(path.join(app, 'src', 'later.ts'));
    expect((await check())[1]).toBe(true);
    write(rows, OK);
    expect(await check()).toEqual(['ran', true, []]);
  }, 60_000);

  it('one that does not finish by its deadline: every call it holds is n/a, and the next call has a new one', async () => {
    const w = worker({ deadlineMs: 3_000 });
    const stuck = findProject(fake(BLOCK));
    const line = na("the app's TypeScript did not finish in 3 s");
    expect(await Promise.all([w.layer(stuck), w.layer(stuck)])).toEqual([line, line]);
    const root = fake("throw new Error('/a/path');");
    expect(await w.layer(findProject(root))).toEqual(na('the installed typescript failed to load (Error)'));
  }, 60_000);

  it('one that dies: n/a, and the next call has a new one', async () => {
    const w = worker();
    expect(await w.layer(findProject(fake('process.exit(1);')))).toEqual(na("the app's TypeScript stopped before it answered"));
    write(path.join(app, 'src', 'rows.ts'), OK);
    expect(await w.layer(findProject(app))).toMatchObject({ state: 'ran', diagnostics: [] });
  }, 60_000);

  it('one that could not start: n/a, and the line does not blame TypeScript, which never ran', async () => {
    // What new Worker() throws, as it does for a machine that is out of threads.
    const w = worker({ file: new URL('https://forma.invalid/worker.js') });
    expect(await w.layer(findProject(app))).toEqual(na('forma could not start the thread it runs TypeScript in (ERR_INVALID_URL_SCHEME)'));
  });

  it('a typescript outside the app is refused as it is on this thread (CLI-002)', async () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'node_modules', 'typescript', 'package.json'), JSON.stringify({ name: 'typescript', main: path.join(OWN_TS, 'lib', 'typescript.js') }));
    let own: unknown;
    try {
      loadTypeScript(root);
    } catch (err) {
      own = err;
    }
    const err = await worker().layer(findProject(root)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).code).toBe('CLI-002');
    const { message, next, detail } = own as CliRefusal;
    expect(err).toMatchObject({ message, next, detail });
  }, 60_000);

  it('it ends with the session: the call it holds is n/a at once, and no call starts another', async () => {
    const w = worker();
    const held = w.layer(findProject(fake(BLOCK)));
    await w.close();
    expect(await held).toEqual(na("the app's TypeScript stopped before it answered"));
    expect(await w.layer(findProject(app))).toEqual(na('the session has ended'));
  }, 60_000);
});
