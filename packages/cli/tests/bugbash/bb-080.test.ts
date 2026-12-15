// BB-080 (bug bash round 3, T3.6): CLI-004 for an END marker above the BEGIN
// marker names that fault and a next line that clears it, and forma explain
// CLI-004 says what the code means for forma agents, its one emitter in 3.2.1.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { explainOwnCode } from '../../src/commands/explain.js';
import { mergeBlock, renderBlock, syncAgents } from '../../src/core/agents.js';
import { CliRefusal, CODES } from '../../src/core/codes.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const BLOCK = renderBlock(CLI);
const BEGIN = BLOCK.split('\n')[0];
const END = '<!-- END:forma-agent-rules -->';

function refusalOf(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('BB-080: CLI-004 says which marker fault it found', () => {
  it('an END line above the BEGIN line: the message names the order, and the next line moves the END line', () => {
    const err = refusalOf(() => mergeBlock(`${END}\nmy notes\n${BEGIN}\n`, BLOCK));
    expect(err.code).toBe('CLI-004');
    expect(err.message).toContain('END forma-agent-rules marker above its BEGIN marker');
    // The counts are 1 and 1, which is what the file should hold: they are not the fault.
    expect(err.message).not.toContain('holds 1 BEGIN and 1 END');
    expect(err.next[0].startsWith('Keep one')).toBe(false);
    expect(err.next[0]).toContain('Move the END line below the BEGIN line');
  });

  it('the same words through agents and agents --check, and nothing is written', () => {
    for (const check of [false, true]) {
      const root = makeStack(tempDir());
      const text = `${END}\nmy notes\n${BEGIN}\n`;
      write(path.join(root, 'AGENTS.md'), text);
      const err = refusalOf(() => syncAgents(root, { cliVersion: CLI, check, skill: false }));
      expect(err.code).toBe('CLI-004');
      expect(err.message).toContain('above its BEGIN marker');
      expect(err.next[0]).toContain('Move the END line below the BEGIN line');
      expect(readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toBe(text);
      expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
    }
  });

  it('a wrong marker count keeps its words: the counts, and one pair to keep', () => {
    for (const text of [`${BLOCK}\n\n${BLOCK}\n`, `${BEGIN}\nrules\n`, `rules\n${END}\n`, `${END}\n${BLOCK}\n`]) {
      const err = refusalOf(() => mergeBlock(text, BLOCK));
      expect(err.code).toBe('CLI-004');
      expect(err.message).toMatch(/^AGENTS\.md holds \d BEGIN and \d END forma-agent-rules markers; forma replaces only one BEGIN\.\.\.END pair$/);
      expect(err.next).toEqual(['Keep one BEGIN:forma-agent-rules ... END:forma-agent-rules pair in AGENTS.md (or remove both), then re-run']);
    }
  });

  it('explain CLI-004 describes the marker rule of forma agents, and keeps the catalogue next line', () => {
    const data = explainOwnCode(loadBundle('3.2.0'), 'CLI-004')!;
    for (const part of ['forma agents', 'BEGIN', 'END', 'AGENTS.md']) expect(`${data.why} ${data.fix}`, part).toContain(part);
    expect(data.why).toContain('exit 2');
    // What a 3.2.1 user does about it comes before the catalogue line, which is forma add's (3.2.3).
    expect(data.fix.indexOf('one BEGIN')).toBeGreaterThanOrEqual(0);
    expect(data.fix.indexOf('one BEGIN')).toBeLessThan(data.fix.indexOf("The refusal's next line:"));
    expect(data.fix).toContain(`The refusal's next line: ${CODES['CLI-004'].next}`);
  });
});
