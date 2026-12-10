/**
 * FORMA-386 review hardening for pagePropsRust: nested struct names may not
 * shadow a name the generated module uses, and every string written into a
 * `///` comment must be one line without control characters. Each case is a
 * diagnostic with no output.
 */
import { describe, expect, it } from 'vitest';
import type { PropsSchema, SchemaType } from '../src/fmir-payload';
import { pagePropsRust } from '../src/props-rust';

const field = (name: string, type: SchemaType, file = 'page.tsx') => ({ name, file, line: 1, column: 1, type });
const nested = (rootField: string, file = 'page.tsx'): PropsSchema => [
  [field(rootField, { kind: 'object', object: 1 }, file)],
  [field('x', { kind: 'string' }, file)],
];

describe('pagePropsRust nested struct names', () => {
  it.each([
    ['Page', 'props', 'PageProps'],
    ['Partial', 'eq', 'PartialEq'],
  ])('root %s + field %s', (name, fieldName, generated) => {
    const result = pagePropsRust(nested(fieldName), { name, source: 'page.tsx Page' });
    expect(result.source).toBe('');
    expect(result.diagnostics).toEqual([expect.objectContaining({ kind: 'collision', path: fieldName })]);
    expect(result.diagnostics[0]!.message).toContain(`nested struct name ${generated}`);
  });

  it('accepts a nested name that only starts like a reserved one', () => {
    const result = pagePropsRust(nested('props'), { name: 'Home', source: 'page.tsx Home' });
    expect(result.diagnostics).toEqual([]);
    expect(result.source).toContain('pub struct HomeProps {');
  });
});

describe('pagePropsRust comment text', () => {
  it('refuses a schema file name with an injected newline', () => {
    const result = pagePropsRust(nested('owner', 'a\npub fn injected() {}\n//'), { name: 'HomeProps', source: 'page.tsx Home' });
    expect(result.source).toBe('');
    expect(result.diagnostics).toEqual([expect.objectContaining({ kind: 'name', path: 'owner' })]);
  });

  it.each(['a\rb', 'a\tb', 'a b', 'a\u0000b'])('refuses control characters in the file text (%j)', file => {
    const result = pagePropsRust(nested('owner', file), { name: 'HomeProps', source: 'page.tsx Home' });
    expect(result.source).toBe('');
    expect(result.diagnostics.map(d => d.kind)).toEqual(['name']);
  });

  it.each(['page.tsx\nHome', 'page.tsx\u0007Home'])('refuses a source label with a control character (%j)', source => {
    const result = pagePropsRust(nested('owner'), { name: 'HomeProps', source });
    expect(result.source).toBe('');
    expect(result.diagnostics).toEqual([expect.objectContaining({ kind: 'name', path: '' })]);
  });

  it('keeps an ordinary file name', () => {
    const result = pagePropsRust(nested('owner', 'src/home/app.tsx'), { name: 'HomeProps', source: 'page.tsx Home' });
    expect(result.diagnostics).toEqual([]);
    expect(result.source).toContain('/// TypeScript: the object type of `owner`, declared in src/home/app.tsx');
  });
});
