// scripts/check-block.mjs (plan K.4): the shipped templates pass, and each rule
// fails on a block that breaks it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LIMITS, checkBlock } from '../scripts/check-block.mjs';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const block = read('../templates/agents-block.md');
const v0 = read('../templates/agents-block.v0.md');
const slugsJson = JSON.parse(read('../templates/docs-slugs.json'));
const cliVersion: string = JSON.parse(read('../package.json')).version;
const check = (text: string, isV0 = false) =>
  checkBlock(text, { v0: isV0, slugs: isV0 ? slugsJson.site : slugsJson.bundle, cliVersion });

describe('agents block checker', () => {
  it('lists the 24 site manifest slugs plus routing and agents for the site, and the site slugs without agents plus router-readme for the bundle', () => {
    expect(slugsJson.site).toHaveLength(26);
    expect(new Set(slugsJson.site).size).toBe(26);
    expect(slugsJson.site.at(-1)).toBe('agents');
    expect(slugsJson.site).not.toContain('router-readme');
    expect(slugsJson.bundle).not.toContain('agents');
    expect(slugsJson.bundle).toEqual([...slugsJson.site.filter((s: string) => s !== 'agents'), 'router-readme']);
  });

  it('passes the 3.2.1 block at the size Appendix A measured, and the v0 block', () => {
    expect(check(block)).toEqual({ problems: [], stats: { chars: 4337, docsIndex: 445, listed: 26 } });
    const result = check(v0, true);
    expect(result.problems).toEqual([]);
    expect(result.stats.chars).toBeLessThanOrEqual(LIMITS.block);
    expect(result.stats.listed).toBe(25);
  });

  it('measures the same block with CRLF line endings (a Windows checkout)', () => {
    expect(check(block.replace(/\n/g, '\r\n'))).toEqual(check(block));
  });

  it('fails a block over 4,800 characters or a docs index over 1,500', () => {
    const long = block.replace('## 1. Pick the mode first', `${'x'.repeat(700)}\n## 1. Pick the mode first`);
    expect(check(long).problems).toEqual([`block is ${4337 + 701} characters; the limit is 4800`]);
    const index = block.replace('internals: fmir-format parity ownership', `internals: fmir-format parity ownership\n${'y'.repeat(1100)}`);
    expect(check(index).problems.some((p: string) => p.startsWith('docs index is'))).toBe(true);
  });

  it('fails missing, duplicated or unstamped markers and a stamp that is not this version', () => {
    expect(check(block.replace('<!-- END:forma-agent-rules -->', '')).problems).toContain('expected one END marker, found 0');
    expect(check(`${block}<!-- END:forma-agent-rules -->\n`).problems).toContain('expected one END marker, found 2');
    expect(check(block.replace(' cli=3.2.2 -->', ' -->')).problems).toContain(
      'the first line must be <!-- BEGIN:forma-agent-rules X.Y.Z cli=X.Y.Z --> (or X.Y.Z v0)',
    );
    expect(check(block.replace('cli=3.2.2', 'cli=3.2.9')).problems).toEqual([`stamp cli=3.2.9 differs from this package's version ${cliVersion}`]);
    expect(check(block, true).problems).toContain('a v0 block must be stamped "v0", not cli=');
    expect(check(v0).problems).toContain('the CLI block must be stamped cli=<version>, not v0');
  });

  it('fails an unknown, duplicated or missing docs slug', () => {
    expect(check(block.replace('router: routing router-readme', 'router: routing router-guide')).problems).toEqual([
      'unknown docs slug: router-guide',
      'docs index does not list router-readme',
    ]);
    expect(check(block.replace('docs `html-runtime`', 'docs `html-rt`')).problems).toEqual(['unknown docs slug in the text: html-rt']);
    expect(check(block.replace('internals: fmir-format parity ownership', 'internals: fmir-format parity ownership parity')).problems).toEqual([
      'docs slug listed 2 times: parity',
    ]);
  });

  it('checks the v0 block against the site slugs: router-readme is not a site page', () => {
    const readme = v0.replace('https://getforma.dev/docs/3.2/routing.md', 'https://getforma.dev/docs/3.2/routing.md https://getforma.dev/docs/3.2/router-readme.md');
    expect(readme).not.toBe(v0);
    expect(check(readme, true).problems).toContain('unknown docs slug: router-readme');
  });

  it('fails a v0 URL that is not a getforma.dev docs page with a known slug', () => {
    const bad = v0.replace('https://getforma.dev/docs/3.2/parity.md', 'https://getforma.dev/docs/3.2/parity-old.md');
    expect(check(bad, true).problems).toContain('URL names an unknown docs slug: https://getforma.dev/docs/3.2/parity-old.md');
    const off = v0.replace('https://getforma.dev/docs/3.2/ir.md', 'https://example.com/ir.md');
    expect(check(off, true).problems).toContain('v0 docs index entry is not https://getforma.dev/docs/3.2/<slug>.md: https://example.com/ir.md');
    expect(check(off, true).problems).toContain('URL outside https://getforma.dev/docs/3.2/: https://example.com/ir.md');
    const anchor = v0.replace('`https://getforma.dev/docs/3.2/diagnostics.md`.', '`https://getforma.dev/docs/3.2/diagnosis/#<code>`.');
    expect(anchor).not.toBe(v0);
    expect(check(anchor, true).problems).toContain('URL names an unknown docs slug: https://getforma.dev/docs/3.2/diagnosis/#<code>');
  });
});
