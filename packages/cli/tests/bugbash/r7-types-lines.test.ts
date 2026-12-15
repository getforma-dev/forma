// Bug bash round 7, the types layer's two lines (A.5, C.2, H1.1, H2.1).
// (a) With TypeScript 7 installed, which has no JavaScript API, the layer was
// n/a with "package.json names no main entry", naming no version. (b) A
// TS2322 for a standard attribute that Forma 3.2's JSX types lack got the
// generic fix line.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { resetTypesSessions, typesCatalogue } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

describe('the types layer with TypeScript 7', () => {
  // TypeScript 7.0.2's package.json names no main entry. A known gap: a TypeScript
  // 7 or later that names a main entry and has no API keeps the old line ('has no
  // JS API'), because tests/types.test.ts on main pins that line for a 9.9.9 that
  // noApi. It is recorded in FORMA-400 for a ruling.
  it.each([
    ['7.0.2', { name: 'typescript', version: '7.0.2' }],
    ['10.1.0', { name: 'typescript', version: '10.1.0' }],
  ])('%s: the info line names the version, and TypeScript 5 or 6', async (_what, pkg) => {
    resetTypesSessions();
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'admin', 'node_modules', 'typescript', 'package.json'), JSON.stringify(pkg));
    write(path.join(root, 'admin', 'tsconfig.json'), '{}');
    const { exit, data } = await checkCommand.run({}, { cwd: root, cliVersion: ownVersion() });
    const line = data.info.find((l) => l.startsWith('types layer n/a'));
    expect(line).toContain(pkg.version);
    expect(line).toContain('TypeScript 5 or 6');
    expect(exit).toBe(0);
  });
});

describe("a TS2322 for an attribute Forma's JSX types lack", () => {
  it.each([
    "Type '{ id: string; inputmode: string; }' is not assignable to type 'InputHTMLAttributes'. Property 'inputmode' does not exist on type 'InputHTMLAttributes'.",
    "Type '{ children: string; tabindex: string; }' is not assignable to type 'HTMLAttributes<HTMLPreElement>'. Property 'tabindex' does not exist on type 'HTMLAttributes<HTMLPreElement>'. Did you mean 'tabIndex'?",
  ])('%s', (message) => {
    expect(typesCatalogue('TS2322', message).fix).toContain('jsx.d.ts');
  });

  it('a TypeScript-only app, which has no admin/ folder, is pointed at src/', () => {
    const message = "Property 'inputmode' does not exist on type 'InputHTMLAttributes'.";
    expect(typesCatalogue('TS2322', message, 'ts-only').fix).not.toContain('admin/');
    expect(typesCatalogue('TS2322', message, 'ts-only').fix).toContain('src/jsx.d.ts');
    expect(typesCatalogue('TS2322', message, 'stack').fix).toContain('admin/src/jsx.d.ts');
  });

  it('control: another TS2322 on an attribute keeps the plain fix', () => {
    const message = "Type '{ onClick: string; }' is not assignable to type 'HTMLAttributes<HTMLDivElement>'. Types of property 'onClick' are incompatible.";
    expect(typesCatalogue('TS2322', message).fix).not.toContain('jsx.d.ts');
  });
});
