// forma add island (plan §5, step 6.2). Named scaffold-island so
// `npm test -- scaffold-island` selects it. The apps are the published
// templates' (tests/scaffold-app.ts). Golden diffs:
// tests/goldens/add-island/<template>-<page>.diff. The slow suite
// (tests/slow/scaffold-templates.test.ts) writes islands and runs check and
// verify full.

import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addCommand, type AddData } from '../src/commands/scaffold.js';
import type { CliRefusal } from '../src/core/codes.js';
import { UNTRUSTED_BANNER } from '../src/core/render.js';
import { ownVersion } from '../src/core/versions.js';
import { forma, read, refusal, scaffold } from './scaffold-app.js';

const GOLDENS = fileURLToPath(new URL('./goldens/add-island/', import.meta.url));
const ABOUT = 'admin/src/about/app.tsx';

const add = async (root: string, args: Partial<Parameters<typeof addCommand.run>[0]> = {}) =>
  addCommand.run({ kind: 'island', name: 'Clock', page: 'about', ...args }, { cwd: root, cliVersion: ownVersion() });

/** minimal, with this text as the about page's file. */
function withAbout(text: string): string {
  const root = scaffold('minimal');
  writeFileSync(path.join(root, ABOUT), text);
  return root;
}

/** The about page's file after `forma add island Clock --page about --write`. */
async function after(text: string): Promise<string> {
  const root = withAbout(text);
  const { data } = await add(root, { write: true });
  expect(data).toMatchObject({ kind: 'island', name: 'Clock', page: 'about', written: true, files: [{ path: ABOUT, action: 'edit' }] });
  return read(root, ABOUT);
}

const CORE = "import { h, mount, activateIslands, createSignal } from '@getforma/core';\n";
const PAGE = 'function About() {\n  return (\n    <main>\n      <h1>About</h1>\n    </main>\n  );\n}\n';
const END = "mount(() => About(), '#app');\n";

describe('forma add island: golden diffs, byte-stable, nothing written without --write', () => {
  for (const [template, page] of [
    ['minimal', 'about'],
    ['minimal', 'home'],
    ['native-router', 'about'],
    ['native-router', 'home'],
  ] as const) {
    it(`${template}, the page ${page}: the diff matches its golden and leaves the app as it was`, async () => {
      const root = scaffold(template);
      const file = `admin/src/${page}/app.tsx`;
      const before = read(root, file);
      const argv = ['add', 'island', 'Clock', '--page', page];
      const first = await forma(root, argv);
      expect(first.exit, first.err).toBe(0);
      expect((await forma(path.join(root, 'admin'), argv)).out).toBe(first.out);
      const golden = readFileSync(path.join(GOLDENS, `${template}-${page}.diff`), 'utf8');
      expect(first.out).toBe(`${UNTRUSTED_BANNER}\n${golden}next: forma add island Clock --page ${page} --write\n`);
      expect(read(root, file)).toBe(before);
      const json = JSON.parse((await forma(root, [...argv, '--json'])).out) as AddData;
      expect(json).toMatchObject({ schema: 'forma-add/1', ok: true, kind: 'island', name: 'Clock', page, written: false, files: [{ path: file, action: 'edit' }], diff: golden });
      // What the diff says is what --write does.
      const apply = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '-'], { cwd: root, input: first.out, encoding: 'utf8' });
      expect(apply.status, apply.stderr).toBe(0);
      const applied = read(root, file);
      writeFileSync(path.join(root, file), before);
      expect((await add(root, { page, write: true })).data.written).toBe(true);
      expect(read(root, file)).toBe(applied);
    });
  }

  it('goes in the page that forma add page wrote', async () => {
    const root = scaffold('minimal');
    await addCommand.run({ kind: 'page', name: 'settings', route: '/settings', island: 'Toggle', write: true }, { cwd: root, cliVersion: ownVersion() });
    await add(root, { page: 'settings', write: true });
    const text = read(root, 'admin/src/settings/app.tsx');
    expect(text).toContain('await activateIslands({ Toggle, Clock });');
    expect(text).toContain('      <Toggle open={false} />\n      <Clock open={false} />\n    </main>');
    expect(text.match(/^import /gm)).toHaveLength(1);
  });
});

