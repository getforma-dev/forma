/**
 * The codes of this package have one list, in its README, and each leads to the one place where it is explained:
 * the catalogue in packages/compiler/docs/subset.md, whose words the compiler's tests hold (FORMA-662).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { DIAGNOSTIC_CATALOGUE } from '../../compiler/src/diagnostics';
// @ts-expect-error -- a plain .mjs script without type declarations
import { brokenLink } from '../../../scripts/agent-ui-guides.mjs';

const read = (path: string): string => readFileSync(resolve(__dirname, path), 'utf8').replaceAll('\r\n', '\n');
const SRC = resolve(__dirname, '../src');
const ROW = /^\| \[`(BUILD-\d{3})`\]\((\S+)\) \| (.+) \|$/gm;

/** The codes that these sources name outside of a comment. */
const named = (sources: readonly string[]): string[] => [...new Set(sources.flatMap(source =>
  source.split('\n').filter(line => !/^\s*(?:\/\/|\/?\*)/.test(line)).flatMap(line => line.match(/\bBUILD-\d{3}\b/g) ?? [])))].sort();
const sources = (): string[] => readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts')).map(name => readFileSync(join(SRC, name), 'utf8'));
const LIST = read('../README.md').split('### The codes that a build stops or warns with\n')[1]!.split('\n### ')[0]!;
const rows = [...LIST.matchAll(ROW)].map(([, code, link, title]) => ({ code: code!, link: link!, title: title! }));

describe('the codes of the build in its README', () => {
  it('has one row for every code that the sources name, in their order, and none for a code that is gone', () => {
    const codes = named(sources());
    expect(codes).toEqual(expect.arrayContaining(['BUILD-610', 'BUILD-801', 'BUILD-809', 'BUILD-814', 'BUILD-828']));
    expect(rows.map(({ code }) => code)).toEqual(codes);
  });

  it('leads from each row to the section of that code in the catalogue, under its title', () => {
    for (const { code, link, title } of rows) {
      expect(title, code).toBe(DIAGNOSTIC_CATALOGUE.find(entry => entry.code === code)?.title);
      expect(link, code).toMatch(new RegExp(`^\\.\\./compiler/docs/subset\\.md#${code.toLowerCase()}--`));
      expect(brokenLink('packages/build/README.md', link), code).toBeUndefined();
    }
  });

  it('promises of each section what each has: what to do, and not an input or a message, which some have not', () => {
    expect(LIST).toContain('Each leads to the one place where it is explained, with\nwhat to do.');
    const sections = new Map(read('../../compiler/docs/subset.md').split('\n### ').map(section => [section.slice(0, 9), section]));
    expect(rows.filter(({ code }) => !/^\*\*Fix\.\*\* \S/m.test(sections.get(code) ?? ''))).toEqual([]);
  });

  it('has in the section of BUILD-809 what the build refuses about a catalog, and what to do then', () => {
    const [section] = read('../../compiler/docs/subset.md').split('\n### ').filter(each => each.startsWith('BUILD-809'));
    expect(section).toMatch(/^\*\*Why\.\*\* .*`catalogs`.*not installed.*`\.\/views\.json`/m);
    expect(section).toMatch(/^\*\*Fix\.\*\* .*For a catalog, .*take it out of `catalogs`\.$/m);
  });

  it('red: a code in a comment is none of the sources, and one in a message is', () => {
    expect(named([' * Refuses it (BUILD-998).\n  // BUILD-997\n  throw new Error(`BUILD-999 ${file}`);\n'])).toEqual(['BUILD-999']);
  });
});
