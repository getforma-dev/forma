// The snippet a refusal gives to place by hand (CLI-004 from forma add) is cut
// for an answer only where it does not fit; the room the cut's own next line
// takes is taken off only once a cut is known.

import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../src/core/codes.js';
import { ANSWER_CAP } from '../src/core/render.js';
import { refusalJson, refusalText } from '../src/core/refusal.js';

const SNIPPET_CAP = ANSWER_CAP - 3000;

function withSnippet(lines: number, width: number): CliRefusal {
  const err = new CliRefusal('CLI-004', 'src/main.rs has no anchor', ['Place the printed snippet by hand'], {
    snippet: Array.from({ length: lines }, () => 'a'.repeat(width)).join('\n'),
  });
  err.cutNext = [`Run forma add page ${'x'.repeat(300)} without --json: it prints the whole snippet, to place by hand`];
  return err;
}

describe('a refusal\'s snippet in an answer', () => {
  it('is whole when it fits, even where the cut\'s next line would not have', () => {
    const err = withSnippet(89, 99);
    const size = JSON.stringify(err.detail?.snippet).length;
    expect(size).toBeLessThanOrEqual(SNIPPET_CAP);
    expect(size).toBeGreaterThan(SNIPPET_CAP - JSON.stringify(err.cutNext).length);
    const json = refusalJson(err);
    expect(json.snippet).toBe(err.detail?.snippet);
    expect(json.next).toEqual(err.next);
    expect(refusalText(err)).not.toContain('the snippet is cut');
    expect(JSON.stringify(json).length).toBeLessThanOrEqual(ANSWER_CAP);
  });

  it('is cut where it does not fit, with room for the cut\'s next line', () => {
    const err = withSnippet(200, 99);
    const json = refusalJson(err);
    expect(String(json.snippet).split('\n').at(-1)).toMatch(/^\(the snippet is cut to \d+ of its 200 lines\)$/);
    expect(json.next).toEqual(err.cutNext);
    expect(JSON.stringify(json).length).toBeLessThanOrEqual(ANSWER_CAP);
  });
});
