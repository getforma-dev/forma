/**
 * FORMA-386: readPageProps and pagePropsRust are reachable from the package
 * root (the entry the pinned surface test imports), not only from their modules.
 */
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pagePropsRust, readPageProps } from '../src/index';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it('reads a page schema and emits its Rust struct through the package root', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forma-props-root-')); dirs.push(dir);
  const file = join(dir, 'page.ts');
  writeFileSync(file, 'type Props = { title: string };\nexport function Page(props: Props) { return null; }\n');
  const { schema } = readPageProps(file, 'Page');
  const result = pagePropsRust(schema, { name: 'PageProps2', source: 'page.ts Page' });
  expect(result.diagnostics).toEqual([]);
  expect(result.source).toContain('pub struct PageProps2 {\n    pub title: String,\n}');
});
