// BB-192 (bug bash round 7, H1.4): `forma docs --search` looked for the query
// as one string, while its --help says "Words to find": `tailwind css` and
// `not found page` found no section. Where nothing holds the query as it
// stands, a query of two words or more finds the sections that hold every one.

import { describe, expect, it } from 'vitest';
import { docsSearch } from '../../src/commands/docs.js';
import { loadBundle } from '../../src/core/knowledge.js';

const bundle = loadBundle('3.2.0');

describe('BB-192: docs --search finds the sections that hold every word', () => {
  it.each(['tailwind css', 'CSS Tailwind', 'not found page'])('%s', (query) => {
    const r = docsSearch(bundle, query);
    expect(r.total).toBeGreaterThan(0);
    expect(r.next).toEqual(['forma docs <slug>#<anchor>']);
  });

  it('a query that has hits as it stands keeps exactly those', () => {
    const r = docsSearch(bundle, 'the app');
    expect(r.total).toBeGreaterThan(0);
    for (const hit of r.hits) expect(hit.snippet.toLowerCase()).toContain('the app');
  });

  it('no section holds every word: no hits, and the next line is the index', () => {
    const r = docsSearch(bundle, 'tailwind qqzzxq');
    expect(r.total).toBe(0);
    expect(r.next).toEqual(['forma docs']);
  });
});