describe('forma add island: the shapes of a page it edits', () => {
  it('BB-239: the generated toggle does not submit a form that contains it', async () => {
    const form = '<form method="post"><button type="submit">Save</button></form>';
    const result = await after(`${CORE}\nmount(() => ${form}, '#app');\n`);
    expect(result).toContain('<button type="submit">Save</button><Clock open={false} /></form>');
    expect(result).toMatch(/<button\b[^>]*\btype="button".*>Clock<\/button>/);
  });

  it('the root in the mount call itself, on lines of its own or on one', async () => {
    expect(await after(`${CORE}\n// the page\nmount(() => <main><h1>About</h1></main>, '#app');\n`)).toBe(
      [
        CORE.trimEnd(),
        '',
        'type ClockProps = { open: boolean };',
        '',
        'function Clock(props: ClockProps) {',
        '  const [open, setOpen] = createSignal(props.open);',
        '  return (',
        '    <section aria-label="Clock">',
        '      <button type="button" onClick={() => setOpen(!open())}>Clock</button>',
        "      <p>{() => (open() ? 'Open' : 'Closed')}</p>",
        '    </section>',
        '  );',
        '}',
        '',
        'await activateIslands({ Clock });',
        '// the page',
        "mount(() => <main><h1>About</h1><Clock open={false} /></main>, '#app');",
        '',
      ].join('\n'),
    );
  });

  it('a component handed to mount by name or as JSX, declared as a const or exported, cast, with a list of many lines', async () => {
    for (const page of [
      `const About = () => <main>\n  <h1>About</h1>\n</main>;\nmount(About, '#app');\n`,
      `export function About() {\n  const when = () => { return 1; };\n  return (<main>\n  <h1>About</h1>\n</main>) as HTMLElement;\n}\nmount(() => <About />, '#app');\n`,
      `export default function About() { return <main>\n  <h1>About</h1>\n</main>; }\nmount(function () { return About(); }, '#app');\n`,
    ]) {
      const text = await after(`${CORE}${page}`);
      expect(text, page).toContain('  <h1>About</h1>\n  <Clock open={false} />\n</main>');
      expect(text.match(/function Clock\(/g)).toHaveLength(1);
    }
    const many = await after(`import {\n  h,\n  mount,\n  activateIslands as start,\n} from '@getforma/core';\nimport { Other } from './other';\n${PAGE}start({\n  Other, // first\n});\n${END}`);
    expect(many).toContain('  activateIslands as start,\n  createSignal,\n} from');
    expect(many).toContain('start({\n  Other,\n  Clock, // first\n});');
  });

  it("a file's own names for core's, and a list that is empty", async () => {
    const text = await after(`import { h, mount as put, createSignal as signal } from '@getforma/core';\n${PAGE}put(() => About(), '#app');\n`);
    expect(text).toContain("import { h, mount as put, createSignal as signal, activateIslands } from '@getforma/core';");
    expect(text).toContain('const [open, setOpen] = signal(props.open);');
    expect(await after(`${CORE}${PAGE}await activateIslands({});\n${END}`)).toContain('await activateIslands({ Clock });');
    expect(await after(`${CORE}${PAGE}await activateIslands({ /* none */ });\n${END}`)).toContain('await activateIslands({ Clock /* none */ });');
  });

  it('a pattern in a comment or a string is no shape', async () => {
    const text = await after(`${CORE}// mount(() => Old(), '#app'); activateIslands({ Old })\nconst note = "</main> activateIslands({ Old })";\n${PAGE}${END}`);
    expect(text).toContain('      <h1>About</h1>\n      <Clock open={false} />\n    </main>');
    expect(text).toContain(`await activateIslands({ Clock });\n${END}`);
    expect(text).toContain('const note = "</main> activateIslands({ Old })";');
  });

  it('keeps CRLF line ends, and a missing line feed at the end', async () => {
    const text = await after(`${CORE}${PAGE}${END}`.trimEnd().replace(/\n/g, '\r\n'));
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    expect(text.endsWith("'#app');")).toBe(true);
    expect(text).toContain('      <Clock open={false} />\r\n    </main>');
  });
});

describe('forma add island: refusals', () => {
  it('CLI-004 puts the island beside a root component because its children would fail BUILD-407', async () => {
    const root = withAbout(`${CORE}function Card() { return <main>About</main>; }\nfunction About() { return <Card />; }\n${END}`);
    const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
    expect(err.code).toBe('CLI-004');
    expect(err.detail?.snippet).toMatch(/wrap[^\n]*<div>[^\n]*beside/i);
  });

  // One test for each shape: every one makes an app of its own, and on Windows all
  // of them together can take longer than one test may (FORMA-562).
  it.each([
    ['imports no mount from @getforma/core', `${PAGE}`],
    ['has no mount(...) statement of its own', `${CORE}${PAGE}if (x) { ${END} }`],
    ['calls mount more than once', `${CORE}${PAGE}${END}${END}`],
    ['hands no function to mount', `${CORE}${PAGE}mount(About(), '#app');\n`],
    ['hands no function to mount', `${CORE}import { About } from './about';\nmount(About, '#app');\n`],
    ['does not return one element as its page', `${CORE}import { About } from './about';\n${END}`],
    ['does not return one element as its page', `${CORE}function About(props) {\n  return props.on ? <main></main> : <div></div>;\n}\n${END}`],
    ['does not return one element as its page', `${CORE}function About(props) {\n  if (props.on) return <div></div>;\n  return <main></main>;\n}\n${END}`],
    ["has a fragment as its page's root", `${CORE}function About() { return <><h1>a</h1></>; }\n${END}`],
    ["has another component as its page's root", `${CORE}function About() { return <Layout><h1>a</h1></Layout>; }\n${END}`],
    ["has an element with no children as its page's root", `${CORE}function About() { return <main />; }\n${END}`],
    ['calls activateIslands with more than a list of names', `${CORE}const all = {};\n${PAGE}activateIslands(all);\n${END}`],
    ['calls activateIslands with more than a list of names', `${CORE}const all = {};\n${PAGE}activateIslands({ ...all });\n${END}`],
    ['calls activateIslands with more than a list of names', `${CORE}${PAGE}activateIslands({ [key]: About });\n${END}`],
    ['calls activateIslands more than once', `${CORE}${PAGE}activateIslands({});\nactivateIslands({});\n${END}`],
    ['registers its whole page as an island', `${CORE}${PAGE}activateIslands({ About });\n${END}`],
    ["uses the name createSignal for another thing than @getforma/core's", `import { h, mount } from '@getforma/core';\nimport { createSignal } from './mine';\n${PAGE}${END}`],
    ['does not parse at 3:10', `${CORE}function About() {\n  return <main>;\n}\n`],
  ])('CLI-004 with the snippet for a page of another shape, and writes nothing: it %s (%#)', async (why, text) => {
    const root = withAbout(text);
    const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
    if (why.startsWith('does not parse')) expect([err.code, err.message]).toEqual(['CLI-004', expect.stringMatching(/^admin\/src\/about\/app\.tsx does not parse at \d+:\d+; forma found no place for the island and wrote nothing$/)]);
    else expect([err.code, err.message]).toEqual(['CLI-004', `${ABOUT} ${why}; forma found no place for the island and wrote nothing`]);
    expect(err.next).toEqual(['Place the printed snippet by hand, then run forma check and forma verify full']);
    expect(read(root, ABOUT)).toBe(text);
  });

  it('CLI-004 with the snippet for a page of another shape: the shell prints what to place by hand', async () => {
    const text = await forma(withAbout(`${CORE}function About() { return <><h1>a</h1></>; }\n${END}`), ['add', 'island', 'Clock', '--page', 'about']);
    expect(text.exit).toBe(2);
    for (const part of [
      "snippet:\n// admin/src/about/app.tsx, with the other imports:\nimport { h, activateIslands, createSignal } from '@getforma/core';\n",
      'function Clock(props: ClockProps) {\n  const [open, setOpen] = createSignal(props.open);',
      '(or Clock inside the activateIslands literal that is there):\nawait activateIslands({ Clock });\n',
      "as the last child of the page's root element:\n<Clock open={false} />\n",
    ]) {
      expect(text.err).toContain(part);
    }
  });

  it('CLI-004 for a page that is no TypeScript: Forma reads the props of an island from their types', async () => {
    for (const ext of ['jsx', 'js']) {
      const root = scaffold('minimal');
      const rel = `admin/src/about/app.${ext}`;
      writeFileSync(path.join(root, rel), read(root, ABOUT));
      rmSync(path.join(root, ABOUT));
      writeFileSync(path.join(root, 'admin/build.ts'), read(root, 'admin/build.ts').replace(/src\/about\/app\.tsx/g, `src/about/app.${ext}`));
      expect(await refusal(() => add(root, { write: true }))).toMatchObject({
        code: 'CLI-004',
        message: `${rel} is not a .tsx file, and an island declares its props in TypeScript; forma wrote nothing`,
        next: ['Make it a .tsx file, there and in admin/build.ts, then run the command again'],
        detail: undefined,
      });
      expect(read(root, rel)).not.toContain('Clock');
    }
  });

  it("CLI-004 where the page's file is missing, or Rust renders another one", async () => {
    const root = scaffold('minimal');
    rmSync(path.join(root, ABOUT));
    expect(((await refusal(() => add(root))) as CliRefusal).message).toBe(`${ABOUT} is not there; forma found no place for the island and wrote nothing`);
    const apart = scaffold('minimal');
    writeFileSync(path.join(apart, 'admin/build.ts'), read(apart, 'admin/build.ts').replace("about: 'src/about/app.tsx'", "about: 'src/about/server.tsx'"));
    expect(((await refusal(() => add(apart))) as CliRefusal).message).toBe(
      `${ABOUT} is the page's browser file, and Rust renders another, admin/src/about/server.tsx; forma found no place for the island and wrote nothing`,
    );
  });

  it('a usage refusal for a name that is not PascalCase, or that the page has', async () => {
    const root = scaffold('minimal');
    for (const name of ['clock', 'My-Clock', 'Clöck', `C${'x'.repeat(41)}`]) expect((await refusal(() => add(root, { name }))).message).toMatch(/^the island name must be a PascalCase component name such as Clock/);
    for (const name of ['Counter', 'Home', 'Fragment']) expect(await refusal(() => add(root, { name, page: 'home' }))).toMatchObject({ name: 'UsageError', message: `admin/src/home/app.tsx already uses the name ${name}; pick another island name` });
  });

  it('a usage refusal for the name of a type that the page has, and for a name that it only uses', async () => {
    expect((await refusal(() => add(withAbout(`${CORE}type ClockProps = {};\n${PAGE}${END}`)))).message).toBe(`${ABOUT} already uses the name ClockProps; pick another island name`);
    expect((await refusal(() => add(withAbout(`${CORE}const all = new Map();\n${PAGE}${END}`), { name: 'Map' }))).message).toBe(`${ABOUT} already uses the name Map; pick another island name`);
  });

  it('a usage refusal for an island under a quoted key, which is no name that stands in the file', async () => {
    for (const list of ["{ 'Clock': Foo }", '{ "Clock": Foo, Bar }']) {
      const text = `${CORE}import { Foo, Bar } from './foo';\n${PAGE}await activateIslands(${list});\n${END}`;
      expect(await refusal(() => add(withAbout(text), { write: true }))).toMatchObject({ name: 'UsageError', message: `${ABOUT} already registers an island Clock; pick another island name` });
    }
  });

  it("a usage refusal for JavaScript's own name, and for one that another page of the navigation group has", async () => {
    const root = scaffold('minimal');
    expect((await refusal(() => add(root, { name: 'Promise' }))).message).toBe("the island name Promise is JavaScript's own name, and no component to the build; pick another");
    // The pages of a navigation group share one build of their islands (BUILD-827).
    const router = scaffold('native-router');
    expect((await refusal(() => add(router, { name: 'LayoutCounter' }))).message).toBe(
      'admin/src/shell/app.tsx already registers an island LayoutCounter, and the pages of one navigation group share their islands; pick another island name',
    );
    // Those of an app without one do not.
    expect((await add(root, { name: 'Counter' })).exit).toBe(0);
  });

  it("a usage refusal for a page build.ts does not have, and for the other kind's flags", async () => {
    const root = scaffold('minimal');
    const text = await forma(root, ['add', 'island', 'Clock', '--page', 'nope']);
    expect(text).toMatchObject({ exit: 2, err: 'forma: admin/build.ts has no page named nope; its pages: home, about\nnext: forma info\n' });
    expect((await forma(root, ['add', 'island', 'Clock'])).err).toBe('forma: forma add island needs --page, the page it goes in, such as --page home (forma info lists them)\nnext: forma add --help\n');
    expect((await forma(root, ['add', 'island', 'Clock', '--page', 'about', '--route', '/x'])).err).toContain('--route is for forma add page; an island takes --page only');
    expect((await forma(root, ['add', 'page', 'x', '--route', '/x', '--page', 'about'])).err).toContain('--page is for forma add island');
    writeFileSync(path.join(root, 'admin/build.ts'), read(root, 'admin/build.ts').replace("{ entry: 'src/about/app.tsx', outfile: 'about.js' }", 'aboutEntry'));
    expect((await refusal(() => add(root))).message).toBe('admin/build.ts has no page named about that forma can read without running it; its pages: home');
  });

  it('CLI-012 for a layout of the native router and for a page built for the browser', async () => {
    const router = scaffold('native-router');
    expect(await refusal(() => add(router, { page: 'shell' }))).toMatchObject({
      code: 'CLI-012',
      message: 'the page shell is the layout of a native router, which forma add does not edit',
      next: ['forma docs recipes/add-layout'],
    });
    const browser = { code: 'CLI-012', next: ['forma docs recipes/browser-page'] };
    expect(await refusal(() => add(scaffold('dashboard'), { page: 'dashboard' }))).toMatchObject(browser);
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'admin/build.ts'), read(root, 'admin/build.ts').replace("outfile: 'about.js' }", "outfile: 'about.js', ssr: false }"));
    expect(await refusal(() => add(root))).toMatchObject({ ...browser, message: 'the page about is rendered in the browser; an island is part of a page that Rust renders' });
  });

  it('CLI-021 and CLI-002 as for a page, and CLI-017 on a link', async () => {
    const root = withAbout(`${CORE}${PAGE}${END}`);
    writeFileSync(path.join(root, ABOUT), Buffer.from(read(root, ABOUT), 'utf16le'));
    expect(await refusal(() => add(root, { write: true }))).toMatchObject({ code: 'CLI-021', message: `${ABOUT} is not UTF-8 text, so forma adds nothing to it and wrote nothing` });
    const out = scaffold('minimal');
    writeFileSync(path.join(out, 'admin/build.ts'), read(out, 'admin/build.ts').replace(/src\/about\/app\.tsx/g, '../../elsewhere/app.tsx'));
    expect(await refusal(() => add(out))).toMatchObject({ code: 'CLI-002' });
    if (process.platform === 'win32') return;
    const linked = scaffold('minimal');
    const real = path.join(linked, 'admin/src/about/real.tsx');
    writeFileSync(real, read(linked, ABOUT));
    rmSync(path.join(linked, ABOUT));
    symlinkSync(real, path.join(linked, ABOUT));
    expect(await refusal(() => add(linked, { write: true }))).toMatchObject({ code: 'CLI-017' });
  });
});
